package yachtdice.adapter.out.persistence

import org.springframework.jdbc.core.simple.JdbcClient
import yachtdice.application.port.out.DecisionLogRepository
import yachtdice.domain.decision.DecisionLog
import yachtdice.domain.decision.DecisionStatus

class JdbcDecisionLogRepository(private val jdbc: JdbcClient) : DecisionLogRepository {
    override fun append(log: DecisionLog) {
        jdbc.sql("""
            INSERT INTO decisions (game_id, game_version, seat_index, turn, agent_id, policy_version, dice, rerolls_left,
                action, decision_nanos, status, fallback, decided_at, mean_fallback)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """.trimIndent())
            .args(log.gameId, log.gameVersion, log.seatIndex, log.turn, log.agentId, log.policyVersion, log.dice.digits(),
                log.rerollsLeft, log.action, log.decisionNanos, log.status.name, log.fallback, log.decidedAt.toDb(), log.meanFallback)
            .update()
    }

    override fun list(): List<DecisionLog> = jdbc.sql("SELECT * FROM decisions ORDER BY id").query { rs, _ ->
        DecisionLog(
            gameId = rs.getString("game_id"),
            gameVersion = rs.getLong("game_version"),
            seatIndex = rs.getInt("seat_index"),
            turn = rs.getInt("turn"),
            agentId = rs.getString("agent_id"),
            policyVersion = rs.getString("policy_version"),
            dice = rs.getString("dice").toDigits(),
            rerollsLeft = rs.getInt("rerolls_left"),
            action = rs.getString("action"),
            decisionNanos = rs.getLong("decision_nanos"),
            status = DecisionStatus.valueOf(rs.getString("status")),
            decidedAt = rs.instant("decided_at")!!,
            meanFallback = rs.getBoolean("mean_fallback"),
        )
    }.list()
}
