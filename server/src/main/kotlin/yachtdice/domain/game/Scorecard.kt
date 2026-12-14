package yachtdice.domain.game

/** Points a slot would record and the upper bonus that recording would newly earn. */
data class ScoreOption(val category: Category, val points: Int, val additionalBonus: Int) {
    val gain: Int get() = points + additionalBonus
}

/** Scores indexed by category, with null for each open slot. */
data class Scorecard(val scores: List<Int?> = List(Category.all.size) { null }) {
    init {
        require(scores.size == Category.all.size)
    }

    val upperTotal: Int get() = Category.all.filter { it.isUpper }.sumOf { scores[it.ordinal] ?: 0 }
    val bonus: Int get() = Rules.upperBonus(upperTotal)
    val total: Int get() = scores.sumOf { it ?: 0 } + bonus
    val filledCount: Int get() = scores.count { it != null }
    val isComplete: Boolean get() = filledCount == Category.all.size
    val openCategories: List<Category> get() = Category.all.filter { scores[it.ordinal] == null }

    /** Bit mask of open categories, bit i for Category ordinal i. */
    val openMask: Int get() = openCategories.sumOf { it.bit }

    fun isOpen(category: Category): Boolean = scores[category.ordinal] == null

    fun option(category: Category, dice: List<Int>): ScoreOption {
        val points = Rules.score(dice, category)
        val upperAfter = upperTotal + if (category.isUpper) points else 0
        return ScoreOption(category, points, Rules.upperBonus(upperAfter) - bonus)
    }

    fun record(category: Category, points: Int): Scorecard {
        check(isOpen(category)) { "slot already filled" }
        return Scorecard(scores.toMutableList().also { it[category.ordinal] = points })
    }
}
