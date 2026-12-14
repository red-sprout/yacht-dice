package yachtdice.domain.game

/** The twelve scorecard slots, in the order of src/yacht_dice/rules.py. */
enum class Category {
    ONES, TWOS, THREES, FOURS, FIVES, SIXES,
    CHOICE, FOUR_OF_A_KIND, FULL_HOUSE, SMALL_STRAIGHT, LARGE_STRAIGHT, YACHT;

    val isUpper: Boolean get() = ordinal < UPPER_COUNT

    val bit: Int get() = 1 shl ordinal

    companion object {
        const val UPPER_COUNT = 6
        val all: List<Category> = entries
    }
}
