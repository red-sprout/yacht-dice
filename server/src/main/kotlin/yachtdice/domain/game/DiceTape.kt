package yachtdice.domain.game

/**
 * Pre-rolled faces indexed by a seat's turn, roll stage and die position, as TapeGame in
 * src/yacht_dice/evaluate_recording.py. Every seat of a game reads the same tape, so each
 * player starts every turn from the same first roll and a reroll at the same stage and
 * position gets the same face. Policies are then compared on equal dice.
 */
class DiceTape(faces: IntArray) {
    private val faces = faces.copyOf()

    init {
        require(this.faces.size == SIZE && this.faces.all { it in 1..Rules.FACES }) { "A tape needs $SIZE faces from 1 to 6." }
    }

    /** [turn] counts from 0, [stage] is 0 for the first roll, [position] counts from 1. */
    fun face(turn: Int, stage: Int, position: Int): Int =
        faces[index(turn, stage, position)]

    companion object {
        const val SIZE = Rules.TURNS * (Rules.REROLLS_PER_TURN + 1) * Rules.DICE_COUNT

        fun index(turn: Int, stage: Int, position: Int): Int =
            (turn * (Rules.REROLLS_PER_TURN + 1) + stage) * Rules.DICE_COUNT + position - 1
    }
}
