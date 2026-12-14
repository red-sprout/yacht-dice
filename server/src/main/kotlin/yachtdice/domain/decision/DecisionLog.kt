package yachtdice.domain.decision

import java.time.Instant
import kotlin.math.ceil

/**
 * How an AI decision ended. Anything but [OK] means the agent's move was not used and the
 * rule-based player moved instead.
 */
enum class DecisionStatus {
    /** The agent answered in time with a legal move. */
    OK,

    /** The agent did not answer within the time limit. */
    TIMEOUT,

    /** The agent failed, for example because it is not connected yet. */
    ERROR,

    /** The agent answered with a move the rules refuse. */
    INVALID,
}

/** One decision by an agent seat. [gameVersion] is the game version the decision was made on. */
data class DecisionLog(
    val gameId: String,
    val gameVersion: Long,
    val seatIndex: Int,
    val turn: Int,
    val agentId: String,
    val policyVersion: String,
    val dice: List<Int>,
    val rerollsLeft: Int,
    val action: String,
    val decisionNanos: Long,
    val status: DecisionStatus,
    val decidedAt: Instant,
    val meanFallback: Boolean = false,
) {
    val fallback: Boolean get() = status != DecisionStatus.OK
}

/**
 * Decision times and failures of one agent and policy version. Latencies are in milliseconds
 * and use the nearest-rank percentile, so p95 is a time some decision actually took.
 */
data class DecisionStats(
    val agentId: String,
    val policyVersion: String,
    val decisions: Int,
    val p50Ms: Double,
    val p95Ms: Double,
    val maxMs: Double,
    val timeouts: Int,
    val errors: Int,
    val invalidActions: Int,
    val fallbacks: Int,
    val lastDecidedAt: Instant,
    val meanFallbacks: Int,
) {
    companion object {
        /** Groups the logs by agent and policy version, in the order each group first appears. */
        fun of(logs: List<DecisionLog>): List<DecisionStats> =
            logs.groupBy { it.agentId to it.policyVersion }.map { (key, group) ->
                val sorted = group.map { it.decisionNanos }.sorted()
                DecisionStats(
                    agentId = key.first,
                    policyVersion = key.second,
                    decisions = group.size,
                    p50Ms = percentile(sorted, 0.50),
                    p95Ms = percentile(sorted, 0.95),
                    maxMs = sorted.last() / NANOS_PER_MS,
                    timeouts = group.count { it.status == DecisionStatus.TIMEOUT },
                    errors = group.count { it.status == DecisionStatus.ERROR },
                    invalidActions = group.count { it.status == DecisionStatus.INVALID },
                    fallbacks = group.count { it.fallback },
                    lastDecidedAt = group.maxOf { it.decidedAt },
                    meanFallbacks = group.count { it.meanFallback },
                )
            }

        /** Nearest rank: the smallest value with at least [p] of the values at or below it. */
        fun percentile(sorted: List<Long>, p: Double): Double {
            require(sorted.isNotEmpty())
            val rank = ceil(p * sorted.size).toInt().coerceIn(1, sorted.size)
            return sorted[rank - 1] / NANOS_PER_MS
        }

        private const val NANOS_PER_MS = 1_000_000.0
    }
}
