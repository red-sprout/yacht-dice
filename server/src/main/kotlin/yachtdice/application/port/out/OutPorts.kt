package yachtdice.application.port.out

import yachtdice.domain.decision.DecisionLog
import yachtdice.domain.game.Category
import yachtdice.domain.game.DiceTape
import yachtdice.domain.game.Game
import yachtdice.domain.game.Scorecard
import yachtdice.domain.game.TurnEvent
import yachtdice.domain.game.Seat
import yachtdice.domain.match.MatchRecord

interface GameRepository {
    fun save(game: Game)
    fun find(id: String): Game?
}

interface MatchRecordRepository {
    /** Stores a finished match. A match already stored under the same game id is left as it is. */
    fun append(record: MatchRecord)
    fun list(): List<MatchRecord>
}

/** Every AI decision with its time and whether the fallback moved instead. */
interface DecisionLogRepository {
    fun append(log: DecisionLog)
    fun list(): List<DecisionLog>
}

/** Turns a game seed into the dice every seat of that game will read. */
fun interface DiceTapeSource {
    fun tape(seed: Long): DiceTape
}

/** A seed for a game started without one. */
fun interface SeedSource {
    fun next(): Long
}

data class AgentDescriptor(
    val id: String,
    val name: String,
    val objective: String,
    val policyVersion: String,
    val evaluationId: String?,
    val minSeats: Int = 1,
    val defaultSeatCounts: Set<Int> = emptySet(),
    /** A longer time limit than the server default, for a slow agent such as a local LLM. */
    val decisionTimeoutMs: Long? = null,
)

data class PublicMatch(
    val seatIndex: Int,
    val seats: List<Seat>,
    val scorecards: List<Scorecard>,
    val history: List<TurnEvent>,
)

data class DecisionState(
    val dice: List<Int>,
    val rerollsLeft: Int,
    val scorecard: Scorecard,
    val match: PublicMatch? = null,
)

sealed interface AgentDecision {
    data class Record(val category: Category) : AgentDecision
    data class Reroll(val positions: List<Int>) : AgentDecision
}

data class PolicyDecision(val move: AgentDecision, val meanFallback: Boolean = false)

/** The policies that can take an agent seat. Only connected policies are listed. */
interface AgentPolicyPort {
    fun agents(): List<AgentDescriptor>
    fun find(agentId: String): AgentDescriptor? = agents().firstOrNull { it.id == agentId }
    fun decide(agentId: String, state: DecisionState): AgentDecision
    fun decideWithDetails(agentId: String, state: DecisionState): PolicyDecision = PolicyDecision(decide(agentId, state))
}
