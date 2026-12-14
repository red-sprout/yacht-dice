package yachtdice.adapter.out.agent

import yachtdice.application.port.out.AgentDecision
import yachtdice.application.port.out.DecisionState
import yachtdice.application.port.out.PolicyDecision
import yachtdice.application.port.out.PublicMatch
import yachtdice.adapter.out.dice.PythonDiceTapeSource
import yachtdice.domain.game.Actor
import yachtdice.domain.game.Controller
import yachtdice.domain.game.Game
import yachtdice.domain.game.GameRuleException
import yachtdice.domain.game.Seat
import java.io.File
import java.io.RandomAccessFile
import java.time.Duration
import java.time.Instant
import java.util.concurrent.CompletableFuture

/** Offline replay. Each CSV row is durable, so rerunning identical arguments skips finished games. */
object VersusEvaluation {
    private val variants = listOf("mean-dp", "250-dp", "280-dp", "midpoint", "versus-dp", "versus-rule-human")
    private val lineupIds = listOf("mean-dp", "rule-based", "dp-imitation", "250-dp", "280-dp")

    @JvmStatic
    fun main(args: Array<String>) {
        val (first, count, size) = args.take(3).map(String::toInt)
        val csv = File(args[3])
        val selected = args.getOrNull(4)?.split(",") ?: variants
        val samples = args.getOrNull(5)?.toInt() ?: 16
        require(first >= 0 && count > 0 && size in 2..4 && selected.all { it in variants } && samples >= 4)
        csv.parentFile?.mkdirs()
        val header = "seed,size,lineup,seat,policy,samples,total,rival,outcome,mean_fallback,server_fallback,decision_us"
        RandomAccessFile(csv, "rw").use { file ->
            var end = file.length()
            while (end > 0L) {
                file.seek(end - 1)
                if (file.read() == '\n'.code) break
                end--
            }
            file.setLength(end)
        }
        if (csv.length() == 0L) csv.writeText("$header\n")
        require(csv.useLines { it.first() } == header) { "Unexpected CSV header" }
        val finished = csv.useLines { lines ->
            lines.drop(1).filter { it.count { ch -> ch == ',' } == 11 }
                .map { it.split(',').take(6).joinToString(",") }.toHashSet()
        }
        val lineups = when (size) {
            2 -> (lineupIds + "human-rule").map { listOf(it) }
            3 -> listOf(listOf("mean-dp", "mean-dp"), listOf("rule-based", "dp-imitation"), listOf("human-rule", "250-dp"))
            else -> listOf(listOf("mean-dp", "mean-dp", "mean-dp"), listOf("rule-based", "dp-imitation", "250-dp"),
                listOf("human-rule", "250-dp", "280-dp"))
        }
        val jobs = (first.toLong() until first + count.toLong()).flatMap { seed ->
            lineups.flatMap { opponents ->
                (0 until size).flatMap { seat ->
                    selected.filter { it != "versus-rule-human" || "human-rule" in opponents }.mapNotNull { variant ->
                        val key = listOf(seed, size, opponents.joinToString("+"), seat, variant, samples).joinToString(",")
                        if (key in finished) null else Job(seed, opponents, seat, variant, key)
                    }
                }
            }
        }
        if (jobs.isEmpty()) {
            println("All games already present in ${csv.name}")
            return
        }
        val mean = TestDp.policy
        val target = TestDp.target
        val targetPolicy = TargetDpAgentPolicy(CompletableFuture.completedFuture(target))
        val fixed = CombinedAgentPolicy(listOf(mean, targetPolicy, TestDp.imitation, RuleBasedAgentPolicy()))
        val versus = VersusAgentPolicy(mean, fixed, { target }, Duration.ofMillis(100), samples)
        val ruleHuman = VersusAgentPolicy(mean, fixed, { target }, Duration.ofMillis(100), samples, humansPlayMean = false)
        val tapes = PythonDiceTapeSource()
        val adaptive = setOf("midpoint", "versus-dp", "versus-rule-human")
        fun play(seed: Long, seat: Int, opponents: List<String>, variant: String): GameResult {
            val ids = opponents.toMutableList().apply { add(seat, variant) }
            val seats = ids.mapIndexed { i, id ->
                Seat(i, id, if (id == "human-rule") Controller.Human else Controller.Agent(id, "evaluation"))
            }
            val game = Game.start("evaluation", seed, seats, tapes.tape(seed), Instant.EPOCH)
            val durations = mutableListOf<Long>()
            var internal = 0
            var fallback = 0
            while (!game.isFinished) {
                val current = game.currentSeatIndex
                val id = ids[current]
                val actor = if (id == "human-rule") Actor.Human else Actor.Agent(id, 0)
                val state = DecisionState(game.dice, game.rerollsLeft, game.scorecard(current),
                    if (id in adaptive)
                        PublicMatch(current, seats, game.scorecards, game.history) else null)
                val start = System.nanoTime()
                val decision = when (id) {
                    "midpoint" -> versus.choose(VersusAgentPolicy.ID, state, rollout = false)
                    "versus-dp" -> versus.decideWithDetails(id, state)
                    "versus-rule-human" -> ruleHuman.decideWithDetails(VersusAgentPolicy.ID, state)
                    "human-rule" -> PolicyDecision(RuleBasedAgentPolicy.move(state))
                    else -> fixed.decideWithDetails(id, state)
                }
                val elapsed = System.nanoTime() - start
                if (current == seat) {
                    durations += elapsed
                    if (decision.meanFallback) internal++
                }
                fun apply(move: AgentDecision) = when (move) {
                    is AgentDecision.Record -> { game.record(actor, move.category, game.version, Instant.EPOCH); Unit }
                    is AgentDecision.Reroll -> game.reroll(actor, move.positions, game.version, Instant.EPOCH)
                }
                try {
                    if (elapsed >= 1_000_000_000) {
                        fallback++
                        apply(RuleBasedAgentPolicy.move(state))
                    } else apply(decision.move)
                } catch (_: GameRuleException) {
                    fallback++
                    apply(RuleBasedAgentPolicy.move(state))
                }
            }
            val total = game.scorecard(seat).total
            val rival = game.scorecards.filterIndexed { i, _ -> i != seat }.maxOf { it.total }
            return GameResult(total, rival, total.compareTo(rival), internal, fallback,
                durations.joinToString(";") { (it / 1000).toString() })
        }
        // JVM and table caches warm up on seeds outside the reporting ranges.
        for (seat in 0 until size) for (variant in selected) play(3109000L + seat, seat, lineups.first(), variant)
        csv.appendTextWriter().use { writer ->
            for ((seed, round) in jobs.groupBy { it.seed }) {
                for (job in round) {
                    val result = play(job.seed, job.seat, job.opponents, job.variant)
                    writer.appendLine("${job.key},${result.total},${result.rival},${result.outcome},${result.internal},${result.fallback},${result.micros}")
                    writer.flush()
                }
                if ((seed - first + 1) % 8 == 0L) println("size=$size seeds=${seed - first + 1}/$count")
            }
        }
    }

    private fun File.appendTextWriter() = java.io.FileOutputStream(this, true).bufferedWriter()

    private data class Job(val seed: Long, val opponents: List<String>, val seat: Int, val variant: String, val key: String)

    private data class GameResult(
        val total: Int, val rival: Int, val outcome: Int, val internal: Int, val fallback: Int, val micros: String,
    )
}
