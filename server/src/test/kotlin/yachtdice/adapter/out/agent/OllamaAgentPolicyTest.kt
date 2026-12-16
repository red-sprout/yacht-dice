package yachtdice.adapter.out.agent

import org.junit.jupiter.api.Test
import tools.jackson.databind.json.JsonMapper
import yachtdice.application.port.out.AgentDecision
import yachtdice.application.port.out.DecisionState
import yachtdice.domain.game.Category
import yachtdice.domain.game.Scorecard
import java.io.IOException
import java.time.Duration
import kotlin.test.assertContains
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertTrue

/** The Ollama agent against a fake Ollama: when it is listed, what it asks and how it reads the answer. */
class OllamaAgentPolicyTest {
    private val mapper = JsonMapper.builder().build()

    private class FakeOllama(var tags: String?, var reply: String = "") : OllamaAgentPolicy.Transport {
        var tagCalls = 0
        val posted = mutableListOf<String>()
        override fun get(path: String): String {
            tagCalls++
            return tags ?: throw IOException("connection refused")
        }
        override fun post(path: String, body: String): String {
            assertEquals("/api/chat", path)
            posted += body
            return """{"message":{"role":"assistant","content":${JsonMapper.builder().build().writeValueAsString(reply)}}}"""
        }
    }

    private val pulled = """{"models":[{"name":"qwen3:8b","digest":"0123456789abcdef0123"}]}"""

    private fun policy(fake: FakeOllama, clock: LongArray = longArrayOf(0), think: Boolean = false) =
        OllamaAgentPolicy("qwen3:8b", fake, mapper, Duration.ofSeconds(30), think, Duration.ofSeconds(15)) { clock[0] }

    @Test
    fun `it is listed only while Ollama has the model, checked at most every 15 seconds`() {
        val clock = longArrayOf(0)
        val fake = FakeOllama(tags = null)
        val agent = policy(fake, clock)
        assertEquals(emptyList(), agent.agents())
        fake.tags = pulled
        assertEquals(emptyList(), agent.agents(), "the last answer is kept for 15 seconds")
        assertEquals(1, fake.tagCalls)

        clock[0] = Duration.ofSeconds(16).toNanos()
        val listed = agent.agents().single()
        assertEquals(OllamaAgentPolicy.AGENT_ID, listed.id)
        assertEquals("ollama-llm-1 (qwen3:8b@0123456789ab)", listed.policyVersion)
        assertEquals(30_000L, listed.decisionTimeoutMs)

        clock[0] = Duration.ofSeconds(40).toNanos()
        fake.tags = """{"models":[{"name":"llama3.2:latest","digest":"x"}]}"""
        assertEquals(emptyList(), agent.agents(), "another model is not enough")
    }

    @Test
    fun `it sends the scorecard and a reply schema and plays the answer`() {
        val fake = FakeOllama(pulled, """{"target":"FIVES","action":"reroll","reroll":[1,4]}""")
        val card = Scorecard().record(Category.SIXES, 18).record(Category.YACHT, 0)
        val move = policy(fake).decide(OllamaAgentPolicy.AGENT_ID, DecisionState(listOf(3, 5, 5, 2, 5), 2, card))
        assertEquals(AgentDecision.Reroll(listOf(1, 4)), move)

        val request = mapper.readTree(fake.posted.single())
        assertEquals("qwen3:8b", request["model"].asString())
        assertEquals(false, request["stream"].asBoolean())
        assertEquals(false, request["think"].asBoolean())
        assertEquals(12, request["format"]["properties"]["target"]["enum"].size())
        val prompt = request["messages"][1]["content"].asString()
        assertContains(prompt, "Turn 3 of 12. Rerolls left: 2.")
        assertContains(prompt, "Dice (position=face): 1=3 2=5 3=5 4=2 5=5")
        assertContains(prompt, "- FIVES: 15\n")
        assertContains(prompt, "- FULL_HOUSE: 0\n")
        assertContains(prompt, "Filled slots: SIXES 18, YACHT 0")
        assertTrue("- SIXES" !in prompt, "filled slots are not offered")
    }

    @Test
    fun `answers are read as they are, so a bad one shows up in the decision log`() {
        val reply = { json: String -> OllamaAgentPolicy.parse(mapper.readTree(json)) }
        assertEquals(AgentDecision.Record(Category.CHOICE), reply("""{"target":"CHOICE","action":"record","reroll":[2]}"""))
        // An empty or repeated reroll reaches the game, which refuses it as an invalid action.
        assertEquals(AgentDecision.Reroll(emptyList()), reply("""{"target":"YACHT","action":"reroll","reroll":[]}"""))
        assertFailsWith<IllegalArgumentException> { reply("""{"target":"BONUS","action":"record","reroll":[]}""") }
        assertFailsWith<IllegalArgumentException> { reply("""{"target":"CHOICE","action":"pass","reroll":[]}""") }
    }

    @Test
    fun `the prompt names the upper bonus a slot would earn and the other players`() {
        val card = Scorecard().record(Category.SIXES, 30).record(Category.FIVES, 25)
        val prompt = OllamaAgentPolicy.prompt(DecisionState(listOf(4, 4, 1, 2, 3), 0, card))
        assertContains(prompt, "- FOURS: 8 (+35 bonus)")
        assertContains(prompt, "Upper slots total: 55 (bonus at 63). Your total: 55.")
        assertTrue(prompt.endsWith("No rerolls left: record now."))
    }

    @Test
    fun `thinking is asked for and named in the policy version`() {
        val fake = FakeOllama(pulled, """{"target":"CHOICE","action":"record","reroll":[]}""")
        val agent = policy(fake, think = true)
        assertEquals("ollama-llm-1 think (qwen3:8b@0123456789ab)", agent.agents().single().policyVersion)
        agent.decide(OllamaAgentPolicy.AGENT_ID, DecisionState(listOf(1, 2, 3, 4, 6), 0, Scorecard()))
        assertEquals(true, mapper.readTree(fake.posted.single())["think"].asBoolean())
    }
}
