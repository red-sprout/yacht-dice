package yachtdice.adapter.out.dice

import java.math.BigInteger

/**
 * The Mersenne Twister of CPython's random.Random, limited to integer seeds and randint.
 * With it a game seed gives the same dice tape as dice_tape() in
 * src/yacht_dice/evaluate_recording.py, so server games can be checked against the
 * published evaluation scores.
 */
class PythonRandom(seed: Long) {
    private val mt = LongArray(N)
    private var mti = N + 1

    init {
        val magnitude = BigInteger.valueOf(seed).abs()
        val words = maxOf(1, (magnitude.bitLength() + 31) / 32)
        val key = LongArray(words) { magnitude.shiftRight(32 * it).toLong() and MASK }
        initByArray(key)
    }

    /** random.randint(low, high) for a range of at most 2^32 values. */
    fun randint(low: Int, high: Int): Int {
        val n = (high - low + 1).toLong()
        val bits = 64 - java.lang.Long.numberOfLeadingZeros(n)
        var r = getrandbits(bits)
        while (r >= n) r = getrandbits(bits)
        return low + r.toInt()
    }

    private fun getrandbits(bits: Int): Long = nextUInt32() ushr (32 - bits)

    private fun initGenrand(seed: Long) {
        mt[0] = seed and MASK
        for (i in 1 until N) {
            mt[i] = (1812433253L * (mt[i - 1] xor (mt[i - 1] ushr 30)) + i) and MASK
        }
        mti = N
    }

    private fun initByArray(key: LongArray) {
        initGenrand(19650218L)
        var i = 1
        var j = 0
        var k = maxOf(N, key.size)
        while (k > 0) {
            mt[i] = ((mt[i] xor ((mt[i - 1] xor (mt[i - 1] ushr 30)) * 1664525L)) + key[j] + j) and MASK
            i++
            j++
            if (i >= N) { mt[0] = mt[N - 1]; i = 1 }
            if (j >= key.size) j = 0
            k--
        }
        k = N - 1
        while (k > 0) {
            mt[i] = ((mt[i] xor ((mt[i - 1] xor (mt[i - 1] ushr 30)) * 1566083941L)) - i) and MASK
            i++
            if (i >= N) { mt[0] = mt[N - 1]; i = 1 }
            k--
        }
        mt[0] = 0x80000000L
    }

    private fun nextUInt32(): Long {
        if (mti >= N) {
            for (kk in 0 until N) {
                val y = (mt[kk] and UPPER) or (mt[(kk + 1) % N] and LOWER)
                mt[kk] = mt[(kk + M) % N] xor (y ushr 1) xor (if (y and 1L != 0L) MATRIX_A else 0L)
            }
            mti = 0
        }
        var y = mt[mti++]
        y = y xor (y ushr 11)
        y = y xor ((y shl 7) and 0x9d2c5680L)
        y = y xor ((y shl 15) and 0xefc60000L)
        y = y xor (y ushr 18)
        return y and MASK
    }

    private companion object {
        const val N = 624
        const val M = 397
        const val MATRIX_A = 0x9908b0dfL
        const val UPPER = 0x80000000L
        const val LOWER = 0x7fffffffL
        const val MASK = 0xffffffffL
    }
}
