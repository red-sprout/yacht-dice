package yachtdice.adapter.out.agent

import org.junit.jupiter.api.Test
import yachtdice.adapter.out.dice.PythonDiceTapeSource
import yachtdice.application.port.out.AgentDecision
import yachtdice.domain.game.Actor
import yachtdice.domain.game.Category
import yachtdice.domain.game.Controller
import yachtdice.domain.game.Game
import yachtdice.domain.game.Seat
import yachtdice.domain.game.Scorecard
import java.time.Instant
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** The value of any move, which the LLM baseline uses to measure regret against the average DP. */
class MeanDpMoveValueTest {
    private val dp = TestDp.dp

    @Test
    fun `the DP's own move is worth what decide says and no legal move is worth more`() {
        var checked = 0
        for (seed in 2_000_001L..2_000_004L) {
            val seat = Seat(0, "DP", Controller.Agent(MeanDpAgentPolicy.AGENT_ID, MeanDpAgentPolicy.POLICY_VERSION))
            val game = Game.start("value-$seed", seed, listOf(seat), PythonDiceTapeSource().tape(seed), Instant.EPOCH)
            val actor = Actor.Agent(MeanDpAgentPolicy.AGENT_ID, 0)
            while (!game.isFinished) {
                val card = game.scorecard(0)
                val dice = game.dice
                val best = dp.decide(dice, card.openMask, card.upperTotal, game.rerollsLeft)
                val move = when (best) {
                    is MeanDp.Choice.Record -> AgentDecision.Record(best.category)
                    is MeanDp.Choice.Reroll -> AgentDecision.Reroll(best.positions)
                }
                assertEquals(best.value, dp.moveValue(dice, card.openMask, card.upperTotal, game.rerollsLeft, move)!!, 1e-9)
                for (other in legalMoves(card, game.rerollsLeft)) {
                    val value = dp.moveValue(dice, card.openMask, card.upperTotal, game.rerollsLeft, other)!!
                    assertTrue(value <= best.value + 1e-9, "$other beats $best on seed $seed")
                }
                checked++
                when (move) {
                    is AgentDecision.Record -> game.record(actor, move.category, game.version, Instant.EPOCH)
                    is AgentDecision.Reroll -> game.reroll(actor, move.positions, game.version, Instant.EPOCH)
                }
            }
        }
        assertTrue(checked > 100)
    }

    @Test
    fun `moves the rules refuse have no value`() {
        val card = Scorecard().record(Category.YACHT, 0)
        val dice = listOf(6, 6, 6, 6, 6)
        val mask = card.openMask
        assertNull(dp.moveValue(dice, mask, 0, 2, AgentDecision.Record(Category.YACHT)))
        assertNull(dp.moveValue(dice, mask, 0, 0, AgentDecision.Reroll(listOf(1))))
        assertNull(dp.moveValue(dice, mask, 0, 2, AgentDecision.Reroll(emptyList())))
        assertNull(dp.moveValue(dice, mask, 0, 2, AgentDecision.Reroll(listOf(1, 1))))
        assertNull(dp.moveValue(dice, mask, 0, 2, AgentDecision.Reroll(listOf(6))))
        // Rerolling all five dice is worth the same from any roll.
        val all = AgentDecision.Reroll(listOf(1, 2, 3, 4, 5))
        assertEquals(dp.moveValue(dice, mask, 0, 2, all)!!, dp.moveValue(listOf(1, 2, 3, 4, 6), mask, 0, 2, all)!!, 1e-12)
    }

    private fun legalMoves(card: Scorecard, rerollsLeft: Int): List<AgentDecision> {
        val records = card.openCategories.map { AgentDecision.Record(it) }
        if (rerollsLeft == 0) return records
        val rerolls = (1 until 32).map { bits -> AgentDecision.Reroll((1..5).filter { bits and (1 shl (it - 1)) != 0 }) }
        return records + rerolls
    }
}
