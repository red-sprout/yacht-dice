package yachtdice.domain.game

/** Turn and bonus constants from docs/v1-rules.md. */
object Rules {
    const val VERSION = "yacht-v1"
    const val DICE_COUNT = 5
    const val FACES = 6
    const val REROLLS_PER_TURN = 2
    const val UPPER_BONUS_THRESHOLD = 63
    const val UPPER_BONUS = 35
    const val TURNS = 12
    const val MAX_SEATS = 4

    fun upperBonus(upperTotal: Int): Int = if (upperTotal >= UPPER_BONUS_THRESHOLD) UPPER_BONUS else 0

    /** Face counts for faces 1 to 6. */
    fun counts(dice: List<Int>): IntArray {
        val counts = IntArray(FACES)
        for (face in dice) counts[face - 1]++
        return counts
    }

    /** All twelve category scores for a histogram of five dice, as category_scores in rules.py. */
    fun categoryScores(counts: IntArray): IntArray {
        val faceScores = IntArray(FACES) { (it + 1) * counts[it] }
        val total = faceScores.sum()
        val fourKind = (0 until FACES).firstOrNull { counts[it] >= 4 }?.let { 4 * (it + 1) } ?: 0
        val fullHouse = if ((2 in counts && 3 in counts) || 5 in counts) total else 0
        val small = if ((0..2).any { start -> (start until start + 4).all { counts[it] > 0 } }) 15 else 0
        val large = if ((0..4).all { counts[it] > 0 } || (1..5).all { counts[it] > 0 }) 30 else 0
        val yacht = if (5 in counts) 50 else 0
        return intArrayOf(*faceScores, total, fourKind, fullHouse, small, large, yacht)
    }

    fun score(dice: List<Int>, category: Category): Int {
        require(dice.size == DICE_COUNT && dice.all { it in 1..FACES }) {
            "A roll must contain five dice with faces from 1 to 6."
        }
        return categoryScores(counts(dice))[category.ordinal]
    }
}
