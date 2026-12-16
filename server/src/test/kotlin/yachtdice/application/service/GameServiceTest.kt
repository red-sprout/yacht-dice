package yachtdice.application.service

import org.junit.jupiter.api.Test
import yachtdice.adapter.out.agent.RuleBasedAgentPolicy
import yachtdice.adapter.out.dice.PythonDiceTapeSource
import yachtdice.adapter.out.persistence.InMemoryGameRepository
import yachtdice.application.port.`in`.SeatRequest
import yachtdice.application.port.`in`.StartGameCommand
import yachtdice.application.port.out.AgentDecision
import yachtdice.application.port.out.AgentDescriptor
import yachtdice.application.port.out.AgentPolicyPort
import yachtdice.application.port.out.DecisionLogRepository
import yachtdice.application.port.out.DecisionState
import yachtdice.application.port.out.MatchRecordRepository
import yachtdice.domain.decision.DecisionLog
import yachtdice.domain.decision.DecisionStatus
import yachtdice.domain.game.Category
import yachtdice.domain.match.MatchRecord
import java.time.Clock
import java.time.Duration
import java.time.Instant
import java.time.ZoneOffset
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/** The time limit and the fallback around agent decisions, with a stub agent. */
class GameServiceTest {
    private class Stub(val timeoutMs: Long? = null, val move: (DecisionState) -> AgentDecision) : AgentPolicyPort {
        override fun agents() = listOf(AgentDescriptor("stub", "stub", "test", "stub-1", null, decisionTimeoutMs = timeoutMs))
        override fun decide(agentId: String, state: DecisionState) = move(state)
    }

    private class Logs : DecisionLogRepository {
        val all = mutableListOf<DecisionLog>()
        override fun append(log: DecisionLog) { all += log }
        override fun list() = all.toList()
    }

    private class Matches : MatchRecordRepository {
        val all = mutableListOf<MatchRecord>()
        override fun append(record: MatchRecord) { all += record }
        override fun list() = all.toList()
    }

    private val logs = Logs()

    private fun service(
        timeout: Duration = Duration.ofMillis(200),
        agentTimeoutMs: Long? = null,
        move: (DecisionState) -> AgentDecision,
    ) = GameService(
        games = InMemoryGameRepository(),
        matches = Matches(),
        tapes = PythonDiceTapeSource(),
        seeds = { 1 },
        agents = Stub(agentTimeoutMs, move),
        decisions = logs,
        clock = Clock.fixed(Instant.EPOCH, ZoneOffset.UTC),
        decisionTimeout = timeout,
        fallback = RuleBasedAgentPolicy::move,
    )

    private fun stepOnce(service: GameService): Pair<yachtdice.domain.game.GameSnapshot, DecisionLog> {
        val game = service.start(StartGameCommand(listOf(SeatRequest("AI", "stub")), 2302))
        val next = service.step(game.id, game.version)
        return next to logs.all.single()
    }

    @Test
    fun `a legal answer in time is played and logged`() {
        val (game, log) = stepOnce(service { AgentDecision.Record(Category.CHOICE) })
        assertEquals(DecisionStatus.OK, log.status)
        assertEquals("RECORD CHOICE", log.action)
        assertEquals(1, game.scorecards[0].filledCount)
        assertEquals("stub-1", log.policyVersion)
        assertEquals(log.decisionNanos, game.history.last { it.decisionNanos != null }.decisionNanos)
    }

    @Test
    fun `a slow agent is abandoned and the rule-based player moves`() {
        val (game, log) = stepOnce(service(Duration.ofMillis(50)) { Thread.sleep(2_000); AgentDecision.Record(Category.YACHT) })
        assertEquals(DecisionStatus.TIMEOUT, log.status)
        assertTrue(log.fallback)
        assertTrue(log.decisionNanos in 50_000_000L..1_000_000_000L, "took ${log.decisionNanos} ns")
        assertEquals(1, game.version)
        assertTrue(game.scorecards[0].scores[Category.YACHT.ordinal] == null)
    }

    @Test
    fun `a failing agent and an illegal move fall back`() {
        val (_, failed) = stepOnce(service { error("not ready") })
        assertEquals(DecisionStatus.ERROR, failed.status)
        logs.all.clear()
        val (game, invalid) = stepOnce(service { AgentDecision.Reroll(listOf(1, 1)) })
        assertEquals(DecisionStatus.INVALID, invalid.status)
        assertTrue(invalid.fallback)
        assertEquals(1, game.version)
        val stats = service { AgentDecision.Record(Category.CHOICE) }.decisionStats().single()
        assertEquals(listOf(1, 1, 0), listOf(stats.invalidActions, stats.fallbacks, stats.timeouts))
    }

    @Test
    fun `an agent with its own time limit gets that limit`() {
        val (_, log) = stepOnce(service(Duration.ofMillis(50), agentTimeoutMs = 2_000) {
            Thread.sleep(200)
            AgentDecision.Record(Category.CHOICE)
        })
        assertEquals(DecisionStatus.OK, log.status)
        assertEquals("RECORD CHOICE", log.action)
    }
}
