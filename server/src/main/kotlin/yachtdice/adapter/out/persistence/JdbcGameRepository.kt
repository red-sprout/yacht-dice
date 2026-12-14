package yachtdice.adapter.out.persistence

import org.springframework.jdbc.core.simple.JdbcClient
import org.springframework.transaction.support.TransactionTemplate
import yachtdice.application.port.out.DiceTapeSource
import yachtdice.application.port.out.GameRepository
import yachtdice.domain.game.Category
import yachtdice.domain.game.Controller
import yachtdice.domain.game.EventKind
import yachtdice.domain.game.Game
import yachtdice.domain.game.Seat
import yachtdice.domain.game.TurnEvent
import java.util.concurrent.ConcurrentHashMap

/**
 * Keeps every game in the database as its seats and events, and games in progress also in
 * memory. The game service locks on the Game object, so one game id always maps to one object
 * while it is in progress. After a restart a game is rebuilt by replaying its events.
 */
class JdbcGameRepository(
    private val jdbc: JdbcClient,
    private val transactions: TransactionTemplate,
    private val tapes: DiceTapeSource,
) : GameRepository {
    private val live = ConcurrentHashMap<String, Game>()

    override fun save(game: Game) {
        transactions.executeWithoutResult {
            val stored = jdbc.sql("SELECT event_count FROM games WHERE id = ?").param(game.id)
                .query(Int::class.java).optional().orElse(null)
            if (stored == null) insert(game)
            val history = game.history
            val from = stored ?: 0
            for (seq in from until history.size) insertEvent(game.id, seq, history[seq])
            jdbc.sql("UPDATE games SET version = ?, event_count = ?, updated_at = ?, finished_at = ? WHERE id = ?")
                .args(game.version, history.size, game.updatedAt.toDb(), game.finishedAt?.toDb(), game.id)
                .update()
        }
        if (game.isFinished) live.remove(game.id) else live[game.id] = game
    }

    override fun find(id: String): Game? = live[id] ?: load(id)?.let { game ->
        if (game.isFinished) game else live.putIfAbsent(id, game) ?: game
    }

    private fun insert(game: Game) {
        jdbc.sql("INSERT INTO games (id, seed, version, event_count, created_at, updated_at) VALUES (?, ?, 0, 0, ?, ?)")
            .args(game.id, game.seed, game.createdAt.toDb(), game.createdAt.toDb()).update()
        for (seat in game.seats) {
            val agent = seat.controller as? Controller.Agent
            jdbc.sql("INSERT INTO game_seats (game_id, seat_index, name, agent_id, policy_version) VALUES (?, ?, ?, ?, ?)")
                .args(game.id, seat.index, seat.name, agent?.agentId, agent?.policyVersion).update()
        }
    }

    private fun insertEvent(gameId: String, seq: Int, event: TurnEvent) {
        jdbc.sql("""
            INSERT INTO game_events (game_id, seq, seat_index, turn, kind, dice, positions, category, points, bonus,
                decision_nanos, occurred_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """.trimIndent())
            .args(gameId, seq, event.seatIndex, event.turn, event.kind.name, event.dice.digits(), event.positions.digits(),
                event.category?.name, event.points, event.bonus, event.decisionNanos, event.at.toDb())
            .update()
    }

    private fun load(id: String): Game? {
        val head = jdbc.sql("SELECT seed, created_at FROM games WHERE id = ?").param(id)
            .query { rs, _ -> rs.getLong("seed") to rs.instant("created_at")!! }.optional().orElse(null) ?: return null
        val seats = jdbc.sql("SELECT * FROM game_seats WHERE game_id = ? ORDER BY seat_index").param(id)
            .query { rs, _ ->
                val agentId = rs.getString("agent_id")
                Seat(rs.getInt("seat_index"), rs.getString("name"),
                    if (agentId == null) Controller.Human else Controller.Agent(agentId, rs.getString("policy_version")))
            }.list()
        val events = jdbc.sql("SELECT * FROM game_events WHERE game_id = ? ORDER BY seq").param(id)
            .query { rs, _ ->
                TurnEvent(
                    at = rs.instant("occurred_at")!!,
                    seatIndex = rs.getInt("seat_index"),
                    turn = rs.getInt("turn"),
                    kind = EventKind.valueOf(rs.getString("kind")),
                    dice = rs.getString("dice").toDigits(),
                    positions = rs.getString("positions").toDigits(),
                    category = rs.getString("category")?.let(Category::valueOf),
                    points = rs.intOrNull("points"),
                    bonus = rs.intOrNull("bonus"),
                    decisionNanos = rs.longOrNull("decision_nanos"),
                )
            }.list()
        return Game.restore(id, head.first, seats, tapes.tape(head.first), head.second, events)
    }
}
