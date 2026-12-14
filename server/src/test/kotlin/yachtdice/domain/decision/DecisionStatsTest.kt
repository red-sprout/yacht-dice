package yachtdice.domain.decision

import org.junit.jupiter.api.Test
import java.time.Instant
import kotlin.test.assertEquals

class DecisionStatsTest {
    private fun log(agent: String, ms: Long, status: DecisionStatus = DecisionStatus.OK) = DecisionLog(
        "g", 0, 0, 1, agent, "$agent-1", listOf(1, 2, 3, 4, 5), 2, "RECORD CHOICE", ms * 1_000_000, status, Instant.EPOCH,
    )

    @Test
    fun `nearest-rank percentiles and counts per agent and version`() {
        // 1..100 ms: p50 is the 50th value, p95 the 95th.
        val logs = (1L..100L).map { log("a", it, if (it == 7L) DecisionStatus.TIMEOUT else DecisionStatus.OK) } +
            listOf(log("b", 3).copy(meanFallback = true), log("b", 9, DecisionStatus.INVALID))
        val (a, b) = DecisionStats.of(logs)
        assertEquals(listOf(100.0, 50.0, 95.0, 100.0), listOf(a.decisions.toDouble(), a.p50Ms, a.p95Ms, a.maxMs))
        assertEquals(listOf(1, 1, 0), listOf(a.timeouts, a.fallbacks, a.invalidActions))
        assertEquals(listOf(3.0, 9.0, 9.0), listOf(b.p50Ms, b.p95Ms, b.maxMs))
        assertEquals(listOf(1, 1), listOf(b.invalidActions, b.fallbacks))
        assertEquals(1, b.meanFallbacks)
    }
}
