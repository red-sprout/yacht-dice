package yachtdice.adapter.out.agent

import yachtdice.domain.game.Category
import yachtdice.domain.game.Rules
import java.util.concurrent.CompletableFuture
import java.util.concurrent.ForkJoinPool
import java.util.stream.IntStream

/**
 * Kotlin port of the analysis oracle in docs/analysis/yacht-dp/oracle.cpp, which produced the
 * published 250-point and 280-point DP results.
 *
 * It holds two tables. `means` is the oracle's expected remaining score. `tails` holds, for each
 * start-of-turn state, the probability that the rest of the game scores at least `need` points,
 * for every `need` from 1 up to the most the state can still score (at most 280). One tail table
 * serves every target, so the 250-point and 280-point policies share it.
 *
 * Loop order, sums, maxima and tie-breaks follow the C++ code so the values match it to the last
 * bit. The published binary was built with clang on Apple silicon, which fuses the multiply-add in
 * the tail sum but not in the mean sum; [solveCard] does the same, and the parity test pins both.
 */
class TargetDp private constructor(parallelism: Int) {
    private val t = DiceTables
    private val stops = t.firstRoll
    private val rolls = t.rollCount
    private val histogramCount = stops + rolls
    private val maxPoints = IntArray(MASKS)
    private val means = DoubleArray(MASKS * UPPERS)
    private val offsets = IntArray(MASKS * UPPERS) { -1 }
    private val widths = IntArray(MASKS * UPPERS)
    private val tails: DoubleArray

    init {
        for (mask in 1 until MASKS) {
            val category = Integer.numberOfTrailingZeros(mask)
            val best = t.scores[category].max()
            maxPoints[mask] = maxPoints[mask xor (1 shl category)] + best
        }
        var size = 0L
        for (mask in 1 until MASKS) {
            for (upper in t.upperTotals(mask and UPPER_MASK)) {
                val card = card(mask, upper)
                offsets[card] = size.toInt()
                widths[card] = targetWidth(mask, upper)
                size += widths[card]
            }
        }
        check(size < Int.MAX_VALUE) { "Tail table too large: $size" }
        tails = DoubleArray(size.toInt())
        val pool = ForkJoinPool(parallelism)
        try {
            pool.submit { solve(tail = false) }.get()
            pool.submit { solve(tail = true) }.get()
        } finally {
            pool.shutdown()
        }
    }

    /** Number of doubles in the tail table. */
    val tailSize: Int get() = tails.size

    /** start_value in the oracle: the mean when [need] < 0, else P(rest of game ≥ need). */
    fun read(mask: Int, upper: Int, need: Int): Double {
        val card = card(mask, upper)
        if (need < 0) return means[card]
        if (need == 0) return 1.0
        val offset = offsets[card]
        return if (offset < 0 || need > widths[card]) 0.0 else tails[offset + need - 1]
    }

    /**
     * action_values in the oracle: one value per category (0 to 11) and per partial hold
     * (12 + hold index). Illegal actions are negative infinity.
     */
    fun actionValues(mask: Int, upper: Int, need: Int, roll: Int, rerolls: Int): DoubleArray {
        val out = DoubleArray(Category.all.size + stops) { Double.NEGATIVE_INFINITY }
        val constant = need == 0 || need > targetWidth(mask, upper)
        if (constant) {
            val value = if (need == 0) 1.0 else 0.0
            for (c in Category.all.indices) if (mask and (1 shl c) != 0) out[c] = value
            if (rerolls != 0) for (h in t.rerollHolds[roll]) out[SLOTS + h] = value
            return out
        }
        for (c in Category.all.indices) if (mask and (1 shl c) != 0) out[c] = oneRecord(mask, upper, need, roll, c)
        if (rerolls == 0) return out

        // The next turn is already solved; only the current turn is expanded.
        val data = Turn(1)
        for (r in 0 until rolls) {
            var best = 0.0
            var open = mask
            while (open != 0) {
                best = max(best, oneRecord(mask, upper, need, r, Integer.numberOfTrailingZeros(open)))
                open = open and (open - 1)
            }
            data.record[r] = best
        }
        data.record.copyInto(data.value)
        expandHolds(1, data)
        if (rerolls == 2) {
            applyHolds(1, data)
            expandHolds(1, data)
        }
        for (h in t.rerollHolds[roll]) out[SLOTS + h] = data.outcomes[h]
        return out
    }

