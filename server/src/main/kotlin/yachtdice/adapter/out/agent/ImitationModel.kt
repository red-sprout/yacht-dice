package yachtdice.adapter.out.agent

import tools.jackson.databind.json.JsonMapper
import yachtdice.domain.game.Category
import yachtdice.domain.game.Rules
import yachtdice.domain.game.Scorecard
import java.io.InputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.security.MessageDigest

/**
 * The DP imitation model: the MLX network of src/yacht_dice/train_imitation.py run without MLX.
 *
 * The network scores every legal action from 40 features (see imitation_features.py) through two
 * hidden layers of 128 ReLU units, and the action with the highest score is played. Candidates and
 * features are built in the order of imitation_features.decision_features. Features are rounded to
 * float32 as MLX does; the layers then add in double precision, so scores can differ from the MLX
 * GPU in the last float32 bits and a move can differ only when two scores are that close.
 */
class ImitationModel private constructor(private val layers: List<Layer>, val sha256: String) {
    private class Layer(val weight: FloatArray, val bias: FloatArray, val inputs: Int, val outputs: Int)

    sealed interface Move {
        data class Record(val category: Category) : Move
        data class Reroll(val positions: List<Int>) : Move
    }

    /** Candidates in decision_features order and their scores. */
    data class Scored(val moves: List<Move>, val scores: DoubleArray) {
        /** np.argmax: the first highest score. */
        val chosen: Int
            get() {
                var best = 0
                for (i in 1 until scores.size) if (scores[i] > scores[best]) best = i
                return best
            }
    }

    fun score(dice: List<Int>, scorecard: Scorecard, rerollsLeft: Int): Scored {
        val counts = Rules.counts(dice)
        val base = FloatArray(STATE_FEATURES)
        for (face in 0 until Rules.FACES) base[face] = (counts[face].toDouble() / Rules.DICE_COUNT).toFloat()
        for (category in Category.all) base[Rules.FACES + category.ordinal] = if (scorecard.isOpen(category)) 1f else 0f
        base[Rules.FACES + CATEGORIES] =
            (minOf(scorecard.upperTotal, Rules.UPPER_BONUS_THRESHOLD).toDouble() / Rules.UPPER_BONUS_THRESHOLD).toFloat()
        base[Rules.FACES + CATEGORIES + 1] = (rerollsLeft.toDouble() / Rules.REROLLS_PER_TURN).toFloat()

        val moves = mutableListOf<Move>()
        val rows = mutableListOf<FloatArray>()
        for (category in scorecard.openCategories) {
            val option = scorecard.option(category, dice)
            val row = base.copyOf(FEATURE_COUNT)
            row[STATE_FEATURES + category.ordinal] = 1f
            row[STATE_FEATURES + CATEGORIES + Rules.FACES] = (option.points.toDouble() / MAX_SCORE).toFloat()
            row[STATE_FEATURES + CATEGORIES + Rules.FACES + 1] = (option.additionalBonus.toDouble() / Rules.UPPER_BONUS).toFloat()
            moves += Move.Record(category)
            rows += row
        }
        if (rerollsLeft > 0) {
            for (h in DiceTables.rerollHolds[DiceTables.rollIndex(dice)]) {
                val hold = DiceTables.histograms[h]
                val row = base.copyOf(FEATURE_COUNT)
                for (face in 0 until Rules.FACES) {
                    row[STATE_FEATURES + CATEGORIES + face] = (hold[face].toDouble() / Rules.DICE_COUNT).toFloat()
                }
                moves += Move.Reroll(DiceTables.rerollPositions(dice, hold))
                rows += row
            }
        }
        return Scored(moves, DoubleArray(rows.size) { forward(rows[it]) })
    }

    fun decide(dice: List<Int>, scorecard: Scorecard, rerollsLeft: Int): Move =
        score(dice, scorecard, rerollsLeft).let { it.moves[it.chosen] }

    private fun forward(features: FloatArray): Double {
        var input = DoubleArray(features.size) { features[it].toDouble() }
        layers.forEachIndexed { index, layer ->
            val output = DoubleArray(layer.outputs)
            for (o in 0 until layer.outputs) {
                var sum = layer.bias[o].toDouble()
                val offset = o * layer.inputs
                for (i in 0 until layer.inputs) sum += layer.weight[offset + i] * input[i]
                output[o] = if (index < layers.size - 1 && sum < 0) 0.0 else sum
            }
            input = output
        }
        return input[0]
    }

    companion object {
        private const val CATEGORIES = 12
        private const val STATE_FEATURES = Rules.FACES + CATEGORIES + 2
        const val FEATURE_COUNT = 2 * Rules.FACES + 2 * CATEGORIES + 4
        private const val MAX_SCORE = 50.0
        private val SHAPES = listOf(
            "layers.0" to (FEATURE_COUNT to 128),
            "layers.2" to (128 to 128),
            "layers.4" to (128 to 1),
        )

        /** Reads MLX save_weights output: safetensors with float32 Linear weights and biases. */
        fun load(stream: InputStream): ImitationModel {
            val bytes = stream.use { it.readAllBytes() }
            val sha = MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }
            val buffer = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN)
            val headerSize = buffer.getLong(0).toInt()
            val header = JsonMapper.builder().build().readTree(String(bytes, 8, headerSize, Charsets.UTF_8))
            val dataStart = 8 + headerSize
            fun tensor(name: String, shape: List<Int>): FloatArray {
                val entry = header[name] ?: error("Missing tensor $name")
                check(entry["dtype"].asString() == "F32") { "$name is not float32" }
                val actual = (0 until entry["shape"].size()).map { entry["shape"][it].asInt() }
                check(actual == shape) { "$name has shape $actual, expected $shape" }
                val start = dataStart + entry["data_offsets"][0].asInt()
                val count = shape.fold(1) { a, b -> a * b }
                return FloatArray(count) { buffer.getFloat(start + it * 4) }
            }
            val layers = SHAPES.map { (name, size) ->
                val (inputs, outputs) = size
                Layer(tensor("$name.weight", listOf(outputs, inputs)), tensor("$name.bias", listOf(outputs)), inputs, outputs)
            }
            return ImitationModel(layers, sha)
        }
    }
}
