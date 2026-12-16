package yachtdice.adapter.out.agent

import tools.jackson.databind.json.JsonMapper
import yachtdice.adapter.out.dice.PythonDiceTapeSource
import yachtdice.application.port.out.AgentDecision
import yachtdice.application.port.out.AgentPolicyPort
import yachtdice.application.port.out.DecisionState
import yachtdice.domain.game.Actor
import yachtdice.domain.game.Controller
import yachtdice.domain.game.Game
import yachtdice.domain.game.GameRuleException
import yachtdice.domain.game.Seat
import java.io.File
import java.time.Duration
import java.time.Instant
import java.util.concurrent.ExecutionException
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException
import kotlin.math.ceil

/**
 * Measures the local LLM against the average DP. Each decision is one CSV row with the LLM's move,
 * the DP's move and the expected points the LLM's move gives up (regret), so a stopped run resumes.
 *
 * games: the LLM plays solo games on the seeds' dice tapes. A timeout, error or illegal move is
 *        played by the rule-based player instead, as on the server.
 * states: the average DP plays the seeds, and the LLM answers each state the DP reached. Its
 *        answers are scored but not played, so every state is one the optimal player meets.
 *
 * The model "rule-based" or "mean-dp" plays the server's own policy instead, for comparison.
 *
 * Arguments: games|states firstSeed count csv [model] [timeoutMs] [maxStates]
 *            summary csv
 *            json out.json csv...   (the table the monitoring page shows)
 */
object LlmBaseline {
    private const val HEADER = "mode,seed,turn,rerolls_left,dice,open_mask,upper,action,status,decision_ms,dp_action,regret,total"
    private val dp by lazy { MeanDp.build() }

    @JvmStatic
    fun main(args: Array<String>) {
        val mode = args[0]
        if (mode == "summary") return println(summary(File(args[1])))
        if (mode == "json") return File(args[1]).writeText(json(args.drop(2).map(::File)))
        val csv = File(args[3])
        val (first, count) = args.slice(1..2).map(String::toLong)
        val model = args.getOrNull(4) ?: "qwen3:8b"
        val timeout = Duration.ofMillis(args.getOrNull(5)?.toLong() ?: 30_000)
        val maxStates = args.getOrNull(6)?.toInt() ?: Int.MAX_VALUE
        val (policy, agentId) = when (model) {
            RuleBasedAgentPolicy.AGENT_ID -> Pair<AgentPolicyPort, String>(RuleBasedAgentPolicy(), model)
            MeanDpAgentPolicy.AGENT_ID -> MeanDpAgentPolicy(dp) to model
            else -> OllamaAgentPolicy(model, OllamaAgentPolicy.HttpTransport("http://127.0.0.1:11434", timeout),
                JsonMapper.builder().build(), timeout) to OllamaAgentPolicy.AGENT_ID
        }
        val version = policy.agents().singleOrNull()?.policyVersion ?: error("Ollama is not running with $model")
        println("Measuring $version")

        csv.parentFile?.mkdirs()
        if (!csv.exists() || csv.length() == 0L) csv.writeText("# $version\n$HEADER\n")
        val done = rows(csv).filter { it[0] == mode }.map { it[1].toLong() }.toSet()
        var states = rows(csv).count { it[0] == "states" }
        val ask = Executors.newSingleThreadExecutor { Thread(it, "llm").apply { isDaemon = true } }

        fun decide(state: DecisionState): Pair<AgentDecision?, String> {
            val future = ask.submit<AgentDecision> { policy.decide(agentId, state) }
            return try {
                future.get(timeout.toMillis(), TimeUnit.MILLISECONDS) to "OK"
            } catch (_: TimeoutException) {
                future.cancel(true)
                null to "TIMEOUT"
            } catch (_: ExecutionException) {
                null to "ERROR"
            }
        }

        for (seed in first until first + count) {
            if (seed in done) continue
            if (mode == "states" && states >= maxStates) break
            val seat = Seat(0, "AI", Controller.Agent(agentId, version))
            val game = Game.start("baseline-$seed", seed, listOf(seat), PythonDiceTapeSource().tape(seed), Instant.EPOCH)
            val actor = Actor.Agent(agentId, 0)
            val rows = mutableListOf<String>()
            while (!game.isFinished) {
                val card = game.scorecard(0)
                val state = DecisionState(game.dice, game.rerollsLeft, card)
                val best = dp.decide(state.dice, card.openMask, card.upperTotal, state.rerollsLeft)
                val started = System.nanoTime()
                var (move, status) = decide(state)
                val ms = (System.nanoTime() - started) / 1e6
                val value = move?.let { dp.moveValue(state.dice, card.openMask, card.upperTotal, state.rerollsLeft, it) }
                if (move != null && value == null) status = "INVALID"
                val regret = value?.let { maxOf(0.0, best.value - it) }
                rows += listOf(mode, seed, card.filledCount + 1, state.rerollsLeft, state.dice.joinToString(""),
                    card.openMask, card.upperTotal, move?.text() ?: "", status, "%.1f".format(ms), best.text(),
                    regret?.let { "%.6f".format(it) } ?: "", "").joinToString(",")
                val played = when {
                    mode == "states" -> best.move()
                    status == "OK" -> move!!
                    else -> RuleBasedAgentPolicy.move(state)
                }
                try {
                    play(game, actor, played)
                } catch (refused: GameRuleException) {
                    // moveValue and the game disagree only if one of them is wrong.
                    error("Seed $seed refused ${played.text()}: ${refused.message}")
                }
            }
            val total = game.scorecard(0).total
            rows[rows.lastIndex] = rows.last() + total
            csv.appendText(rows.joinToString("\n", postfix = "\n"))
            states += rows.size
            println("$mode seed $seed: total $total, ${rows.size} decisions")
        }
        println(summary(csv))
    }

