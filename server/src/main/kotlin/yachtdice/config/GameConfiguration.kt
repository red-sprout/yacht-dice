package yachtdice.config

import org.springframework.beans.factory.annotation.Value
import org.springframework.context.annotation.Bean
import org.springframework.context.annotation.Configuration
import tools.jackson.databind.json.JsonMapper
import yachtdice.adapter.out.agent.CombinedAgentPolicy
import yachtdice.adapter.out.agent.ImitationAgentPolicy
import yachtdice.adapter.out.agent.MeanDpAgentPolicy
import yachtdice.adapter.out.agent.RuleBasedAgentPolicy
import yachtdice.adapter.out.agent.TargetDpAgentPolicy
import yachtdice.adapter.out.dice.PythonDiceTapeSource
import yachtdice.adapter.out.persistence.InMemoryGameRepository
import yachtdice.adapter.out.persistence.JsonLinesMatchRecordRepository
import yachtdice.application.port.out.AgentPolicyPort
import yachtdice.application.port.out.SeedSource
import yachtdice.application.service.GameService
import java.nio.file.Path
import java.security.SecureRandom
import java.time.Clock

/** Wires the ports to their adapters. The domain and application code have no Spring types. */
@Configuration
class GameConfiguration {
    @Bean
    fun clock(): Clock = Clock.systemUTC()

    /**
     * The average DP, the DP imitation model and the rule-based player are ready before the server takes requests. The 250-point and 280-point DP
     * tables are built in the background and their agents are listed once they are ready.
     * Set yacht.target-dp.enabled=false to leave them out, for example on a machine with little memory.
     */
    @Bean
    fun agentPolicy(@Value("\${yacht.target-dp.enabled:true}") targetDp: Boolean): AgentPolicyPort {
        val ready = listOf(MeanDpAgentPolicy.build(), ImitationAgentPolicy.load(), RuleBasedAgentPolicy())
        return CombinedAgentPolicy(if (targetDp) ready + TargetDpAgentPolicy.background() else ready)
    }

    @Bean
    fun seedSource(): SeedSource {
        val random = SecureRandom()
        return SeedSource { random.nextInt(1_000_000_000).toLong() }
    }

    @Bean
    fun gameService(
        agents: AgentPolicyPort,
        seeds: SeedSource,
        clock: Clock,
        mapper: JsonMapper,
        @Value("\${yacht.match-file}") matchFile: String,
    ) = GameService(
        games = InMemoryGameRepository(),
        matches = JsonLinesMatchRecordRepository(Path.of(matchFile), mapper),
        tapes = PythonDiceTapeSource(),
        seeds = seeds,
        agents = agents,
        clock = clock,
    )
}
