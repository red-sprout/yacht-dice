package yachtdice.domain.game

import org.junit.jupiter.api.Test
import org.junit.jupiter.api.assertThrows
import java.time.Instant
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

class GameTest {
    private val now = Instant.EPOCH
    private val human = Actor.Human

    /** Turn t's first roll is [first]; every reroll at stage s gives face 1 + s. */
    private fun tape(first: (Int) -> List<Int>) = DiceTape(IntArray(DiceTape.SIZE) { i ->
        val position = i % 5
        val stage = i / 5 % 3
        val turn = i / 15
        if (stage == 0) first(turn)[position] else stage + 1
    })

    private fun game(seats: Int = 1, first: (Int) -> List<Int> = { listOf(1, 2, 3, 4, 5) }) =
        Game.start("g", 1, (0 until seats).map { Seat(it, "P$it", Controller.Human) }, tape(first), now)

    @Test
    fun `rerolling changes only the chosen positions and is limited to two`() {
        val game = game { listOf(6, 6, 6, 1, 1) }
        assertEquals(listOf(6, 6, 6, 1, 1), game.dice)
        game.reroll(human, listOf(4, 5), game.version, now)
        assertEquals(listOf(6, 6, 6, 2, 2), game.dice)
        assertEquals(1, game.rerollsLeft)
        game.reroll(human, listOf(1, 2, 3, 4, 5), game.version, now)
        assertEquals(listOf(3, 3, 3, 3, 3), game.dice)
        assertEquals(0, game.rerollsLeft)
        val error = assertThrows<GameRuleException> { game.reroll(human, listOf(1), game.version, now) }
        assertEquals(RuleError.NO_REROLLS_LEFT, error.error)
        assertEquals(listOf(3, 3, 3, 3, 3), game.dice)
    }

    @Test
    fun `invalid reroll positions are refused without changing the game`() {
        val game = game()
        for ((positions, error) in listOf(
            emptyList<Int>() to RuleError.NO_DICE_SELECTED,
            listOf(0) to RuleError.INVALID_POSITION,
            listOf(6) to RuleError.INVALID_POSITION,
            listOf(2, 2) to RuleError.DUPLICATE_POSITION,
        )) {
            assertEquals(error, assertThrows<GameRuleException> { game.reroll(human, positions, game.version, now) }.error)
        }
        assertEquals(0, game.version)
        assertEquals(2, game.rerollsLeft)
    }

    @Test
    fun `a zero can be recorded right after the first roll and the slot cannot be reused`() {
        val game = game()
        val option = game.record(human, Category.YACHT, 0, now)
        assertEquals(0, option.points)
        assertEquals(0, game.scorecard(0).scores[Category.YACHT.ordinal])
        assertTrue(Category.YACHT !in game.scoreOptions().map { it.category })
        val error = assertThrows<GameRuleException> { game.record(human, Category.YACHT, game.version, now) }
        assertEquals(RuleError.SLOT_FILLED, error.error)
        assertEquals(2, game.currentTurn)
    }

    @Test
    fun `a repeated request with the same version is refused, so a score is recorded once`() {
        val game = game()
        val version = game.version
        game.record(human, Category.CHOICE, version, now)
        val error = assertThrows<GameRuleException> { game.record(human, Category.ONES, version, now) }
        assertEquals(RuleError.VERSION_CONFLICT, error.error)
        assertEquals(1, game.scorecard(0).filledCount)
    }

    @Test
    fun `upper 62 earns no bonus and 63 earns 35 once`() {
        val sixtyTwo = Scorecard(listOf(4, 8, 12, 16, 10, 12, null, null, null, null, null, null))
        assertEquals(62, sixtyTwo.upperTotal)
        assertEquals(0, sixtyTwo.bonus)
        assertEquals(62, sixtyTwo.total)
        val sixtyThree = Scorecard(listOf(3, 6, 12, 16, 20, 6, null, null, null, null, null, null))
        assertEquals(63, sixtyThree.upperTotal)
        assertEquals(35, sixtyThree.bonus)
        assertEquals(98, sixtyThree.total)
        val withLower = sixtyThree.record(Category.CHOICE, 20).record(Category.YACHT, 50)
        assertEquals(168, withLower.total)
    }

