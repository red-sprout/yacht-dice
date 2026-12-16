package yachtdice.adapter.out.agent

import yachtdice.domain.game.Category
import yachtdice.domain.game.Rules

/**
 * Dice histograms and the tables both DP ports read, in the order the Python code builds them.
 *
 * Histograms are face counts for 0 to 5 dice in itertools.combinations_with_replacement order.
 * The first [firstRoll] (210) are partial holds, the last 252 are full rolls. Both the Python
 * FullGameDP and the C++ analysis oracle use this order, so hold and roll indices match theirs.
 */
object DiceTables {
    const val MASKS = 1 shl 12
    const val ALL_OPEN = MASKS - 1
    const val UPPERS = Rules.UPPER_BONUS_THRESHOLD + 1
    const val UPPER_MASK = (1 shl Category.UPPER_COUNT) - 1
    const val ALL_ROLLS = 7776.0 // 6^5
    private const val KEY_SPACE = 46656 // 6^6
    private val FACTORIAL = intArrayOf(1, 1, 2, 6, 24, 120)

    val histograms: List<IntArray>
    private val index = IntArray(KEY_SPACE) { -1 }

    /** Index of the first full roll; also the number of partial holds. */
    val firstRoll: Int

    /** Number of ordered rolls that give each full roll, out of 7,776. */
    val weights: IntArray

    /** For each partial hold, the histogram after adding one die of each face. */
    val extensions: Array<IntArray>

    /** For each full roll, the partial holds it can keep, in itertools.product order. */
    val rerollHolds: Array<IntArray>

    /** Points of each category for each full roll: [category][roll]. */
    val scores: Array<IntArray>

    val rollCount: Int get() = weights.size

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
        // The last product entry keeps every die, which is not a reroll.
        rerollHolds = Array(rolls.size) { r -> legalHolds(rolls[r]).let { it.copyOf(it.size - 1) } }
        scores = Array(Category.all.size) { c -> IntArray(rolls.size) { r -> Rules.categoryScores(rolls[r])[c] } }
    }

    /** Roll index, 0 to 251, of five dice. */
    fun rollIndex(dice: List<Int>): Int = index[key(Rules.counts(dice))] - firstRoll

    /** Histogram index of 0 to 5 held dice, as counts for faces 1 to 6. */
    fun histogramIndex(counts: IntArray): Int = index[key(counts)]

    fun categoriesOf(mask: Int): List<Category> = Category.all.filter { mask and it.bit != 0 }

    /** Upper totals reachable with the filled upper slots, capped at 63, as _upper_totals. */
    fun upperTotals(openUpperMask: Int): IntArray {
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

    private fun key(counts: IntArray): Int = counts.foldRight(0) { count, acc -> acc * 6 + count }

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
}