    /**
     * choose_move in the oracle. [need] is the target minus the current total, or -1 for the mean.
     * A met or unreachable target falls back to the mean, as does a state where every action
     * has probability 0.
     */
    fun move(mask: Int, upper: Int, need: Int, roll: Int, rerolls: Int): Int {
        var target = need
        if (target == 0 || target > targetWidth(mask, upper)) target = -1
        var values = actionValues(mask, upper, target, roll, rerolls)
        var best = firstMax(values)
        if (target >= 0 && values[best] == 0.0) {
            values = actionValues(mask, upper, -1, roll, rerolls)
            best = firstMax(values)
        }
        return best
    }

    /** The oracle's move for five dice, decoded into a category or the positions to reroll. */
    fun decide(dice: List<Int>, openMask: Int, upperTotal: Int, total: Int, target: Int?, rerollsLeft: Int): Choice {
        require(openMask in 1 until MASKS) { "No open slot" }
        require(rerollsLeft in 0..Rules.REROLLS_PER_TURN)
        val upper = minOf(upperTotal, Rules.UPPER_BONUS_THRESHOLD)
        val need = if (target == null) -1 else maxOf(0, target - total)
        val action = move(openMask, upper, need, t.rollIndex(dice), rerollsLeft)
        if (action < SLOTS) return Choice.Record(Category.all[action])
        val positions = t.rerollPositions(dice, t.histograms[action - SLOTS])
        check(positions.isNotEmpty()) { "Hold $action rerolls nothing" }
        return Choice.Reroll(positions)
    }

    sealed interface Choice {
        data class Record(val category: Category) : Choice
        data class Reroll(val positions: List<Int>) : Choice
    }

    private class Turn(width: Int) {
        val record = DoubleArray(ROLLS * width)
        val value = DoubleArray(ROLLS * width)
        val outcomes = DoubleArray(HISTOGRAMS * width)
    }

    private fun targetWidth(mask: Int, upper: Int): Int {
        val remainingUpper = maxPoints[mask and UPPER_MASK]
        val canEarnBonus = upper < CUTOFF && upper + remainingUpper >= CUTOFF
        return minOf(MAX_TARGET, maxPoints[mask] + if (canEarnBonus) BONUS else 0)
    }

    private fun oneRecord(mask: Int, upper: Int, need: Int, r: Int, category: Int): Double {
        val p = t.scores[category][r]
        val laterUpper = nextUpper(upper, category, p)
        val gain = immediate(upper, laterUpper, p)
        val after = mask xor (1 shl category)
        if (need < 0) return gain + read(after, laterUpper, -1)
        return read(after, laterUpper, maxOf(0, need - gain))
    }

    private fun solve(tail: Boolean) {
        val buffers = ThreadLocal.withInitial { Turn(if (tail) MAX_TARGET else 1) }
        for (size in 1..Category.all.size) {
            val jobs = mutableListOf<Long>()
            for (mask in 1 until MASKS) {
                if (Integer.bitCount(mask) != size) continue
                for (upper in t.upperTotals(mask and UPPER_MASK)) jobs += mask.toLong() shl 8 or upper.toLong()
            }
            // A state only reads states with one open slot fewer, so a slot count runs in parallel.
            IntStream.range(0, jobs.size).parallel().forEach { i ->
                val job = jobs[i]
                solveCard((job shr 8).toInt(), (job and 0xff).toInt(), tail, buffers.get())
            }
        }
    }

    private fun solveCard(mask: Int, upper: Int, tail: Boolean, data: Turn) {
        val width = if (tail) widths[card(mask, upper)] else 1
        fillRecord(mask, upper, width, tail, data)
        data.record.copyInto(data.value, 0, 0, rolls * width)
        repeat(Rules.REROLLS_PER_TURN) {
            expandHolds(width, data)
            applyHolds(width, data)
        }
        if (tail) {
            val dest = offsets[card(mask, upper)]
            for (r in 0 until rolls) {
                val weight = t.weights[r].toDouble()
                val base = r * width
                for (i in 0 until width) tails[dest + i] = Math.fma(weight, data.value[base + i], tails[dest + i])
            }
            for (i in 0 until width) tails[dest + i] /= ALL_ROLLS
        } else {
            var value = 0.0
            for (r in 0 until rolls) value += t.weights[r] * data.value[r]
            means[card(mask, upper)] = value / ALL_ROLLS
        }
    }

