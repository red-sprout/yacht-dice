package yachtdice.application.service

import yachtdice.application.port.`in`.GetGameUseCase
import yachtdice.application.port.`in`.ListAgentsUseCase
import yachtdice.application.port.`in`.ListMatchesUseCase
import yachtdice.application.port.`in`.PlayAgentStepUseCase
import yachtdice.application.port.`in`.RecordScoreUseCase
import yachtdice.application.port.`in`.RerollUseCase
import yachtdice.application.port.`in`.StartGameCommand
import yachtdice.application.port.`in`.StartGameUseCase
import yachtdice.application.port.out.AgentDecision
import yachtdice.application.port.out.AgentPolicyPort
import yachtdice.application.port.out.DecisionState
import yachtdice.application.port.out.DiceTapeSource
import yachtdice.application.port.out.GameRepository
import yachtdice.application.port.out.MatchRecordRepository
import yachtdice.application.port.out.SeedSource
import yachtdice.domain.game.Actor
import yachtdice.domain.game.Category
import yachtdice.domain.game.Controller
import yachtdice.domain.game.Game
import yachtdice.domain.game.GameRuleException
import yachtdice.domain.game.GameSnapshot
import yachtdice.domain.game.RuleError
import yachtdice.domain.game.Rules
import yachtdice.domain.game.Seat
import yachtdice.domain.game.snapshot
import yachtdice.domain.match.MatchRecord
import java.time.Clock
import java.util.UUID

class GameNotFoundException(gameId: String) : RuntimeException("게임을 찾을 수 없습니다: $gameId")

class InvalidSetupException(message: String) : RuntimeException(message)

class GameService(
    private val games: GameRepository,
    private val matches: MatchRecordRepository,
    private val tapes: DiceTapeSource,
    private val seeds: SeedSource,
    private val agents: AgentPolicyPort,
    private val clock: Clock,
) : StartGameUseCase, GetGameUseCase, RerollUseCase, RecordScoreUseCase, PlayAgentStepUseCase,
    ListAgentsUseCase, ListMatchesUseCase {

    override fun start(command: StartGameCommand): GameSnapshot {
        if (command.seats.size !in 1..Rules.MAX_SEATS) {
            throw InvalidSetupException("참가자는 1명에서 ${Rules.MAX_SEATS}명까지입니다.")
        }
        val seed = command.seed ?: seeds.next()
        if (seed < 0) throw InvalidSetupException("시드는 0 이상의 정수입니다.")
        val seats = command.seats.mapIndexed { index, request ->
            val name = request.name.trim()
            if (name.isEmpty() || name.length > NAME_LIMIT) {
                throw InvalidSetupException("이름은 1자에서 ${NAME_LIMIT}자까지입니다.")
            }
            val controller = request.agentId?.let { id ->
                val agent = agents.find(id) ?: throw InvalidSetupException("연결되지 않은 AI입니다: $id")
                Controller.Agent(agent.id, agent.policyVersion)
            } ?: Controller.Human
            Seat(index, name, controller)
        }
        val game = Game.start(UUID.randomUUID().toString(), seed, seats, tapes.tape(seed), clock.instant())
        games.save(game)
        return synchronized(game) { game.snapshot() }
    }

    override fun get(gameId: String): GameSnapshot = load(gameId).let { synchronized(it) { it.snapshot() } }

    private fun load(gameId: String): Game = games.find(gameId) ?: throw GameNotFoundException(gameId)

    override fun reroll(gameId: String, version: Long, positions: List<Int>): GameSnapshot = change(gameId) { game ->
        game.reroll(Actor.Human, positions, version, clock.instant())
    }

    override fun record(gameId: String, version: Long, category: Category): GameSnapshot = change(gameId) { game ->
        game.record(Actor.Human, category, version, clock.instant())
    }

    override fun step(gameId: String, version: Long): GameSnapshot = change(gameId) { game ->
        if (game.version != version) throw GameRuleException(RuleError.VERSION_CONFLICT)
        if (game.isFinished) throw GameRuleException(RuleError.GAME_FINISHED)
        val controller = game.currentSeat?.controller as? Controller.Agent
            ?: throw GameRuleException(RuleError.NOT_YOUR_TURN)
        val state = DecisionState(game.dice, game.rerollsLeft, game.scorecard(game.currentSeatIndex))
        val started = System.nanoTime()
        val decision = agents.decide(controller.agentId, state)
        val actor = Actor.Agent(controller.agentId, System.nanoTime() - started)
        when (decision) {
            is AgentDecision.Record -> game.record(actor, decision.category, version, clock.instant())
            is AgentDecision.Reroll -> game.reroll(actor, decision.positions, version, clock.instant())
        }
    }

    override fun agents() = agents.agents()

    override fun matches(): List<MatchRecord> = matches.list()

    /** Runs one command under the game's lock and stores the match once the last slot is filled. */
    private fun change(gameId: String, command: (Game) -> Unit): GameSnapshot {
        val game = load(gameId)
        return synchronized(game) {
            val wasFinished = game.isFinished
            command(game)
            games.save(game)
            if (!wasFinished && game.isFinished) matches.append(MatchRecord.from(game, Rules.VERSION))
            game.snapshot()
        }
    }

    private companion object {
        const val NAME_LIMIT = 20
    }
}
