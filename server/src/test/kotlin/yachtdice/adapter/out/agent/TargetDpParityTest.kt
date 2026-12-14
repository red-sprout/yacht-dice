package yachtdice.adapter.out.agent

import org.junit.jupiter.api.Test
import tools.jackson.databind.JsonNode
import tools.jackson.databind.json.JsonMapper
import java.util.zip.GZIPInputStream
import kotlin.test.assertEquals

/**
 * Compares the Kotlin target DP with the C++ analysis oracle on values exported by
 * scripts/export_target_dp_fixture.py. Every value must match to the last bit.
 */
class TargetDpParityTest {
    private val fixture: JsonNode by lazy {
        val stream = javaClass.getResourceAsStream("/target-dp/oracle-fixture.json.gz")!!
        JsonMapper.builder().build().readTree(GZIPInputStream(stream))
    }

    @Test
    fun `start values match the oracle bit for bit`() {
        val dp = TestDp.target
        val rows = fixture["start_values"].items()
        val wrong = rows.filter { row ->
            val value = dp.read(row[0].asInt(), row[1].asInt(), row[2].asInt())
            value.toBits() != java.lang.Double.parseDouble(hexToDecimal(row[3].asString())).toBits()
        }
        assertEquals(emptyList(), wrong.take(5).map { it.toString() }, "${wrong.size} of ${rows.size} differ")
        assertEquals(3008, rows.size)
    }

    @Test
    fun `action values and moves match the oracle on 64 games`() {
        val dp = TestDp.target
        val states = fixture["states"].items()
        var mismatched = 0
        val examples = mutableListOf<String>()
        for (state in states) {
            val mask = state["open_mask"].asInt()
            val upper = minOf(63, state["upper_total"].asInt())
            val need = state["need"].asInt()
            val roll = state["roll"].asInt()
            val rerolls = state["rerolls"].asInt()
            val values = dp.actionValues(mask, upper, need, roll, rerolls)
            val expected = DoubleArray(values.size) { Double.NEGATIVE_INFINITY }
            for (entry in state["values"].items()) {
                expected[entry[0].asInt()] = java.lang.Double.parseDouble(hexToDecimal(entry[1].asString()))
            }
            val move = dp.move(mask, upper, need, roll, rerolls)
            val valuesSame = values.indices.all { values[it].toBits() == expected[it].toBits() }
            if (!valuesSame || move != state["move"].asInt()) {
                mismatched++
                if (examples.size < 3) examples += "seed ${state["seed"]} target ${state["target"]} move $move"
            }
        }
        assertEquals(emptyList(), examples, "$mismatched of ${states.size} states differ")
        assertEquals(2208, states.size)
    }

    /** Python float.hex output such as 0x1.8p+1, which Java parses with a binary exponent. */
    private fun hexToDecimal(text: String): String = when (text) {
        "inf" -> "Infinity"
        "-inf" -> "-Infinity"
        else -> text
    }
}
