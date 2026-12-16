package yachtdice.adapter.`in`.web

import org.junit.jupiter.api.Test
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.boot.test.context.SpringBootTest
import org.springframework.boot.test.web.server.LocalServerPort
import org.springframework.test.context.DynamicPropertyRegistry
import org.springframework.test.context.DynamicPropertySource
import tools.jackson.databind.JsonNode
import tools.jackson.databind.json.JsonMapper
import yachtdice.adapter.out.agent.ImitationAgentPolicy
import yachtdice.adapter.out.agent.MeanDpAgentPolicy
import yachtdice.adapter.out.agent.RuleBasedAgentPolicy
import yachtdice.adapter.out.agent.TargetDp
import yachtdice.adapter.out.agent.TargetDpAgentPolicy
import yachtdice.adapter.out.agent.VersusAgentPolicy
import yachtdice.adapter.out.agent.items
import java.net.URI
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.util.concurrent.Callable
import java.util.concurrent.Executors
import kotlin.test.assertEquals
import kotlin.test.assertTrue

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
class GameApiTest {
    @LocalServerPort
    private var port = 0

    @Autowired
    private lateinit var mapper: JsonMapper

    private val http = HttpClient.newHttpClient()

    private fun call(method: String, path: String, body: Any? = null): Pair<Int, JsonNode> {
        val request = HttpRequest.newBuilder(URI("http://127.0.0.1:$port$path"))
            .header("Content-Type", "application/json")
            .method(method, body?.let { HttpRequest.BodyPublishers.ofString(mapper.writeValueAsString(it)) }
                ?: HttpRequest.BodyPublishers.noBody())
            .build()
        val response = http.send(request, HttpResponse.BodyHandlers.ofString())
        return response.statusCode() to mapper.readTree(response.body())
    }

    private fun start(seed: Long): JsonNode {
        val (status, game) = call("POST", "/api/games", mapOf(
            "seed" to seed,
            "seats" to listOf(mapOf("name" to "플레이어 1"), mapOf("name" to "평균 DP", "agentId" to "mean-dp")),
        ))
        assertEquals(201, status)
        return game
    }

    @Test
    fun `the target DP agents are offered once their tables are built`() {
        TargetDp.shared().join()
        val (status, agents) = call("GET", "/api/agents")
        assertEquals(200, status)
        assertEquals(listOf("mean-dp", "dp-imitation", "rule-based", "250-dp", "280-dp", VersusAgentPolicy.ID),
            agents.items().map { it["id"].asString() })
        assertEquals("신경망형", agents[1]["name"].asString())
        assertEquals(2, agents[5]["minSeats"].asInt())
        assertEquals(setOf(2, 3, 4), agents[5]["defaultSeatCounts"].items().map { it.asInt() }.toSet())
        assertEquals(ImitationAgentPolicy.POLICY_VERSION, agents[1]["policyVersion"].asString())
        assertEquals(RuleBasedAgentPolicy.POLICY_VERSION, agents[2]["policyVersion"].asString())
        assertEquals(TargetDpAgentPolicy.POLICY_VERSION_280, agents[4]["policyVersion"].asString())
        val (refused, error) = call("POST", "/api/games", mapOf("seats" to listOf(mapOf("name" to "AI", "agentId" to "best-dp"))))
        assertEquals(400, refused)
        assertEquals("INVALID_SETUP", error["code"].asString())
        assertEquals(400, call("POST", "/api/games", mapOf(
            "seats" to listOf(mapOf("name" to "AI", "agentId" to VersusAgentPolicy.ID)),
        )).first)
    }

    @Test
    fun `versus finishes two through four seats and keeps its chosen name and version`() {
        TargetDp.shared().join()
        for (size in 2..4) {
            val seats = listOf(mapOf("name" to "루키", "agentId" to VersusAgentPolicy.ID)) +
                List(size - 1) { mapOf("name" to "기준 ${it + 1}", "agentId" to "mean-dp") }
            val (status, started) = call("POST", "/api/games", mapOf("seed" to 3201001, "seats" to seats))
            assertEquals(201, status)
            var game = started
            val id = game["id"].asString()
            while (!game["finished"].asBoolean()) {
                val (stepped, next) = call("POST", "/api/games/$id/agent-step", mapOf("version" to game["version"].asLong()))
                assertEquals(200, stepped)
                game = next
            }
            assertEquals(size * 12, game["history"].items().count { it["kind"].asString() == "RECORD" })
            val saved = call("GET", "/api/matches").second.items().single { it["gameId"].asString() == id }
            assertEquals("루키", saved["seats"][0]["name"].asString())
            assertEquals(VersusAgentPolicy.VERSION, saved["seats"][0]["policyVersion"].asString())
        }
        val stats = call("GET", "/api/decisions/stats").second.items().single { it["agentId"].asString() == VersusAgentPolicy.ID }
        assertEquals(0, stats["fallbacks"].asInt())
        assertTrue(stats["decisions"].asInt() >= 36)
    }

    @Test
    fun `the 250-point and 280-point DP play the published games`() {
        TargetDp.shared().join()
        val (status, started) = call("POST", "/api/games", mapOf(
            "seed" to 2_000_001,
            "seats" to listOf(mapOf("name" to "250", "agentId" to "250-dp"), mapOf("name" to "280", "agentId" to "280-dp")),
        ))
        assertEquals(201, status)
        var game = started
        while (!game["finished"].asBoolean()) {
            val (stepped, next) = call("POST", "/api/games/${game["id"].asString()}/agent-step", mapOf("version" to game["version"].asLong()))
            assertEquals(200, stepped)
            game = next
        }
        // docs/analysis/yacht-dp/scores.csv.gz, seed 2000001: 250-dp 197, 280-dp 148.
        assertEquals(listOf(197, 148), (0..1).map { game["seats"][it]["total"].asInt() })
        val match = call("GET", "/api/matches").second[0]
        assertEquals(game["id"].asString(), match["gameId"].asString())
        assertEquals(
            listOf(TargetDpAgentPolicy.POLICY_VERSION_250, TargetDpAgentPolicy.POLICY_VERSION_280),
            (0..1).map { match["seats"][it]["policyVersion"].asString() },
        )
        assertEquals(listOf("WIN", "LOSS"), (0..1).map { match["seats"][it]["outcome"].asString() })
    }