    private fun fillRecord(mask: Int, upper: Int, width: Int, tail: Boolean, data: Turn) {
        val record = data.record
        record.fill(0.0, 0, rolls * width)
        var open = mask
        while (open != 0) {
            val c = Integer.numberOfTrailingZeros(open)
            open = open and (open - 1)
            val nextMask = mask xor (1 shl c)
            for (r in 0 until rolls) {
                val pointsNow = t.scores[c][r]
                val laterUpper = nextUpper(upper, c, pointsNow)
                val gain = immediate(upper, laterUpper, pointsNow)
                val dest = r * width
                val next = card(nextMask, laterUpper)
                if (!tail) {
                    record[dest] = max(record[dest], gain + means[next])
                    continue
                }
                record.fill(1.0, dest, dest + minOf(width, gain))
                if (gain < width) {
                    val childOffset = offsets[next]
                    val childWidth = if (childOffset < 0) 0 else widths[next]
                    for (i in 0 until width - gain) {
                        val child = if (i < childWidth) tails[childOffset + i] else 0.0
                        record[dest + i + gain] = max(record[dest + i + gain], child)
                    }
                }
            }
        }
    }

    private fun expandHolds(width: Int, data: Turn) {
        val outcomes = data.outcomes
        data.value.copyInto(outcomes, stops * width, 0, rolls * width)
        for (h in stops - 1 downTo 0) {
            val e = t.extensions[h]
            val s0 = e[0] * width
            val s1 = e[1] * width
            val s2 = e[2] * width
            val s3 = e[3] * width
            val s4 = e[4] * width
            val s5 = e[5] * width
            val dest = h * width
            for (i in 0 until width) {
                outcomes[dest + i] = (outcomes[s0 + i] + outcomes[s1 + i] + outcomes[s2 + i] +
                    outcomes[s3 + i] + outcomes[s4 + i] + outcomes[s5 + i]) / Rules.FACES
            }
        }
    }

    private fun applyHolds(width: Int, data: Turn) {
        val value = data.value
        val outcomes = data.outcomes
        data.record.copyInto(value, 0, 0, rolls * width)
        for (r in 0 until rolls) {
            val dest = r * width
            for (h in t.rerollHolds[r]) {
                val src = h * width
                for (i in 0 until width) value[dest + i] = max(value[dest + i], outcomes[src + i])
            }
        }
    }

    companion object {
        private const val MASKS = DiceTables.MASKS
        private const val UPPERS = DiceTables.UPPERS
        private const val UPPER_MASK = DiceTables.UPPER_MASK
        private const val ALL_ROLLS = DiceTables.ALL_ROLLS
        private const val SLOTS = 12
        private const val ROLLS = 252
        private const val HISTOGRAMS = 462
        private const val CUTOFF = Rules.UPPER_BONUS_THRESHOLD
        private const val BONUS = Rules.UPPER_BONUS
        const val MAX_TARGET = 280

        fun build(parallelism: Int = Runtime.getRuntime().availableProcessors()): TargetDp = TargetDp(parallelism)

        private val shared: CompletableFuture<TargetDp> by lazy {
            CompletableFuture.supplyAsync({ build() }, { task -> Thread(task, "target-dp-build").apply { isDaemon = true }.start() })
        }

        /** One build per JVM, started on first use on its own thread. The tables never change. */
        fun shared(): CompletableFuture<TargetDp> = shared

        private fun card(mask: Int, upper: Int) = mask * UPPERS + upper

        private fun nextUpper(upper: Int, category: Int, score: Int) =
            if (category < Category.UPPER_COUNT) minOf(CUTOFF, upper + score) else upper

        private fun immediate(upper: Int, next: Int, score: Int) =
            score + if (upper < CUTOFF && next == CUTOFF) BONUS else 0

        /** std::max(a, b): keeps [a] unless it is smaller. */
        private fun max(a: Double, b: Double) = if (a < b) b else a

        /** std::max_element: the first largest value. */
        private fun firstMax(values: DoubleArray): Int {
            var best = 0
            for (i in 1 until values.size) if (values[best] < values[i]) best = i
            return best
        }
    }
}
