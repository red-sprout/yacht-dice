package yachtdice.adapter.out.agent

import yachtdice.application.port.out.AgentDecision
import yachtdice.domain.game.Category
import yachtdice.domain.game.Rules
import java.util.concurrent.ConcurrentHashMap
import java.util.stream.IntStream

/**
 * Kotlin port of FullGameDP in src/yacht_dice/recording_dp.py, the "평균 DP" policy.
 *
 * Tables, loop order, sums and tie-breaks follow the Python code step by step so that the
 * same state gives the same values to the last bit and the same choice. Python 3.12 adds
 * floats in sum() with Neumaier compensation, and [firstRollValue] does the same.
 */
class MeanDp private constructor() {
    private val histograms = DiceTables.histograms
    private val firstRoll = DiceTables.firstRoll
    private val weights = DiceTables.weights
    private val extensions = DiceTables.extensions
    private val rerollHolds = DiceTables.rerollHolds
    private val scores = DiceTables.scores // [category][roll]
    private val turnValues = DoubleArray(MASKS * UPPERS) { Double.NaN }
    private val outcomesByCard = ConcurrentHashMap<Int, List<DoubleArray>>()

    init {
        for (upper in 0..Rules.UPPER_BONUS_THRESHOLD) turnValues[upper] = 0.0
        // A mask only reads masks with one slot fewer, so each slot count can run in parallel.
        for (open in 1..Category.all.size) {
            IntStream.range(1, MASKS).filter { Integer.bitCount(it) == open }.parallel().forEach { mask ->
                val categories = categoriesOf(mask)
                for (upper in upperTotals(mask and UPPER_MASK)) {
                    turnValues[mask * UPPERS + upper] = turn(mask, upper, categories)
                }
            }
        }
    }

    /** Expected remaining score at the start of a turn, as FullGameDP.start_value. */
    fun startValue(mask: Int = ALL_OPEN, upper: Int = 0): Double =
        turnValues[mask * UPPERS + minOf(upper, Rules.UPPER_BONUS_THRESHOLD)]

    /** Value of recording [category] now: points, newly earned bonus and the best future after it. */
    fun recordValue(mask: Int, upper: Int, category: Category, points: Int): Double {
        val capped = minOf(upper, Rules.UPPER_BONUS_THRESHOLD)
        val next = if (category.isUpper) minOf(capped + points, Rules.UPPER_BONUS_THRESHOLD) else capped
        val bonus = if (capped < next && next == Rules.UPPER_BONUS_THRESHOLD) Rules.UPPER_BONUS else 0
        val future = turnValues[(mask xor category.bit) * UPPERS + next]
        check(!future.isNaN()) { "Missing DP value for mask ${mask xor category.bit}, upper $next" }
        return (points + bonus).toDouble() + future
    }

    /** The move FullGameDP.move would make. */
    fun decide(dice: List<Int>, openMask: Int, upperTotal: Int, rerollsLeft: Int): Choice {
        require(openMask in 1 until MASKS) { "No open slot" }
        val upper = minOf(upperTotal, Rules.UPPER_BONUS_THRESHOLD)
        val roll = rollIndex(dice)
        var bestCategory: Category? = null
        var bestRecord = Double.NEGATIVE_INFINITY
        for (category in categoriesOf(openMask)) {
            val value = recordValue(openMask, upper, category, scores[category.ordinal][roll])
            if (bestCategory == null || value > bestRecord) {
                bestCategory = category
                bestRecord = value
            }
        }
        val record = Choice.Record(bestCategory!!, bestRecord)
        if (rerollsLeft == 0) return record
        require(rerollsLeft in 1..Rules.REROLLS_PER_TURN)

        val key = openMask * UPPERS + upper
        val stages = outcomesByCard[key] ?: if (outcomesByCard.size < 8192) {
            outcomesByCard.computeIfAbsent(key) { decisionOutcomes(openMask, upper) }
        } else decisionOutcomes(openMask, upper)
        val outcomes = stages[rerollsLeft - 1]
        var bestHold = -1
        for (hold in rerollHolds[roll]) if (bestHold < 0 || outcomes[hold] > outcomes[bestHold]) bestHold = hold
        if (outcomes[bestHold] > bestRecord + 1e-12) {
            return Choice.Reroll(rerollPositions(dice, histograms[bestHold]), outcomes[bestHold])
        }
        return record
    }