    @Test
    fun `a human and the average DP finish 24 turns and the match is stored with the policy version`() {
        val before = call("GET", "/api/matches").second.size()
        var game = start(2302)
        var humanRecords = 0
        var agentRecords = 0
        while (!game["finished"].asBoolean()) {
            val turn = game["turn"]
            val id = game["id"].asString()
            val version = game["version"].asLong()
            if (turn["seatIndex"].asInt() == 0) {
                // The agent may not move on the human's turn.
                assertEquals(422, call("POST", "/api/games/$id/agent-step", mapOf("version" to version)).first)
                val option = turn["options"][0]
                val (status, next) = call("POST", "/api/games/$id/record",
                    mapOf("version" to version, "category" to option["category"].asString()))
                assertEquals(200, status)
                val total = next["seats"][0]["total"].asInt()
                assertEquals(option["totalAfter"].asInt(), total)
                // The same request again is refused and nothing is recorded twice.
                val (repeat, error) = call("POST", "/api/games/$id/record",
                    mapOf("version" to version, "category" to option["category"].asString()))
                assertEquals(409, repeat)
                assertEquals("VERSION_CONFLICT", error["code"].asString())
                assertEquals(humanRecords + 1, error["game"]["seats"][0]["filled"].asInt())
                humanRecords++
                game = next
            } else {
                val (status, next) = call("POST", "/api/games/$id/agent-step", mapOf("version" to version))
                assertEquals(200, status)
                if (next["seats"][1]["filled"].asInt() > game["seats"][1]["filled"].asInt()) agentRecords++
                game = next
            }
        }
        assertEquals(12, humanRecords)
        assertEquals(12, agentRecords)
        assertEquals(listOf(12, 12), (0..1).map { game["seats"][it]["filled"].asInt() })

        val (_, matches) = call("GET", "/api/matches")
        assertEquals(before + 1, matches.size())
        val match = matches[0]
        assertEquals(game["id"].asString(), match["gameId"].asString())
        assertEquals(2302, match["seed"].asLong())
        assertEquals("yacht-v1", match["rulesVersion"].asString())
        assertEquals(MeanDpAgentPolicy.POLICY_VERSION, match["seats"][1]["policyVersion"].asString())
        assertTrue(match["seats"][0]["policyVersion"].isNull)
        val totals = (0..1).map { match["seats"][it]["total"].asInt() }
        assertEquals((0..1).map { game["seats"][it]["total"].asInt() }, totals)
        val outcomes = (0..1).map { match["seats"][it]["outcome"].asString() }
        val expected = when {
            totals[0] > totals[1] -> listOf("WIN", "LOSS")
            totals[0] < totals[1] -> listOf("LOSS", "WIN")
            else -> listOf("DRAW", "DRAW")
        }
        assertEquals(expected, outcomes)

        // Every agent step is one decision of the average DP, all in time and legal.
        val stats = call("GET", "/api/decisions/stats").second.items()
            .single { it["agentId"].asString() == "mean-dp" }
        assertTrue(stats["decisions"].asInt() >= 12)
        assertEquals(0, stats["fallbacks"].asInt())
        assertEquals(0, stats["timeouts"].asInt())
        assertEquals(0, stats["invalidActions"].asInt())
        assertTrue(stats["p95Ms"].asDouble() in stats["p50Ms"].asDouble()..stats["maxMs"].asDouble())
    }

    @Test
    fun `concurrent copies of one record request record once`() {
        val game = start(58)
        val id = game["id"].asString()
        val body = mapOf("version" to game["version"].asLong(), "category" to "CHOICE")
        val pool = Executors.newFixedThreadPool(8)
        val statuses = pool.invokeAll((1..8).map { Callable { call("POST", "/api/games/$id/record", body).first } })
            .map { it.get() }
        pool.shutdown()
        assertEquals(1, statuses.count { it == 200 })
        assertEquals(7, statuses.count { it == 409 })
        val (_, after) = call("GET", "/api/games/$id")
        assertEquals(1, after["seats"][0]["filled"].asInt())
        assertEquals(1, after["turn"]["seatIndex"].asInt())
    }

    @Test
    fun `refused moves return the reason and the unchanged game`() {
        val game = start(2301)
        val id = game["id"].asString()
        val (status, error) = call("POST", "/api/games/$id/reroll", mapOf("version" to 0, "positions" to listOf(2, 2)))
        assertEquals(422, status)
        assertEquals("DUPLICATE_POSITION", error["code"].asString())
        assertEquals(0, error["game"]["version"].asLong())
        assertEquals(400, call("POST", "/api/games/$id/record", mapOf("version" to 0, "category" to "BONUS")).first)
        assertEquals(404, call("GET", "/api/games/missing").first)
    }

    companion object {
        @JvmStatic
        @DynamicPropertySource
        fun properties(registry: DynamicPropertyRegistry) {
            registry.add("spring.datasource.url") { "jdbc:h2:mem:game-api;DB_CLOSE_DELAY=-1" }
            registry.add("yacht.import-match-file") { "" }
            // The agents list is checked exactly, so a local Ollama must not add the LLM experiment.
            registry.add("yacht.llm.enabled") { false }
        }
    }
}
