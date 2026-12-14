package yachtdice.domain.match

import yachtdice.domain.game.Controller
import yachtdice.domain.game.Game
import yachtdice.domain.game.Outcome
import java.time.Instant

data class MatchSeat(
    val name: String,
    val kind: String,
    val agentId: String?,
    val policyVersion: String?,
    val scores: List<Int?>,
    val upperTotal: Int,
    val bonus: Int,
    val total: Int,
    val rank: Int,
    val outcome: Outcome?,
)

/** A finished game as kept in the match history. */
data class MatchRecord(
    val gameId: String,
    val seed: Long,
    val rulesVersion: String,
    val startedAt: Instant,
    val finishedAt: Instant,
    val seats: List<MatchSeat>,
) {
    companion object {
        fun from(game: Game, rulesVersion: String): MatchRecord {
            val finishedAt = checkNotNull(game.finishedAt) { "The game has not finished." }
            val standings = game.standings()
            return MatchRecord(
                gameId = game.id,
                seed = game.seed,
                rulesVersion = rulesVersion,
                startedAt = game.createdAt,
                finishedAt = finishedAt,
                seats = game.seats.map { seat ->
                    val card = game.scorecard(seat.index)
                    val standing = standings[seat.index]
                    val agent = seat.controller as? Controller.Agent
                    MatchSeat(
                        name = seat.name,
                        kind = if (agent == null) "human" else "agent",
                        agentId = agent?.agentId,
                        policyVersion = agent?.policyVersion,
                        scores = card.scores,
                        upperTotal = card.upperTotal,
                        bonus = card.bonus,
                        total = card.total,
                        rank = standing.rank,
                        outcome = standing.outcome,
                    )
                },
            )
        }
    }
}
