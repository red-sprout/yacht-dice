package yachtdice.application.port.`in`

import yachtdice.application.port.out.AgentDescriptor
import yachtdice.domain.decision.DecisionStats
import yachtdice.domain.game.Category
import yachtdice.domain.game.GameSnapshot
import yachtdice.domain.match.MatchRecord

data class SeatRequest(val name: String, val agentId: String?)

data class StartGameCommand(val seats: List<SeatRequest>, val seed: Long?)

interface StartGameUseCase {
    fun start(command: StartGameCommand): GameSnapshot
}

interface GetGameUseCase {
    fun get(gameId: String): GameSnapshot
}

interface RerollUseCase {
    fun reroll(gameId: String, version: Long, positions: List<Int>): GameSnapshot
}

interface RecordScoreUseCase {
    fun record(gameId: String, version: Long, category: Category): GameSnapshot
}

/** Lets the agent in turn make one decision: a reroll or a record. */
interface PlayAgentStepUseCase {
    fun step(gameId: String, version: Long): GameSnapshot
}

interface ListAgentsUseCase {
    fun agents(): List<AgentDescriptor>
}

interface ListMatchesUseCase {
    fun matches(): List<MatchRecord>
}

/** Decision times, timeouts, fallbacks and invalid actions per agent and policy version. */
interface DecisionStatsUseCase {
    fun decisionStats(): List<DecisionStats>
}
