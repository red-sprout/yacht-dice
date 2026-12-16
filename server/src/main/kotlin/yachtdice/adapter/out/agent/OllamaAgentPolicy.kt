package yachtdice.adapter.out.agent

import tools.jackson.databind.JsonNode
import tools.jackson.databind.json.JsonMapper
import tools.jackson.databind.node.ObjectNode
import yachtdice.application.port.out.AgentDecision
import yachtdice.application.port.out.AgentDescriptor
import yachtdice.application.port.out.AgentPolicyPort
import yachtdice.application.port.out.DecisionState
import yachtdice.domain.game.Category
import yachtdice.domain.game.Rules
import java.io.IOException
import java.net.URI
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.time.Duration

/**
 * An experimental player: a local LLM served by Ollama reads the scorecard and picks every move.
 *
 * The model gets the rules, the dice and the points each open slot would score now, the same
 * facts the web page shows a person. Ollama constrains the reply to a JSON object of the right
 * shape, but not to a legal move: a filled slot or a bad reroll reaches the game and is counted
 * as an invalid action, and the rule-based player moves instead.
 *
 * The agent is listed only while Ollama answers and has the model pulled. That is checked again
 * at most once every [probeEvery], so starting Ollama after the server is enough.
 */
class OllamaAgentPolicy(
    private val model: String,
    private val http: Transport,
    private val mapper: JsonMapper,
    private val decisionTimeout: Duration,
    /** Lets a reasoning model such as qwen3 think before it answers. Slower, and named in the policy version. */
    private val think: Boolean = false,
    private val probeEvery: Duration = Duration.ofSeconds(15),
    private val nanoTime: () -> Long = System::nanoTime,
) : AgentPolicyPort {

    /** The two Ollama calls this agent makes, so tests can answer without a server. */
    interface Transport {
        fun get(path: String): String
        fun post(path: String, body: String): String
    }

    class HttpTransport(baseUrl: String, private val requestTimeout: Duration) : Transport {
        private val base = baseUrl.trimEnd('/')
        private val client = HttpClient.newBuilder().connectTimeout(Duration.ofMillis(500)).build()

        override fun get(path: String): String = send(HttpRequest.newBuilder(URI.create(base + path)).GET())

        override fun post(path: String, body: String): String = send(
            HttpRequest.newBuilder(URI.create(base + path))
                .header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(body)),
        )

        private fun send(request: HttpRequest.Builder): String {
            val response = client.send(request.timeout(requestTimeout).build(), HttpResponse.BodyHandlers.ofString())
            if (response.statusCode() != 200) throw IOException("Ollama answered ${response.statusCode()}: ${response.body()}")
            return response.body()
        }
    }

    private class Probe(val at: Long, val descriptor: AgentDescriptor?)

    @Volatile
    private var probe: Probe? = null

    override fun agents(): List<AgentDescriptor> = listOfNotNull(descriptor())

    private fun descriptor(): AgentDescriptor? {
        val now = nanoTime()
        probe?.takeIf { now - it.at < probeEvery.toNanos() }?.let { return it.descriptor }
        val digest = try {
            installedDigest()
        } catch (_: Exception) {
            null
        }
        val descriptor = digest?.let {
            AgentDescriptor(
                id = AGENT_ID,
                name = "LLM 실험",
                objective = "Ollama로 띄운 $model 모델이 점수표를 읽고 직접 고릅니다. 느리고, 규칙을 어기면 규칙 기반 AI가 대신 둡니다.",
                policyVersion = "$PROMPT_VERSION${if (think) " think" else ""} ($model@${it.take(12)})",
                evaluationId = null,
                decisionTimeoutMs = decisionTimeout.toMillis(),
            )
        }
        probe = Probe(now, descriptor)
        return descriptor
    }

    /** The digest of the pulled model, or null when Ollama runs without it. */
    private fun installedDigest(): String? = mapper.readTree(http.get("/api/tags")).path("models")
        .firstOrNull { it.path("name").asString() in setOf(model, "$model:latest") }
        ?.path("digest")?.asString()

    override fun decide(agentId: String, state: DecisionState): AgentDecision {
        require(agentId == AGENT_ID) { "Unknown agent $agentId" }
        val request = mapper.createObjectNode().apply {
            put("model", model)
            put("stream", false)
            put("think", think)
            // Keeps the weights loaded between the moves of a game.
            put("keep_alive", "30m")
            replySchema(putObject("format"))
            putObject("options").put("temperature", 0).put("seed", 7)
            putArray("messages").apply {
                addObject().put("role", "system").put("content", SYSTEM_PROMPT)
                addObject().put("role", "user").put("content", prompt(state))
            }
        }
        val reply = mapper.readTree(http.post("/api/chat", mapper.writeValueAsString(request)))
        return parse(mapper.readTree(reply.path("message").path("content").asString()))
    }

    companion object {
        const val AGENT_ID = "ollama-llm"

        /** Bump when the prompt or the reply format changes. The model and its digest are added after it. */
        const val PROMPT_VERSION = "ollama-llm-1"

        val SYSTEM_PROMPT = """
            You play Yacht Dice. A scorecard has 12 slots and the game lasts 12 turns.
            Each turn you roll five dice, may reroll any of them up to two times, then must record the dice in one open slot.
            A slot is filled once and keeps its points; recording dice that do not fit a slot scores 0 there.
            Scoring:
            - ONES, TWOS, THREES, FOURS, FIVES, SIXES: sum of the dice showing that face.
              If these six slots total 63 or more, you get a 35 point bonus.
            - CHOICE: sum of all five dice.
            - FOUR_OF_A_KIND: four times the face if at least four dice show it, else 0.
            - FULL_HOUSE: sum of all dice if three show one face and two another (or all five match), else 0.
            - SMALL_STRAIGHT: 15 if four faces are consecutive (1-2-3-4, 2-3-4-5 or 3-4-5-6), else 0.
            - LARGE_STRAIGHT: 30 if all five faces are consecutive, else 0.
            - YACHT: 50 if all five dice match, else 0.
            Aim for the highest final total. Reply with JSON only:
            "target" is the open slot you aim for, "action" is "reroll" or "record",
            "reroll" lists the dice positions (1 to 5) to roll again, empty when you record.
            With no rerolls left you must record, and "target" is the slot you record.
        """.trimIndent()

        /** The state of one decision in words, with the points every open slot would record now. */
        fun prompt(state: DecisionState): String {
            val card = state.scorecard
            val dice = state.dice
            return buildString {
                appendLine("Turn ${card.filledCount + 1} of ${Rules.TURNS}. Rerolls left: ${state.rerollsLeft}.")
                appendLine("Dice (position=face): " + dice.mapIndexed { i, face -> "${i + 1}=$face" }.joinToString(" "))
                appendLine("Open slots, points if recorded now:")
                for (category in card.openCategories) {
                    val option = card.option(category, dice)
                    val bonus = if (option.additionalBonus > 0) " (+${option.additionalBonus} bonus)" else ""
                    appendLine("- ${category.name}: ${option.points}$bonus")
                }
                val filled = Category.all.filterNot(card::isOpen)
                if (filled.isNotEmpty()) {
                    appendLine("Filled slots: " + filled.joinToString(", ") { "${it.name} ${card.scores[it.ordinal]}" })
                }
                appendLine("Upper slots total: ${card.upperTotal} (bonus at ${Rules.UPPER_BONUS_THRESHOLD}). Your total: ${card.total}.")
                state.match?.let { match ->
                    val others = match.seats.filter { it.index != match.seatIndex }
                    if (others.isNotEmpty()) {
                        appendLine("Other players: " + others.joinToString(", ") { seat ->
                            val other = match.scorecards[seat.index]
                            "${seat.name} ${other.total} after ${other.filledCount} turns"
                        })
                    }
                }
                if (state.rerollsLeft == 0) append("No rerolls left: record now.") else append("Reroll or record?")
            }
        }

        /** A JSON schema for the reply. Ollama turns it into a grammar the model cannot leave. */
        private fun replySchema(schema: ObjectNode) {
            schema.put("type", "object")
            schema.putObject("properties").apply {
                putObject("target").put("type", "string").putArray("enum").apply { Category.all.forEach { add(it.name) } }
                putObject("action").put("type", "string").putArray("enum").add("reroll").add("record")
                putObject("reroll").put("type", "array").putObject("items")
                    .put("type", "integer").put("minimum", 1).put("maximum", Rules.DICE_COUNT)
            }
            schema.putArray("required").add("target").add("action").add("reroll")
        }

        /** Reads the reply as it is, without repairing it, so a bad move is logged as one. */
        fun parse(reply: JsonNode): AgentDecision {
            val target = Category.valueOf(reply.path("target").asString())
            return when (val action = reply.path("action").asString()) {
                "record" -> AgentDecision.Record(target)
                "reroll" -> reply.path("reroll").let { list -> AgentDecision.Reroll((0 until list.size()).map { list[it].asInt() }) }
                else -> throw IllegalArgumentException("Unknown action $action")
            }
        }
    }
}
