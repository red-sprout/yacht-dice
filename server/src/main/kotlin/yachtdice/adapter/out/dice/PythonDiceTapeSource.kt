package yachtdice.adapter.out.dice

import yachtdice.application.port.out.DiceTapeSource
import yachtdice.domain.game.DiceTape

/** Same faces as dice_tape(seed) in src/yacht_dice/evaluate_recording.py. */
class PythonDiceTapeSource : DiceTapeSource {
    override fun tape(seed: Long): DiceTape {
        val random = PythonRandom(seed)
        return DiceTape(IntArray(DiceTape.SIZE) { random.randint(1, 6) })
    }
}