    /**
     * Expected points still to come after [move], or null if the rules refuse it. Comparing it with
     * the value of [decide] gives the regret of another policy's move.
     */
    fun moveValue(dice: List<Int>, openMask: Int, upperTotal: Int, rerollsLeft: Int, move: AgentDecision): Double? {
        val upper = minOf(upperTotal, Rules.UPPER_BONUS_THRESHOLD)
        return when (move) {
            is AgentDecision.Record -> if (openMask and move.category.bit == 0) null
                else recordValue(openMask, upper, move.category, Rules.score(dice, move.category))
            is AgentDecision.Reroll -> {
                val positions = move.positions
                if (rerollsLeft !in 1..Rules.REROLLS_PER_TURN || positions.isEmpty() ||
                    positions.distinct().size != positions.size || positions.any { it !in 1..Rules.DICE_COUNT }
                ) return null
                val held = IntArray(Rules.FACES)
                dice.forEachIndexed { i, face -> if (i + 1 !in positions) held[face - 1]++ }
                val key = openMask * UPPERS + upper
                val stages = outcomesByCard[key] ?: decisionOutcomes(openMask, upper)
                stages[rerollsLeft - 1][DiceTables.histogramIndex(held)]
            }
        }
    }

    sealed interface Choice {
        /** Expected points still to come in this game, including this move. */
        val value: Double

        data class Record(val category: Category, override val value: Double) : Choice
        data class Reroll(val positions: List<Int>, override val value: Double) : Choice
    }

    private fun rollIndex(dice: List<Int>): Int = DiceTables.rollIndex(dice)

    private fun decisionOutcomes(mask: Int, upper: Int): List<DoubleArray> {
        val record = bestRecordValues(mask, upper, categoriesOf(mask))
        val stages = mutableListOf<DoubleArray>()
        var values = record
        repeat(Rules.REROLLS_PER_TURN) {
            val outcomes = holdExpectations(values)
            stages += outcomes
            values = bestDecisionValues(record, outcomes)
        }
        return stages
    }

    private fun turn(mask: Int, upper: Int, categories: List<Category>): Double {
        val record = bestRecordValues(mask, upper, categories)
        var values = record
        repeat(Rules.REROLLS_PER_TURN) { values = bestDecisionValues(record, holdExpectations(values)) }
        return firstRollValue(values)
    }

    private fun bestRecordValues(mask: Int, upper: Int, categories: List<Category>): DoubleArray {
        val best = DoubleArray(weights.size)
        categories.forEachIndexed { i, category ->
            val points = scores[category.ordinal]
            val byPoints = HashMap<Int, Double>()
            for (r in best.indices) {
                val value = byPoints.getOrPut(points[r]) { recordValue(mask, upper, category, points[r]) }
                if (i == 0 || value > best[r]) best[r] = value
            }
        }
        return best
    }

    private fun bestDecisionValues(record: DoubleArray, outcomes: DoubleArray): DoubleArray =
        DoubleArray(record.size) { r ->
            val holds = rerollHolds[r]
            var hold = outcomes[holds[0]]
            for (k in 1 until holds.size) if (outcomes[holds[k]] > hold) hold = outcomes[holds[k]]
            if (hold > record[r]) hold else record[r]
        }

    private fun holdExpectations(values: DoubleArray): DoubleArray {
        val outcomes = DoubleArray(firstRoll + values.size)
        values.copyInto(outcomes, firstRoll)
        for (h in firstRoll - 1 downTo 0) {
            val e = extensions[h]
            outcomes[h] = (outcomes[e[0]] + outcomes[e[1]] + outcomes[e[2]] + outcomes[e[3]] + outcomes[e[4]] +
                outcomes[e[5]]) / Rules.FACES
        }
        return outcomes
    }

    private fun firstRollValue(values: DoubleArray): Double {
        var sum = 0.0
        var compensation = 0.0
        for (r in values.indices) {
            val x = values[r] * weights[r]
            val t = sum + x
            compensation += if (Math.abs(sum) >= Math.abs(x)) (sum - t) + x else (x - t) + sum
            sum = t
        }
        if (compensation != 0.0 && compensation.isFinite()) sum += compensation
        return sum / ALL_ROLLS
    }

    companion object {
        const val ALL_OPEN = DiceTables.ALL_OPEN
        private const val MASKS = DiceTables.MASKS
        private const val UPPERS = DiceTables.UPPERS
        private const val UPPER_MASK = DiceTables.UPPER_MASK
        private const val ALL_ROLLS = DiceTables.ALL_ROLLS

        fun build(): MeanDp = MeanDp()

        private fun categoriesOf(mask: Int): List<Category> = DiceTables.categoriesOf(mask)

        private fun upperTotals(openUpperMask: Int): IntArray = DiceTables.upperTotals(openUpperMask)

        fun rerollPositions(dice: List<Int>, held: IntArray): List<Int> = DiceTables.rerollPositions(dice, held)
    }
}
