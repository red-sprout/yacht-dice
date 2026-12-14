package yachtdice.domain.game

import java.time.Instant

enum class EventKind { ROLL, REROLL, RECORD }

/** One change to the dice or the scorecard, kept in the order it happened. */
data class TurnEvent(
    val at: Instant,
    val seatIndex: Int,
    val turn: Int,
    val kind: EventKind,
    val dice: List<Int>,
    val positions: List<Int> = emptyList(),
    val category: Category? = null,
    val points: Int? = null,
    val bonus: Int? = null,
    val decisionNanos: Long? = null,
)

enum class Outcome { WIN, DRAW, LOSS }

data class Standing(val seatIndex: Int, val total: Int, val rank: Int, val outcome: Outcome?)

/**
 * The game aggregate. It owns whose turn it is, the dice, the reroll count, every scorecard
 * and the event history. Each accepted command raises [version] by one, and a command that
 * names an older version is refused, so a repeated request cannot record twice.
 */
class Game private constructor(
    val id: String,
    val seed: Long,
    val seats: List<Seat>,
    private val tape: DiceTape,
    val createdAt: Instant,
) {
    private val cards = MutableList(seats.size) { Scorecard() }
    private val log = mutableListOf<TurnEvent>()

    var version: Long = 0
        private set
    var currentSeatIndex: Int = 0
        private set
    var dice: List<Int> = emptyList()
        private set
    var rerollsLeft: Int = 0
        private set
    var finishedAt: Instant? = null
        private set

    val scorecards: List<Scorecard> get() = cards.toList()
    val history: List<TurnEvent> get() = log.toList()
    val isFinished: Boolean get() = cards.all { it.isComplete }
    val currentSeat: Seat? get() = if (isFinished) null else seats[currentSeatIndex]

    /** The current seat's turn number from 1 to 12. */
    val currentTurn: Int get() = cards[currentSeatIndex].filledCount + 1

    fun scorecard(seatIndex: Int): Scorecard = cards[seatIndex]

    /** Preview of every open slot for the seat in turn: points and the newly earned bonus. */
    fun scoreOptions(): List<ScoreOption> {
        if (isFinished) return emptyList()
        val card = cards[currentSeatIndex]
        return card.openCategories.map { card.option(it, dice) }
    }

    fun reroll(actor: Actor, positions: List<Int>, expectedVersion: Long, now: Instant) {
        guard(actor, expectedVersion)
        if (rerollsLeft == 0) throw GameRuleException(RuleError.NO_REROLLS_LEFT)
        if (positions.isEmpty()) throw GameRuleException(RuleError.NO_DICE_SELECTED)
        if (positions.any { it !in 1..Rules.DICE_COUNT }) throw GameRuleException(RuleError.INVALID_POSITION)
        if (positions.toSet().size != positions.size) throw GameRuleException(RuleError.DUPLICATE_POSITION)

        val stage = Rules.REROLLS_PER_TURN - rerollsLeft + 1
        val turnIndex = cards[currentSeatIndex].filledCount
        dice = dice.mapIndexed { i, face -> if (i + 1 in positions) tape.face(turnIndex, stage, i + 1) else face }
        rerollsLeft -= 1
        log += TurnEvent(now, currentSeatIndex, turnIndex + 1, EventKind.REROLL, dice, positions.sorted(),
            decisionNanos = (actor as? Actor.Agent)?.decisionNanos)
        version += 1
        touch(now)
    }

    fun record(actor: Actor, category: Category, expectedVersion: Long, now: Instant): ScoreOption {
        guard(actor, expectedVersion)
        val card = cards[currentSeatIndex]
        if (!card.isOpen(category)) throw GameRuleException(RuleError.SLOT_FILLED)

        val option = card.option(category, dice)
        cards[currentSeatIndex] = card.record(category, option.points)
        log += TurnEvent(now, currentSeatIndex, card.filledCount + 1, EventKind.RECORD, dice,
            category = category, points = option.points, bonus = option.additionalBonus,
            decisionNanos = (actor as? Actor.Agent)?.decisionNanos)
        version += 1
        if (isFinished) {
            rerollsLeft = 0
            finishedAt = now
        } else {
            currentSeatIndex = (currentSeatIndex + 1) % seats.size
            startTurn(now)
        }
        touch(now)
        return option
    }

    /** Ranks by total with shared ranks for ties. Solo games have no outcome. */
    fun standings(): List<Standing> {
        val totals = cards.map { it.total }
        return seats.map { seat ->
            val total = totals[seat.index]
            val rank = 1 + totals.count { it > total }
            val outcome = when {
                seats.size == 1 -> null
                rank > 1 -> Outcome.LOSS
                totals.count { it == total } > 1 -> Outcome.DRAW
                else -> Outcome.WIN
            }
            Standing(seat.index, total, rank, outcome)
        }
    }

    private fun guard(actor: Actor, expectedVersion: Long) {
        if (expectedVersion != version) throw GameRuleException(RuleError.VERSION_CONFLICT)
        if (isFinished) throw GameRuleException(RuleError.GAME_FINISHED)
        val controller = seats[currentSeatIndex].controller
        val allowed = when (actor) {
            Actor.Human -> controller is Controller.Human
            is Actor.Agent -> controller is Controller.Agent && controller.agentId == actor.agentId
        }
        if (!allowed) throw GameRuleException(RuleError.NOT_YOUR_TURN)
    }

    private fun startTurn(now: Instant) {
        val turnIndex = cards[currentSeatIndex].filledCount
        dice = (1..Rules.DICE_COUNT).map { tape.face(turnIndex, 0, it) }
        rerollsLeft = Rules.REROLLS_PER_TURN
        log += TurnEvent(now, currentSeatIndex, turnIndex + 1, EventKind.ROLL, dice)
    }

    /** The actor that sent a stored command, for replay. */
    private fun actorOf(event: TurnEvent): Actor = when (val controller = seats[event.seatIndex].controller) {
        Controller.Human -> Actor.Human
        is Controller.Agent -> Actor.Agent(controller.agentId, event.decisionNanos ?: 0)
    }

    private var updated: Instant = createdAt
    val updatedAt: Instant get() = updated
    private fun touch(now: Instant) { updated = now }

    companion object {
        fun start(id: String, seed: Long, seats: List<Seat>, tape: DiceTape, now: Instant): Game {
            require(seats.size in 1..Rules.MAX_SEATS) { "A game has 1 to ${Rules.MAX_SEATS} seats." }
            require(seats.mapIndexed { i, seat -> seat.index == i }.all { it }) { "Seats must be indexed in order." }
            return Game(id, seed, seats, tape, now).also { it.startTurn(now) }
        }

        /**
         * Rebuilds a stored game by replaying its rerolls and records on the seed's tape. The rules
         * run again on every command, and the replayed events must equal the stored ones.
         */
        fun restore(id: String, seed: Long, seats: List<Seat>, tape: DiceTape, createdAt: Instant, events: List<TurnEvent>): Game {
            val game = start(id, seed, seats, tape, createdAt)
            for (event in events) {
                when (event.kind) {
                    EventKind.ROLL -> Unit
                    EventKind.REROLL -> game.reroll(game.actorOf(event), event.positions, game.version, event.at)
                    EventKind.RECORD -> game.record(game.actorOf(event), checkNotNull(event.category), game.version, event.at)
                }
            }
            check(game.log == events) { "The stored events of game $id do not replay on its dice tape." }
            return game
        }
    }
}

/** A read-only copy of a game taken at one version. */
data class GameSnapshot(
    val id: String,
    val version: Long,
    val seed: Long,
    val seats: List<Seat>,
    val scorecards: List<Scorecard>,
    val currentSeatIndex: Int?,
    val currentTurn: Int?,
    val dice: List<Int>,
    val rerollsLeft: Int,
    val options: List<ScoreOption>,
    val history: List<TurnEvent>,
    val standings: List<Standing>,
    val finished: Boolean,
    val createdAt: Instant,
    val finishedAt: Instant?,
)

fun Game.snapshot(): GameSnapshot = GameSnapshot(
    id = id,
    version = version,
    seed = seed,
    seats = seats,
    scorecards = scorecards,
    currentSeatIndex = currentSeat?.index,
    currentTurn = if (isFinished) null else currentTurn,
    dice = dice,
    rerollsLeft = rerollsLeft,
    options = scoreOptions(),
    history = history,
    standings = standings(),
    finished = isFinished,
    createdAt = createdAt,
    finishedAt = finishedAt,
)
