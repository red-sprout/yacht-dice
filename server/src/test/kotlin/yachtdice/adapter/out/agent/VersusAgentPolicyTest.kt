package yachtdice.adapter.out.agent

import org.junit.jupiter.api.Test
import yachtdice.application.port.out.AgentDecision
import yachtdice.application.port.out.DecisionState
import yachtdice.application.port.out.PublicMatch
import yachtdice.domain.game.Category
import yachtdice.domain.game.Controller
import yachtdice.domain.game.DiceTape
import yachtdice.domain.game.EventKind
import yachtdice.domain.game.Scorecard
import yachtdice.domain.game.Seat
import yachtdice.domain.game.TurnEvent
import java.time.Duration
import java.time.Instant
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertTrue

class VersusAgentPolicyTest {
    private val seats = listOf(Seat(0, "상대", Controller.Human), Seat(1, "대전형", Controller.Agent(VersusAgentPolicy.ID, "test")))
    private val card = Scorecard(Category.all.map { if (it == Category.CHOICE) null else 0 })
    private val dice = listOf(1, 1, 1, 1, 6)
    private fun state(other: Int, left: Int = 1) = DecisionState(dice, left, card,
        PublicMatch(1, seats, listOf(card.record(Category.CHOICE, other), card), emptyList()))

    @Test
    fun `finished rival changes the target and the move while own dice and card stay the same`() {
        val policy = VersusAgentPolicy(TestDp.policy, TestDp.policy, { TestDp.target }, Duration.ofMillis(100), nanoTime = { 0 })
        assertEquals(AgentDecision.Record(Category.CHOICE), policy.decide(VersusAgentPolicy.ID, state(9)))
        assertIs<AgentDecision.Reroll>(policy.decide(VersusAgentPolicy.ID, state(10)))
        assertEquals(AgentDecision.Record(Category.CHOICE), policy.decide(VersusAgentPolicy.ID, state(10, left = 0)))
    }

    @Test
    fun `exhausting decision budget returns the mean move with a distinct flag`() {
        val policy = VersusAgentPolicy(TestDp.policy, TestDp.policy, { TestDp.target }, Duration.ZERO)
        val state = state(9)
        val result = policy.decideWithDetails(VersusAgentPolicy.ID, state)
        assertTrue(result.meanFallback)
        assertEquals(TestDp.policy.decide(MeanDpAgentPolicy.AGENT_ID, state), result.move)
    }

    @Test
    fun `rival open category can change the move at the same rival total`() {
        val policy = VersusAgentPolicy(TestDp.policy, TestDp.policy, { TestDp.target }, Duration.ofMillis(100), nanoTime = { 0 })
        fun rival(open: Category) = Scorecard(Category.all.map { if (it == open) null else 0 })
        val possibleRolls = listOf(listOf(1, 1, 1, 1, 6), listOf(2, 2, 2, 3, 6), listOf(3, 3, 4, 6, 6))
        assertTrue(possibleRolls.any { roll ->
            val now = listOf(TurnEvent(Instant.EPOCH, 0, 12, EventKind.ROLL, roll))
            val players = listOf(seats[1].copy(index = 0), seats[0].copy(index = 1))
            val moves = listOf(Category.CHOICE, Category.YACHT).map { open ->
                policy.decide(VersusAgentPolicy.ID, DecisionState(
                    roll, 2, card, PublicMatch(0, players, listOf(card, rival(open)), now),
                ))
            }
            moves[0] != moves[1]
        })
    }

    @Test
    fun `only moved positions disclose future faces to a later seat`() {
        val events = listOf(
            TurnEvent(Instant.EPOCH, 0, 1, EventKind.ROLL, dice),
            TurnEvent(Instant.EPOCH, 0, 1, EventKind.REROLL, listOf(1, 4, 1, 1, 3), listOf(2, 5)),
            TurnEvent(Instant.EPOCH, 1, 1, EventKind.ROLL, dice),
        )
        val revealed = VersusAgentPolicy.revealedDice(PublicMatch(1, seats, listOf(card, card), events))
        assertEquals(dice, revealed.take(5))
        assertEquals(listOf(0, 4, 0, 0, 3), revealed.slice(5..9))
        assertEquals(0, revealed[DiceTape.index(0, 2, 2)])
    }
}
