package yachtdice.config

import org.springframework.beans.factory.annotation.Value
import org.springframework.boot.ApplicationRunner
import org.springframework.context.annotation.Bean
import org.springframework.context.annotation.Configuration
import org.springframework.jdbc.core.simple.JdbcClient
import org.springframework.transaction.support.TransactionTemplate
import tools.jackson.databind.json.JsonMapper
import yachtdice.adapter.out.agent.CombinedAgentPolicy
import yachtdice.adapter.out.agent.ImitationAgentPolicy
import yachtdice.adapter.out.agent.MeanDpAgentPolicy
import yachtdice.adapter.out.agent.OllamaAgentPolicy
import yachtdice.adapter.out.agent.RuleBasedAgentPolicy
import yachtdice.adapter.out.agent.TargetDpAgentPolicy
import yachtdice.adapter.out.agent.VersusAgentPolicy
import yachtdice.adapter.out.dice.PythonDiceTapeSource
import yachtdice.adapter.out.persistence.JdbcDecisionLogRepository
import yachtdice.adapter.out.persistence.JdbcGameRepository
import yachtdice.adapter.out.persistence.JdbcMatchRecordRepository
import yachtdice.adapter.out.persistence.JsonLinesMatchImporter
import yachtdice.application.port.out.AgentPolicyPort
import yachtdice.application.port.out.DiceTapeSource
import yachtdice.application.port.out.MatchRecordRepository
import yachtdice.application.port.out.SeedSource
import yachtdice.application.service.GameService
import java.nio.file.Path
import java.security.SecureRandom
import java.time.Clock
import java.time.Duration

/** Wires the ports to their adapters. The domain and application code have no Spring types. */
@Configuration
class GameConfiguration {
    @Bean
    fun clock(): Clock = Clock.systemUTC()

    /**
     * The average DP, the DP imitation model and the rule-based player are ready before the server takes requests. The 250-point and 280-point DP
     * tables are built in the background and their agents are listed once they are ready.
     * Set yacht.target-dp.enabled=false to leave them out, for example on a machine with little memory.
     * The local LLM experiment is listed last, and only while Ollama runs with the model pulled.
     */
    @Bean
    fun agentPolicy(
        @Value("\${yacht.target-dp.enabled:true}") targetDp: Boolean,
        @Value("\${yacht.agent.timeout-ms:1000}") timeoutMs: Long,
        @Value("\${yacht.versus.budget-ms:100}") versusBudgetMs: Long,
        @Value("\${yacht.llm.enabled:false}") llmEnabled: Boolean,
        @Value("\${yacht.llm.base-url:http://127.0.0.1:11434}") llmBaseUrl: String,
        @Value("\${yacht.llm.model:qwen3:8b}") llmModel: String,
        @Value("\${yacht.llm.timeout-ms:30000}") llmTimeoutMs: Long,
        @Value("\${yacht.llm.think:false}") llmThink: Boolean,
        mapper: JsonMapper,
    ): AgentPolicyPort {
        val mean = MeanDpAgentPolicy.build()
        val ready = listOf(mean, ImitationAgentPolicy.load(), RuleBasedAgentPolicy())
        val llm = if (llmEnabled) {
            val limit = Duration.ofMillis(llmTimeoutMs)
            listOf(OllamaAgentPolicy(llmModel, OllamaAgentPolicy.HttpTransport(llmBaseUrl, limit), mapper, limit, llmThink))
        } else emptyList()
        if (!targetDp) return CombinedAgentPolicy(ready + llm)
        val target = TargetDpAgentPolicy.background()
        val fixed = ready + target
        val budget = Duration.ofMillis(minOf(versusBudgetMs, timeoutMs / 2).coerceAtLeast(0))
        return CombinedAgentPolicy(fixed + VersusAgentPolicy(mean, CombinedAgentPolicy(fixed), target::available, budget) + llm)
    }

    @Bean
    fun seedSource(): SeedSource {
        val random = SecureRandom()
        return SeedSource { random.nextInt(1_000_000_000).toLong() }
    }

    @Bean
    fun diceTapeSource(): DiceTapeSource = PythonDiceTapeSource()

    @Bean
    fun matchRecordRepository(jdbc: JdbcClient, transactions: TransactionTemplate): MatchRecordRepository =
        JdbcMatchRecordRepository(jdbc, transactions)

    /** Copies matches from the JSON Lines file earlier versions kept, skipping ones already stored. */
    @Bean
    fun importMatches(
        @Value("\${yacht.import-match-file:}") file: String,
        mapper: JsonMapper,
        matches: MatchRecordRepository,
    ) = ApplicationRunner { if (file.isNotBlank()) JsonLinesMatchImporter(Path.of(file), mapper, matches).run() }

    @Bean
    fun gameService(
        agents: AgentPolicyPort,
        seeds: SeedSource,
        clock: Clock,
        jdbc: JdbcClient,
        transactions: TransactionTemplate,
        tapes: DiceTapeSource,
        matches: MatchRecordRepository,
        @Value("\${yacht.agent.timeout-ms:1000}") timeoutMs: Long,
    ) = GameService(
        games = JdbcGameRepository(jdbc, transactions, tapes),
        matches = matches,
        tapes = tapes,
        seeds = seeds,
        agents = agents,
        decisions = JdbcDecisionLogRepository(jdbc),
        clock = clock,
        decisionTimeout = Duration.ofMillis(timeoutMs),
        fallback = RuleBasedAgentPolicy::move,
    )
}
