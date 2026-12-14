package yachtdice.adapter.out.persistence

import org.flywaydb.core.Flyway
import org.junit.jupiter.api.Test
import org.springframework.jdbc.core.simple.JdbcClient
import org.springframework.jdbc.datasource.DataSourceTransactionManager
import org.springframework.jdbc.datasource.DriverManagerDataSource
import org.springframework.transaction.support.TransactionTemplate
import tools.jackson.databind.json.JsonMapper
import yachtdice.adapter.out.agent.RuleBasedAgentPolicy
import yachtdice.adapter.out.dice.PythonDiceTapeSource
import yachtdice.application.port.out.AgentDecision
import yachtdice.application.port.out.DecisionState
import yachtdice.domain.decision.DecisionLog
import yachtdice.domain.decision.DecisionStatus
import yachtdice.domain.game.Actor
import yachtdice.domain.game.Controller
import yachtdice.domain.game.Game
import yachtdice.domain.game.Seat
import yachtdice.domain.game.snapshot
import yachtdice.domain.match.MatchRecord
import java.nio.file.Files
import java.time.Instant
import java.util.UUID
import kotlin.test.assertEquals
import kotlin.test.assertNotSame
import kotlin.test.assertNull
import kotlin.test.assertSame

/** The H2 schema from the Flyway migrations, with a fresh repository standing in for a restart. */
class JdbcRepositoryTest {
    private val source = DriverManagerDataSource("jdbc:h2:mem:${UUID.randomUUID()};DB_CLOSE_DELAY=-1", "sa", "").also {
        Flyway.configure().dataSource(it).load().migrate()
    }
    private val jdbc = JdbcClient.create(source)
    private val transactions = TransactionTemplate(DataSourceTransactionManager(source))
    private val tapes = PythonDiceTapeSource()
    private val mapper = JsonMapper.builder().findAndAddModules().build()

    private val seats = listOf(Seat(0, "사람", Controller.Human), Seat(1, "규칙", Controller.Agent("rule-based", "rule-based-kotlin-1")))

    private var now = Instant.parse("2026-12-15T00:00:00.123456789Z")

    /** One command: the human records its first open slot, the agent follows the rule-based player. */
    private fun move(game: Game, repository: JdbcGameRepository) {
        now = now.plusNanos(1_000_001)
        if (game.currentSeatIndex == 0) {
            game.record(Actor.Human, game.scorecard(0).openCategories.first(), game.version, now)
        } else {
            val state = DecisionState(game.dice, game.rerollsLeft, game.scorecard(1))
            val actor = Actor.Agent("rule-based", 12_345L + game.version)
            when (val decision = RuleBasedAgentPolicy.move(state)) {
                is AgentDecision.Record -> game.record(actor, decision.category, game.version, now)
                is AgentDecision.Reroll -> game.reroll(actor, decision.positions, game.version, now)
            }
        }
        repository.save(game)
    }

    @Test
    fun `a game in progress comes back after a restart and plays on to the end`() {
        val first = JdbcGameRepository(jdbc, transactions, tapes)
        val game = Game.start("g-1", 2302, seats, tapes.tape(2302), Instant.parse("2026-12-15T00:00:00.000000001Z"))
        first.save(game)
        repeat(9) { move(game, first) }
        assertSame(game, first.find("g-1"))

        val restarted = JdbcGameRepository(jdbc, transactions, tapes)
        val restored = restarted.find("g-1")!!
        assertNotSame(game, restored)
        assertEquals(game.snapshot(), restored.snapshot())
        assertSame(restored, restarted.find("g-1"))

        while (!restored.isFinished) move(restored, restarted)
        val finished = JdbcGameRepository(jdbc, transactions, tapes).find("g-1")!!
        assertEquals(restored.snapshot(), finished.snapshot())
        assertNull(restarted.find("missing"))
    }

    @Test
    fun `matches keep their seats once and the old JSON Lines file is imported once`() {
        val repository = JdbcGameRepository(jdbc, transactions, tapes)
        val game = Game.start("g-2", 58, seats, tapes.tape(58), now)
        while (!game.isFinished) move(game, repository)
        val matches = JdbcMatchRecordRepository(jdbc, transactions)
        val record = MatchRecord.from(game, "yacht-v1")
        matches.append(record)
        matches.append(record)
        assertEquals(listOf(record), matches.list())

        val old = record.copy(gameId = "old-1", finishedAt = record.finishedAt.minusSeconds(60))
        val file = Files.createTempFile("matches", ".jsonl")
        Files.writeString(file, mapper.writeValueAsString(old) + "\n" + mapper.writeValueAsString(record) + "\n")
        val importer = JsonLinesMatchImporter(file, mapper, matches)
        assertEquals(1, importer.run())
        assertEquals(0, importer.run())
        assertEquals(listOf(old, record), matches.list())
    }

    @Test
    fun `decision logs round-trip`() {
        val decisions = JdbcDecisionLogRepository(jdbc)
        val log = DecisionLog("g-3", 4, 1, 2, "mean-dp", "mean-dp-kotlin-1", listOf(6, 6, 1, 2, 3), 1, "REROLL 345",
            1_234_567, DecisionStatus.TIMEOUT, now)
        decisions.append(log)
        val internal = log.copy(gameVersion = 5, agentId = "versus-dp", status = DecisionStatus.OK, meanFallback = true)
        decisions.append(internal)
        assertEquals(listOf(log, internal), decisions.list())
    }
}