    private fun play(game: Game, actor: Actor.Agent, move: AgentDecision) = when (move) {
        is AgentDecision.Record -> { game.record(actor, move.category, game.version, Instant.EPOCH); Unit }
        is AgentDecision.Reroll -> game.reroll(actor, move.positions, game.version, Instant.EPOCH)
    }

    private fun AgentDecision.text() = when (this) {
        is AgentDecision.Record -> "RECORD ${category.name}"
        is AgentDecision.Reroll -> "REROLL ${positions.joinToString("")}"
    }

    private fun MeanDp.Choice.move(): AgentDecision = when (this) {
        is MeanDp.Choice.Record -> AgentDecision.Record(category)
        is MeanDp.Choice.Reroll -> AgentDecision.Reroll(positions)
    }

    private fun MeanDp.Choice.text() = move().text()

    /** Decision rows, skipping the policy version line and the header. */
    private fun rows(csv: File): List<List<String>> =
        csv.readLines().filter { it.isNotBlank() && !it.startsWith("#") && !it.startsWith("mode,") }.map { it.split(',') }

    private fun version(csv: File): String = csv.useLines { it.first() }.removePrefix("# ")

    /** One entry per CSV with the figures the monitoring page shows, as JSON. */
    fun json(files: List<File>): String {
        val mapper = JsonMapper.builder().build()
        val out = mapper.createObjectNode()
        val list = out.putArray("policies")
        for (file in files) {
            val entry = list.addObject().put("policyVersion", version(file))
            for ((mode, group) in rows(file).groupBy { it[0] }) {
                val scored = group.filter { it[11].isNotEmpty() }.map { it[11].toDouble() }
                val ms = group.filter { it[8] != "TIMEOUT" }.map { it[9].toDouble() }.sorted()
                val node = entry.putObject(mode)
                    .put("firstSeed", group.minOf { it[1].toLong() }).put("lastSeed", group.maxOf { it[1].toLong() })
                    .put("seeds", group.map { it[1] }.distinct().size).put("decisions", group.size)
                    .put("invalid", group.count { it[8] == "INVALID" }).put("errors", group.count { it[8] == "ERROR" })
                    .put("timeouts", group.count { it[8] == "TIMEOUT" })
                    .put("sameAsDp", scored.count { it < 1e-9 }).put("legal", scored.size)
                    .put("meanRegret", scored.average())
                    .put("p50Ms", ms[maxOf(0, ceil(0.5 * ms.size).toInt() - 1)])
                    .put("p95Ms", ms[maxOf(0, ceil(0.95 * ms.size).toInt() - 1)])
                val totals = group.filter { it[12].isNotEmpty() }.map { it[12].toInt() }
                if (mode == "games") {
                    val mean = totals.average()
                    val sd = kotlin.math.sqrt(totals.sumOf { (it - mean) * (it - mean) } / maxOf(1, totals.size - 1))
                    node.put("meanTotal", mean).put("ci95", 1.96 * sd / kotlin.math.sqrt(totals.size.toDouble()))
                        .put("regretPerGame", scored.sum() / totals.size)
                }
            }
        }
        return mapper.writerWithDefaultPrettyPrinter().writeValueAsString(out) + "\n"
    }

    /** Totals, rule breaks, agreement with the DP, regret and decision times, per mode. */
    fun summary(csv: File): String = buildString {
        for ((mode, group) in rows(csv).groupBy { it[0] }) {
            val n = group.size
            val statuses = group.groupingBy { it[8] }.eachCount()
            val scored = group.filter { it[11].isNotEmpty() }
            val regrets = scored.map { it[11].toDouble() }
            val ms = group.filter { it[8] != "TIMEOUT" }.map { it[9].toDouble() }.sorted()
            fun pct(p: Double) = if (ms.isEmpty()) 0.0 else ms[maxOf(0, ceil(p * ms.size).toInt() - 1)]
            val totals = group.filter { it[12].isNotEmpty() }.map { it[12].toInt() }
            val seeds = group.map { it[1] }.distinct().size
            appendLine("[$mode] seeds $seeds, decisions $n")
            appendLine("  status: " + listOf("OK", "INVALID", "ERROR", "TIMEOUT").joinToString(", ") { "$it ${statuses[it] ?: 0}" } +
                " (fallback %.2f%%)".format(100.0 * (n - (statuses["OK"] ?: 0)) / n))
            appendLine("  same value as DP: %d of %d legal answers (%.2f%%)".format(
                regrets.count { it < 1e-9 }, scored.size, 100.0 * regrets.count { it < 1e-9 } / maxOf(1, scored.size)))
            appendLine("  regret per legal answer: mean %.3f, max %.3f; per game %.2f".format(
                regrets.average(), regrets.maxOrNull() ?: 0.0, regrets.sum() / seeds))
            appendLine("  decision time: p50 %.0f ms, p95 %.0f ms".format(pct(0.5), pct(0.95)))
            if (mode == "games" && totals.isNotEmpty()) {
                val mean = totals.average()
                val sd = kotlin.math.sqrt(totals.sumOf { (it - mean) * (it - mean) } / maxOf(1, totals.size - 1))
                appendLine("  total: mean %.2f (95%% ±%.2f), min %d, max %d".format(
                    mean, 1.96 * sd / kotlin.math.sqrt(totals.size.toDouble()), totals.min(), totals.max()))
            }
        }
    }
}
