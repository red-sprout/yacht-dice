package yachtdice.adapter.out.agent

import org.junit.jupiter.api.Test
import tools.jackson.databind.JsonNode
import tools.jackson.databind.json.JsonMapper
import yachtdice.domain.game.Scorecard
import java.nio.file.Files
import java.nio.file.Path
import java.util.zip.GZIPInputStream
import kotlin.math.abs
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/**
 * Compares the Kotlin forward pass with the MLX model on values exported by
 * scripts/export_imitation_fixture.py, then replays the published common-seed evaluation.
 */
class ImitationModelTest {
    private val fixture: JsonNode by lazy {
        val stream = javaClass.getResourceAsStream("/imitation/mlx-fixture.json.gz")!!
        JsonMapper.builder().build().readTree(GZIPInputStream(stream))
    }

    @Test
    fun `candidates, scores and moves match MLX on 32 games`() {
        val model = TestDp.imitation.model
        assertEquals(fixture["checkpoint_sha256"].asString(), model.sha256)
        var largest = 0.0
        var sameMove = 0
        val states = fixture["states"].items()
        for (state in states) {
            val card = Scorecard(state["card"].items().map { if (it.isNull) null else it.asInt() })
            assertEquals(state["open_mask"].asInt(), card.openMask)
            val scored = model.score(state["dice"].ints(), card, state["rerolls"].asInt())
            val expectedMoves = state["moves"].items().map { if (it.isString) it.asString() else it.ints().toString() }
            val moves = scored.moves.map {
                when (it) {
                    is ImitationModel.Move.Record -> it.category.name
                    is ImitationModel.Move.Reroll -> it.positions.toString()
                }
            }
            assertEquals(expectedMoves, moves, "candidates for seed ${state["seed"]}")
            val expected = state["scores"].items().map { it.asDouble() }
            for (i in expected.indices) largest = maxOf(largest, abs(expected[i] - scored.scores[i]))
            if (scored.chosen == state["chosen"].asInt()) sameMove++
        }
        println("MLX states ${states.size}: same move in $sameMove, largest score difference $largest")
        assertTrue(largest < 1e-4, "largest score difference $largest")
        assertEquals(states.size, sameMove)
        for (game in fixture["totals"].items()) {
            val seed = game["seed"].asLong()
            assertEquals(game["total"].asInt(), playImitation(seed), "seed $seed")
        }
    }

    /**
     * The published imitation-80000-100 column ran on the MLX GPU in batches, where matrix products
     * drift from float64 by up to about 0.002 and some near-tied moves went the other way. The
     * fixture's totals come from the same model on the MLX CPU, which the server must match exactly.
     */
    @Test
    fun `server games match the MLX CPU on all 8,192 evaluation seeds`() {
        val first = fixture["evaluation_first_seed"].asLong()
        val expected = fixture["evaluation_totals"].ints()
        val server = expected.indices.toList().parallelStream().map { playImitation(first + it) }.toList()
        val different = expected.indices.filter { expected[it] != server[it] }.map { first + it }
        val path = Path.of("../docs/analysis/yacht-dp/scores.csv.gz")
        val lines = GZIPInputStream(Files.newInputStream(path)).bufferedReader().readLines()
        val column = lines.first().split(",").indexOf("imitation-80000-100")
        val published = lines.drop(1).map { it.split(",")[column].toInt() }
        val samePublished = published.indices.count { published[it] == server[it] }
        println("imitation-80000-100: ${expected.size} seeds, ${expected.size - different.size} equal to MLX CPU, " +
            "$samePublished equal to the published GPU run; means %.4f server, %.4f published"
                .format(server.average(), published.average()))
        assertEquals(emptyList(), different.take(5), "${different.size} seeds differ from the MLX CPU")
        assertEquals(8192, expected.size)
        // The published 95% interval half-width is about 0.8 points.
        assertTrue(abs(server.average() - published.average()) < 0.5)
    }

    private fun playImitation(seed: Long) =
        TestDp.playSolo(seed, TestDp.imitation, ImitationAgentPolicy.AGENT_ID, ImitationAgentPolicy.POLICY_VERSION)
}