    @Test
    fun `the preview shows the newly earned bonus only when the slot crosses 63`() {
        val card = Scorecard(listOf(3, 6, 9, 12, 3, null, null, null, null, null, null, null))
        assertEquals(33, card.upperTotal)
        assertEquals(ScoreOption(Category.SIXES, 30, 35), card.option(Category.SIXES, listOf(6, 6, 6, 6, 6)))
        assertEquals(ScoreOption(Category.YACHT, 50, 0), card.option(Category.YACHT, listOf(6, 6, 6, 6, 6)))
        assertEquals(ScoreOption(Category.SIXES, 24, 0), card.option(Category.SIXES, listOf(6, 6, 6, 6, 1)))
        val earned = Scorecard(listOf(3, 6, 12, 16, 20, 6, null, null, null, null, null, null))
        assertEquals(ScoreOption(Category.SIXES, 30, 0), earned.option(Category.SIXES, listOf(6, 6, 6, 6, 6)))
    }

    @Test
    fun `scores follow rules py`() {
        fun s(vararg dice: Int) = Rules.categoryScores(Rules.counts(dice.toList())).toList()
        assertEquals(listOf(0, 0, 0, 0, 0, 30, 30, 24, 30, 0, 0, 50), s(6, 6, 6, 6, 6))
        assertEquals(0, s(6, 6, 6, 6, 2)[Category.FULL_HOUSE.ordinal])
        assertEquals(listOf(15, 0), s(1, 2, 3, 4, 4).subList(9, 11))
        assertEquals(listOf(15, 30), s(1, 2, 3, 4, 5).subList(9, 11))
        assertEquals(listOf(15, 30), s(2, 3, 4, 5, 6).subList(9, 11))
    }

    @Test
    fun `seats take turns and a four seat game ends after 48 records`() {
        val game = game(seats = 4)
        var records = 0
        while (!game.isFinished) {
            assertEquals(records % 4, game.currentSeatIndex)
            game.record(human, game.scoreOptions().first().category, game.version, now)
            records++
        }
        assertEquals(48, records)
        assertNull(game.currentSeat)
        assertEquals(RuleError.GAME_FINISHED,
            assertThrows<GameRuleException> { game.reroll(human, listOf(1), game.version, now) }.error)
        assertEquals(RuleError.GAME_FINISHED,
            assertThrows<GameRuleException> { game.record(human, Category.ONES, game.version, now) }.error)
    }

    @Test
    fun `ties share the rank and count as draws, solo games have no outcome`() {
        val tie = game(seats = 3)
        while (!tie.isFinished) {
            val category = tie.scoreOptions().first().category
            if (tie.currentSeatIndex == 2) {
                // The third seat turns 1 2 3 4 5 into 1 2 3 4 2 and scores less.
                tie.reroll(human, listOf(5), tie.version, now)
                tie.record(human, tie.scoreOptions().first().category, tie.version, now)
            } else {
                tie.record(human, category, tie.version, now)
            }
        }
        val standings = tie.standings()
        assertEquals(tie.scorecard(0).total, tie.scorecard(1).total)
        assertTrue(tie.scorecard(2).total < tie.scorecard(0).total)
        assertEquals(listOf(1, 1, 3), standings.map { it.rank })
        assertEquals(listOf(Outcome.DRAW, Outcome.DRAW, Outcome.LOSS), standings.map { it.outcome })

        val solo = game()
        while (!solo.isFinished) solo.record(human, solo.scoreOptions().first().category, solo.version, now)
        assertNull(solo.standings().single().outcome)
    }

    @Test
    fun `only the controller of the seat in turn can act`() {
        val seats = listOf(Seat(0, "P", Controller.Human), Seat(1, "AI", Controller.Agent("mean-dp", "v")))
        val game = Game.start("g", 1, seats, tape { listOf(1, 2, 3, 4, 5) }, now)
        assertEquals(RuleError.NOT_YOUR_TURN, assertThrows<GameRuleException> {
            game.record(Actor.Agent("mean-dp", 0), Category.ONES, 0, now)
        }.error)
        game.record(human, Category.ONES, 0, now)
        assertEquals(RuleError.NOT_YOUR_TURN, assertThrows<GameRuleException> {
            game.record(human, Category.ONES, 1, now)
        }.error)
        game.record(Actor.Agent("mean-dp", 0), Category.ONES, 1, now)
        assertEquals(0, game.currentSeatIndex)
    }
}
