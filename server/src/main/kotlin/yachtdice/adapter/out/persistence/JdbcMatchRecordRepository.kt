package yachtdice.adapter.out.persistence

import org.springframework.jdbc.core.simple.JdbcClient
import org.springframework.transaction.support.TransactionTemplate
import yachtdice.application.port.out.MatchRecordRepository
import yachtdice.domain.game.Outcome
import yachtdice.domain.match.MatchRecord
import yachtdice.domain.match.MatchSeat

/** Finished matches with one row per seat. */
class JdbcMatchRecordRepository(
    private val jdbc: JdbcClient,
    private val transactions: TransactionTemplate,
) : MatchRecordRepository {
    override fun append(record: MatchRecord) {
        transactions.executeWithoutResult {
            val exists = jdbc.sql("SELECT COUNT(*) FROM matches WHERE game_id = ?").param(record.gameId)
                .query(Int::class.java).single() > 0
            if (exists) return@executeWithoutResult
            jdbc.sql("INSERT INTO matches (game_id, seed, rules_version, started_at, finished_at) VALUES (?, ?, ?, ?, ?)")
                .args(record.gameId, record.seed, record.rulesVersion, record.startedAt.toDb(), record.finishedAt.toDb())
                .update()
            record.seats.forEachIndexed { index, seat ->
                jdbc.sql("""
                    INSERT INTO match_seats (game_id, seat_index, name, kind, agent_id, policy_version, scores,
                        upper_total, bonus, total, seat_rank, outcome)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """.trimIndent())
                    .args(record.gameId, index, seat.name, seat.kind, seat.agentId, seat.policyVersion,
                        seat.scores.joinToString(",") { it?.toString() ?: "" }, seat.upperTotal, seat.bonus, seat.total,
                        seat.rank, seat.outcome?.name)
                    .update()
            }
        }
    }

    /** Oldest first, as the JSON Lines file kept them. */
    override fun list(): List<MatchRecord> {
        val seats = jdbc.sql("SELECT * FROM match_seats ORDER BY game_id, seat_index").query { rs, _ ->
            rs.getString("game_id") to MatchSeat(
                name = rs.getString("name"),
                kind = rs.getString("kind"),
                agentId = rs.getString("agent_id"),
                policyVersion = rs.getString("policy_version"),
                scores = rs.getString("scores").split(",").map { it.toIntOrNull() },
                upperTotal = rs.getInt("upper_total"),
                bonus = rs.getInt("bonus"),
                total = rs.getInt("total"),
                rank = rs.getInt("seat_rank"),
                outcome = rs.getString("outcome")?.let(Outcome::valueOf),
            )
        }.list().groupBy({ it.first }, { it.second })
        return jdbc.sql("SELECT * FROM matches ORDER BY finished_at, game_id").query { rs, _ ->
            val id = rs.getString("game_id")
            MatchRecord(id, rs.getLong("seed"), rs.getString("rules_version"), rs.instant("started_at")!!,
                rs.instant("finished_at")!!, seats[id].orEmpty())
        }.list()
    }
}
