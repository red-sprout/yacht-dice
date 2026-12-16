package yachtdice.adapter.out.agent

import yachtdice.application.port.out.AgentDecision
import yachtdice.application.port.out.AgentDescriptor
import yachtdice.application.port.out.AgentPolicyPort
import yachtdice.application.port.out.DecisionState
import yachtdice.application.port.out.PolicyDecision
import yachtdice.application.port.out.PublicMatch
import yachtdice.domain.game.Controller
import yachtdice.domain.game.DiceTape
import yachtdice.domain.game.EventKind
import yachtdice.domain.game.Rules
import yachtdice.domain.game.Scorecard
import java.time.Duration
import java.util.SplittableRandom
import java.util.concurrent.ConcurrentHashMap

/** Uses DP to propose moves, then compares head-to-head outcomes under shared future dice. */
class VersusAgentPolicy(
    private val mean: AgentPolicyPort,
    private val opponentPolicies: AgentPolicyPort,
    private val target: () -> TargetDp?,
    private val budget: Duration,
    private val samples: Int = 16,
    private val humansPlayMean: Boolean = true,
    private val nanoTime: () -> Long = System::nanoTime,
) : AgentPolicyPort {
    private val opponentMoves = ConcurrentHashMap<OpponentKey, AgentDecision>()
    override fun agents(): List<AgentDescriptor> = if (target() == null) emptyList() else listOf(descriptor)

    override fun decide(agentId: String, state: DecisionState): AgentDecision = decideWithDetails(agentId, state).move

    override fun decideWithDetails(agentId: String, state: DecisionState): PolicyDecision = choose(agentId, state, rollout = true)

    /** The cheaper midpoint policy is also an evaluation control. */
    internal fun choose(agentId: String, state: DecisionState, rollout: Boolean): PolicyDecision {
        require(agentId == ID)
        val started = nanoTime()
        val baseline = mean.decide(MeanDpAgentPolicy.AGENT_ID, state)
        fun expired() = Thread.currentThread().isInterrupted || nanoTime() - started >= budget.toNanos()

        val match = state.match ?: return PolicyDecision(baseline, meanFallback = true)
        val dp = target() ?: return PolicyDecision(baseline, meanFallback = true)
        val revealed = revealedDice(match)
        val turn = state.scorecard.filledCount
        val opponents = match.seats.filter { it.index != match.seatIndex }
        if (opponents.isEmpty() || expired()) return PolicyDecision(baseline, meanFallback = true)

        // If everyone else finished, the threshold is known. The table is exact when the
        // remaining stages of this turn contain no already published dice.
        if (opponents.all { match.scorecards[it.index].isComplete } &&
            (Rules.REROLLS_PER_TURN - state.rerollsLeft + 1..Rules.REROLLS_PER_TURN).all { stage ->
                (1..Rules.DICE_COUNT).all { revealed[DiceTape.index(turn, stage, it)] == 0 }
            }
        ) {
            val highest = opponents.maxOf { match.scorecards[it.index].total }
            val roll = DiceTables.rollIndex(state.dice)
            for (threshold in listOf(highest + 1, highest)) {
                val need = threshold - state.scorecard.total
                if (need <= 0) return PolicyDecision(baseline)
                val upper = minOf(state.scorecard.upperTotal, Rules.UPPER_BONUS_THRESHOLD)
                val values = dp.actionValues(state.scorecard.openMask, upper, need, roll, state.rerollsLeft)
                if (values.max() > 0.0) return PolicyDecision(targetMove(dp, state, threshold))
            }
            return PolicyDecision(baseline)
        }

        val random = SplittableRandom(publicSeed(match, revealed))
        val scenarios = ArrayList<Scenario>(samples)
        for (sample in 0 until samples) {
            if (expired()) return PolicyDecision(baseline, meanFallback = true)
            val tape = DiceTape(IntArray(revealed.size) { i -> revealed[i].takeIf { it > 0 } ?: random.nextInt(1, 7) })
            var highest = 0
            for (seat in opponents) {
                if (expired()) return PolicyDecision(baseline, meanFallback = true)
                val agentIdForSeat = (seat.controller as? Controller.Agent)?.agentId
                    ?: if (humansPlayMean) MeanDpAgentPolicy.AGENT_ID else RuleBasedAgentPolicy.AGENT_ID
                // Another adaptive opponent is approximated by mean DP to avoid nested rollouts, and so is
                // one that cannot be replayed here, such as the local LLM.
                val policyId = if (agentIdForSeat == ID || opponentPolicies.find(agentIdForSeat) == null) {
                    MeanDpAgentPolicy.AGENT_ID
                } else agentIdForSeat
                val total = finish(match.scorecards[seat.index], tape, policyId, null, ::expired)
                    ?: return PolicyDecision(baseline, meanFallback = true)
                highest = maxOf(highest, total)
            }
            scenarios += Scenario(tape, highest)
        }
        val opponentScores = scenarios.map { it.highest }.sorted()
        fun targetAt(pct: Int) = opponentScores[(samples - 1) * pct / 100] + 1

        if (!rollout) return PolicyDecision(targetMove(dp, state, targetAt(50)))
        val candidates = (listOf(baseline) + listOf(25, 50, 75).map { targetMove(dp, state, targetAt(it)) }).distinct()
        if (candidates.size == 1) return PolicyDecision(baseline)

        val results = candidates.map { move ->
            var wins = 0
            var draws = 0
            var points = 0
            for ((tape, highest) in scenarios) {
                val total = finish(state.scorecard, tape, MeanDpAgentPolicy.AGENT_ID, FirstMove(state, move), ::expired)
                    ?: return PolicyDecision(baseline, meanFallback = true)
                if (total > highest) wins++
                if (total == highest) draws++
                points += total
            }
            Result(move, wins, draws, points)
        }

        val best = results.maxWith(compareBy<Result> { it.wins }.thenBy { it.draws }.thenBy { it.points })
        val base = results.first()
        // One additional sampled win is too little evidence to switch away from the baseline.
        return if (best.move != baseline && best.wins == base.wins + 1) PolicyDecision(baseline, meanFallback = true)
        else PolicyDecision(best.move)
    }

    private fun targetMove(dp: TargetDp, state: DecisionState, threshold: Int): AgentDecision {
        val card = state.scorecard
        return when (val move = dp.decide(state.dice, card.openMask, card.upperTotal, card.total, threshold, state.rerollsLeft)) {
            is TargetDp.Choice.Record -> AgentDecision.Record(move.category)
            is TargetDp.Choice.Reroll -> AgentDecision.Reroll(move.positions)
        }
    }

    // Order does not change a simulated score once opponent policies and their public starting
    // cards are fixed. Playing each continuation separately lets all candidates reuse their totals.
    private fun finish(
        initial: Scorecard,
        tape: DiceTape,
        id: String,
        first: FirstMove?,
        expired: () -> Boolean,
    ): Int? {
        var card = initial
        var pending = first
        val policy = if (id == MeanDpAgentPolicy.AGENT_ID) mean else opponentPolicies
        while (!card.isComplete) {
            val turn = card.filledCount
            var dice = pending?.state?.dice ?: (1..Rules.DICE_COUNT).map { tape.face(turn, 0, it) }
            var left = pending?.state?.rerollsLeft ?: Rules.REROLLS_PER_TURN
            while (true) {
                if (expired()) return null
                val state = DecisionState(dice, left, card)
                val move = pending?.move ?: if (policy === mean) policy.decide(id, state) else opponentMove(id, state)
                pending = null
                when (move) {
                    is AgentDecision.Record -> {
                        card = card.record(move.category, Rules.score(dice, move.category))
                        break
                    }
                    is AgentDecision.Reroll -> {
                        val stage = Rules.REROLLS_PER_TURN - left + 1
                        dice = dice.mapIndexed { index, face ->
                            if (index + 1 in move.positions) tape.face(turn, stage, index + 1) else face
                        }
                        left--
                    }
                }
            }
        }
        return card.total
    }

    private fun opponentMove(id: String, state: DecisionState): AgentDecision {
        val card = state.scorecard
        val key = OpponentKey(id, state.dice, state.rerollsLeft, card.openMask,
            minOf(card.upperTotal, Rules.UPPER_BONUS_THRESHOLD),
            if (id == "250-dp" || id == "280-dp") card.total else 0)
        return opponentMoves[key] ?: if (opponentMoves.size < 48_000) {
            opponentMoves.computeIfAbsent(key) { opponentPolicies.decide(id, state) }
        } else opponentPolicies.decide(id, state)
    }

    private data class OpponentKey(
        val id: String, val dice: List<Int>, val rerolls: Int, val mask: Int, val upper: Int, val total: Int,
    )

    private data class Scenario(val tape: DiceTape, val highest: Int)
    private data class FirstMove(val state: DecisionState, val move: AgentDecision)
    private data class Result(val move: AgentDecision, val wins: Int, val draws: Int, val points: Int)

    companion object {
        const val ID = "versus-dp"
        const val VERSION = "versus-dp-kotlin-1"

        private val descriptor = AgentDescriptor(
            ID, "대전형", "상대 점수표를 보고 이길 확률이 높은 수를 고릅니다.", VERSION, null,
            minSeats = 2, defaultSeatCounts = setOf(2, 3, 4),
        )

        internal fun revealedDice(match: PublicMatch): IntArray {
            val faces = IntArray(DiceTape.SIZE)
            val stages = IntArray(match.seats.size)
            for (event in match.history) {
                val stage = when (event.kind) {
                    EventKind.ROLL -> {
                        stages[event.seatIndex] = 0
                        0
                    }
                    EventKind.REROLL -> ++stages[event.seatIndex]
                    EventKind.RECORD -> continue
                }
                val positions = if (stage == 0) 1..Rules.DICE_COUNT else event.positions
                for (pos in positions) faces[DiceTape.index(event.turn - 1, stage, pos)] = event.dice[pos - 1]
            }
            return faces
        }

        internal fun publicSeed(match: PublicMatch, revealed: IntArray): Long =
            match.scorecards.fold(31L * revealed.contentHashCode() + match.seatIndex) { hash, card ->
                hash * 31 + card.scores.hashCode()
            }
    }
}
