package yachtdice.adapter.out.agent

import yachtdice.domain.game.Category
import yachtdice.domain.game.Rules
import java.util.stream.IntStream

/**
 * Kotlin port of FullGameDP in src/yacht_dice/recording_dp.py, the "평균 DP" policy.
 *
 * Tables, loop order, sums and tie-breaks follow the Python code step by step so that the
 * same state gives the same values to the last bit and the same choice. Python 3.12 adds
 * floats in sum() with Neumaier compensation, and [firstRollValue] does the same.
 */
class MeanDp private constructor() {
    private val histograms: List<IntArray>
    private val index = IntArray(KEY_SPACE) { -1 }
    private val firstRoll: Int
    private val weights: IntArray
    private val extensions: Array<IntArray>
    private val rerollHolds: Array<IntArray>
    private val scores: Array<IntArray> // [category][roll]
    private val turnValues = DoubleArray(MASKS * UPPERS) { Double.NaN }

    init {
        val all = mutableListOf<IntArray>()
        for (size in 0..Rules.DICE_COUNT) all += combinations(size)
        histograms = all
        histograms.forEachIndexed { i, counts -> index[key(counts)] = i }
        firstRoll = histograms.size - combinations(Rules.DICE_COUNT).size
        val rolls = histograms.subList(firstRoll, histograms.size)
        weights = IntArray(rolls.size) { r ->
            FACTORIAL[Rules.DICE_COUNT] / rolls[r].fold(1) { product, count -> product * FACTORIAL[count] }
        }
        extensions = Array(firstRoll) { h ->
            IntArray(Rules.FACES) { face -> index[key(histograms[h].copyOf().also { it[face]++ })] }
        }
        rerollHolds = Array(rolls.size) { r -> legalHolds(rolls[r]).let { it.copyOf(it.size - 1) } }
        scores = Array(Category.all.size) { c -> IntArray(rolls.size) { r -> Rules.categoryScores(rolls[r])[c] } }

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

        val outcomes = decisionOutcomes(openMask, upper)[rerollsLeft - 1]
        var bestHold = -1
        for (hold in rerollHolds[roll]) if (bestHold < 0 || outcomes[hold] > outcomes[bestHold]) bestHold = hold
        if (outcomes[bestHold] > bestRecord + 1e-12) {
            return Choice.Reroll(rerollPositions(dice, histograms[bestHold]), outcomes[bestHold])
        }
        return record
    }

    sealed interface Choice {
        /** Expected points still to come in this game, including this move. */
        val value: Double

        data class Record(val category: Category, override val value: Double) : Choice
        data class Reroll(val positions: List<Int>, override val value: Double) : Choice
    }

    private fun rollIndex(dice: List<Int>): Int = index[key(Rules.counts(dice))] - firstRoll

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

    private fun legalHolds(counts: IntArray): IntArray {
        // itertools.product order: the last face changes fastest.
        val holds = mutableListOf<Int>()
        val hold = IntArray(Rules.FACES)
        fun visit(face: Int) {
            if (face == Rules.FACES) {
                holds += index[key(hold)]
                return
            }
            for (count in 0..counts[face]) {
                hold[face] = count
                visit(face + 1)
            }
        }
        visit(0)
        return holds.toIntArray()
    }

    companion object {
        const val ALL_OPEN = (1 shl 12) - 1
        private const val MASKS = 1 shl 12
        private const val UPPERS = Rules.UPPER_BONUS_THRESHOLD + 1
        private const val UPPER_MASK = (1 shl Category.UPPER_COUNT) - 1
        private const val KEY_SPACE = 46656 // 6^6
        private const val ALL_ROLLS = 7776.0 // 6^5
        private val FACTORIAL = intArrayOf(1, 1, 2, 6, 24, 120)

        fun build(): MeanDp = MeanDp()

        private fun key(counts: IntArray): Int = counts.foldRight(0) { count, acc -> acc * 6 + count }

        private fun categoriesOf(mask: Int): List<Category> = Category.all.filter { mask and it.bit != 0 }

        /** itertools.combinations_with_replacement(range(6), size) as face counts. */
        private fun combinations(size: Int): List<IntArray> {
            val result = mutableListOf<IntArray>()
            val faces = IntArray(size)
            fun visit(position: Int, start: Int) {
                if (position == size) {
                    result += IntArray(Rules.FACES).also { counts -> faces.forEach { counts[it]++ } }
                    return
                }
                for (face in start until Rules.FACES) {
                    faces[position] = face
                    visit(position + 1, face)
                }
            }
            visit(0, 0)
            return result
        }

        /** Upper totals reachable with the filled upper slots, capped at 63, as _upper_totals. */
        private fun upperTotals(openUpperMask: Int): IntArray {
            var totals = sortedSetOf(0)
            for (category in Category.all) {
                if (category.isUpper && openUpperMask and category.bit == 0) {
                    totals = totals.flatMapTo(sortedSetOf()) { total ->
                        (0..Rules.DICE_COUNT).map { total + it * (category.ordinal + 1) }
                    }
                }
            }
            return totals.map { minOf(it, Rules.UPPER_BONUS_THRESHOLD) }.toSortedSet().toIntArray()
        }

        /** reroll_positions in agents.py: keep the first positions of each held face. */
        fun rerollPositions(dice: List<Int>, held: IntArray): List<Int> {
            val keep = held.copyOf()
            return dice.mapIndexedNotNull { i, face ->
                if (keep[face - 1] > 0) {
                    keep[face - 1]--
                    null
                } else {
                    i + 1
                }
            }
        }
    }
}
