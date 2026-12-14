package yachtdice.adapter.out.agent

import org.junit.jupiter.api.Test
import tools.jackson.databind.JsonNode
import tools.jackson.databind.json.JsonMapper
import yachtdice.application.port.out.AgentDecision
import yachtdice.application.port.out.DecisionState
import yachtdice.domain.game.Scorecard
import java.util.zip.GZIPInputStream
import kotlin.test.assertEquals

/** Compares the Kotlin rule-based player with heuristic_move on scripts/export_rule_based_fixture.py values. */
class RuleBasedAgentPolicyTest {
    private val fixture: JsonNode by lazy {
        val stream = javaClass.getResourceAsStream("/rule-based/heuristic-fixture.json.gz")!!
        JsonMapper.builder().build().readTree(GZIPInputStream(stream))
    }
    private val policy = RuleBasedAgentPolicy()

    @Test
    fun `moves match heuristic_move on every decision of 32 games`() {
        val states = fixture["states"].items()
        for (state in states) {
            val card = Scorecard(state["card"].items().map { if (it.isNull) null else it.asInt() })
            val decision = policy.decide(RuleBasedAgentPolicy.AGENT_ID, DecisionState(state["dice"].ints(), state["rerolls"].asInt(), card))
            val move = when (decision) {
                is AgentDecision.Record -> decision.category.name
                is AgentDecision.Reroll -> decision.positions.toString()
            }
            val expected = state["move"].let { if (it.isString) it.asString() else it.ints().toString() }
            assertEquals(expected, move, "seed ${state["seed"]}, dice ${state["dice"]}, rerolls ${state["rerolls"]}")
        }
        println("Rule-based: ${states.size} decisions equal to heuristic_move")
        for (game in fixture["totals"].items()) {
            val seed = game["seed"].asLong()
            assertEquals(game["total"].asInt(), play(seed), "seed $seed")
        }
    }

    @Test
    fun `server games match heuristic_move on all 8,192 evaluation seeds`() {
        val first = fixture["evaluation_first_seed"].asLong()
        val expected = fixture["evaluation_totals"].ints()
        val server = expected.indices.toList().parallelStream().map { play(first + it) }.toList()
        val different = expected.indices.filter { expected[it] != server[it] }.map { first + it }
        println("rule-based: ${expected.size} seeds, ${expected.size - different.size} equal, mean %.4f".format(server.average()))
        assertEquals(emptyList(), different.take(5), "${different.size} seeds differ from heuristic_move")
        assertEquals(8192, expected.size)
    }

    private fun play(seed: Long) =
        TestDp.playSolo(seed, policy, RuleBasedAgentPolicy.AGENT_ID, RuleBasedAgentPolicy.POLICY_VERSION)
}
