package yachtdice.adapter.out.agent

import org.junit.jupiter.api.Test
import yachtdice.adapter.out.dice.PythonDiceTapeSource
import yachtdice.domain.game.Category
import yachtdice.domain.game.DiceTape
import kotlin.test.assertEquals

/** Compares the Kotlin port with values exported from src/yacht_dice by scripts/export_mean_dp_fixture.py. */
class MeanDpParityTest {
    private val fixture = TestDp.fixture
    private val dp = TestDp.dp

    @Test
    fun `dice tapes match Python dice_tape`() {
        val source = PythonDiceTapeSource()
        for (tape in fixture["tapes"].items()) {
            val seed = tape["seed"].asLong()
            val expected = DiceTape(tape["faces"].ints().toIntArray())
            val actual = source.tape(seed)
            for (turn in 0 until 12) for (stage in 0..2) for (position in 1..5) {
                assertEquals(expected.face(turn, stage, position), actual.face(turn, stage, position), "seed $seed")
            }
        }
    }

    @Test
    fun `start values match FullGameDP bit for bit`() {
        assertEquals(190.0414855476734, dp.startValue())
        var compared = 0
        for (entry in fixture["start_values"].items()) {
            val expected = entry["value"].asDouble()
            val actual = dp.startValue(entry["mask"].asInt(), entry["upper"].asInt())
            assertEquals(expected.toRawBits(), actual.toRawBits(), "mask ${entry["mask"]} upper ${entry["upper"]}: $expected vs $actual")
            compared++
        }
        assertEquals(601, compared)
    }

    @Test
    fun `every decision matches FullGameDP move on the same state`() {
        var compared = 0
        for (entry in fixture["decisions"].items()) {
            val choice = dp.decide(
                entry["dice"].ints(),
                entry["open_mask"].asInt(),
                entry["upper_total"].asInt(),
                entry["rerolls"].asInt(),
            )
            val expected = if (!entry["record"].isNull) {
                "record ${entry["record"].asString()}"
            } else {
                "reroll ${entry["reroll"].ints()}"
            }
            val actual = when (choice) {
                is MeanDp.Choice.Record -> "record ${choice.category.name}"
                is MeanDp.Choice.Reroll -> "reroll ${choice.positions}"
            }
            assertEquals(expected, actual, "state $entry")
            compared++
        }
        assertEquals(2207, compared)
        Category.entries // keeps the enum names used above in sync with Python
    }

    @Test
    fun `full games on the same tapes end with the same totals`() {
        for (entry in fixture["scores"].items()) {
            assertEquals(entry["total"].asInt(), TestDp.playSolo(entry["seed"].asLong()), "seed ${entry["seed"]}")
        }
    }
}
