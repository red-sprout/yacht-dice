package yachtdice.adapter.`in`.web

import yachtdice.application.port.out.AgentDescriptor
import yachtdice.domain.game.Category
import yachtdice.domain.game.Controller
import yachtdice.domain.game.EventKind
import yachtdice.domain.game.GameSnapshot
import yachtdice.domain.game.Outcome
import yachtdice.domain.game.Rules
import java.time.Instant

data class StartGameRequest(val seats: List<SeatRequestBody>, val seed: Long? = null)
data class SeatRequestBody(val name: String, val agentId: String? = null)
data class RerollRequest(val version: Long, val positions: List<Int>)
data class RecordRequest(val version: Long, val category: Category)
data class AgentStepRequest(val version: Long)

data class SeatView(
    val index: Int,
    val name: String,
    val kind: String,
    val agentId: String?,
    val agentName: String?,
    val policyVersion: String?,
    val scores: List<Int?>,
    val upperTotal: Int,
    val bonus: Int,
    val total: Int,
    val filled: Int,
)

/** The bonus is what recording this slot would newly earn; totalAfter already includes it. */
data class OptionView(val category: Category, val points: Int, val bonus: Int, val totalAfter: Int)

data class TurnView(
    val seatIndex: Int,
    val number: Int,
    val dice: List<Int>,
    val rerollsLeft: Int,
    val options: List<OptionView>,
)

data class EventView(
    val seatIndex: Int,
    val turn: Int,
    val kind: EventKind,
    val dice: List<Int>,
    val positions: List<Int>,
    val category: Category?,
    val points: Int?,
    val bonus: Int?,
    val decisionMs: Double?,
)

data class StandingView(val seatIndex: Int, val total: Int, val rank: Int, val outcome: Outcome?)

data class GameView(
    val id: String,
    val version: Long,
    val seed: Long,
    val rulesVersion: String,
    val upperTarget: Int,
    val upperBonus: Int,
    val finished: Boolean,
    val createdAt: Instant,
    val finishedAt: Instant?,
    val seats: List<SeatView>,
    val turn: TurnView?,
    val history: List<EventView>,
    val standings: List<StandingView>,
)

data class ErrorView(val code: String, val message: String, val game: GameView? = null)

fun GameSnapshot.toView(agents: List<AgentDescriptor>): GameView = GameView(
    id = id,
    version = version,
    seed = seed,
    rulesVersion = Rules.VERSION,
    upperTarget = Rules.UPPER_BONUS_THRESHOLD,
    upperBonus = Rules.UPPER_BONUS,
    finished = finished,
    createdAt = createdAt,
    finishedAt = finishedAt,
    seats = seats.map { seat ->
        val card = scorecards[seat.index]
        val agent = seat.controller as? Controller.Agent
        SeatView(
            index = seat.index,
            name = seat.name,
            kind = if (agent == null) "human" else "agent",
            agentId = agent?.agentId,
            agentName = agent?.let { a -> agents.firstOrNull { it.id == a.agentId }?.name },
            policyVersion = agent?.policyVersion,
            scores = card.scores,
            upperTotal = card.upperTotal,
            bonus = card.bonus,
            total = card.total,
            filled = card.filledCount,
        )
    },
    turn = currentSeatIndex?.let { seat ->
        val total = scorecards[seat].total
        TurnView(seat, currentTurn!!, dice, rerollsLeft,
            options.map { OptionView(it.category, it.points, it.additionalBonus, total + it.gain) })
    },
    history = history.map {
        EventView(it.seatIndex, it.turn, it.kind, it.dice, it.positions, it.category, it.points, it.bonus,
            it.decisionNanos?.let { nanos -> nanos / 1_000_000.0 })
    },
    standings = standings.map { StandingView(it.seatIndex, it.total, it.rank, it.outcome) },
)
