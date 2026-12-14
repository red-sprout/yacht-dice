package yachtdice.adapter.out.agent

import tools.jackson.databind.JsonNode
import tools.jackson.databind.json.JsonMapper
import yachtdice.adapter.out.dice.PythonDiceTapeSource
import yachtdice.application.port.out.AgentDecision
import yachtdice.application.port.out.AgentPolicyPort
import yachtdice.application.port.out.DecisionState
import yachtdice.domain.game.Actor
import yachtdice.domain.game.Controller
import yachtdice.domain.game.Game
import yachtdice.domain.game.Seat
import java.time.Instant
import java.util.zip.GZIPInputStream

/** One DP build shared by every test in the JVM. */
object TestDp {
    val dp: MeanDp by lazy { MeanDp.build() }
    val policy: MeanDpAgentPolicy by lazy { MeanDpAgentPolicy(dp) }
    val imitation: ImitationAgentPolicy by lazy { ImitationAgentPolicy.load() }
    val target: TargetDp by lazy {
        val started = System.nanoTime()
        TargetDp.shared().join().also { println("Target DP ready after ${(System.nanoTime() - started) / 1_000_000} ms") }
    }

    val fixture: JsonNode by lazy {
        val stream = TestDp::class.java.getResourceAsStream("/mean-dp/fullgamedp-fixture.json.gz")!!
        JsonMapper.builder().build().readTree(GZIPInputStream(stream))
    }

    /** Plays a solo average DP game on the seed's tape and returns the final total. */
    fun playSolo(seed: Long): Int = playSolo(seed, policy, MeanDpAgentPolicy.AGENT_ID, MeanDpAgentPolicy.POLICY_VERSION)

    /** Plays a solo game of one agent on the seed's tape and returns the final total. */
    fun playSolo(seed: Long, agents: AgentPolicyPort, agentId: String, policyVersion: String): Int {
        val seat = Seat(0, "AI", Controller.Agent(agentId, policyVersion))
        val game = Game.start("test-$seed", seed, listOf(seat), PythonDiceTapeSource().tape(seed), Instant.EPOCH)
        val actor = Actor.Agent(agentId, 0)
        while (!game.isFinished) {
            val state = DecisionState(game.dice, game.rerollsLeft, game.scorecard(0))
            when (val decision = agents.decide(agentId, state)) {
                is AgentDecision.Record -> game.record(actor, decision.category, game.version, Instant.EPOCH)
                is AgentDecision.Reroll -> game.reroll(actor, decision.positions, game.version, Instant.EPOCH)
            }
        }
        return game.scorecard(0).total
    }
}

fun JsonNode.ints(): List<Int> = (0 until size()).map { get(it).asInt() }

fun JsonNode.items(): List<JsonNode> = (0 until size()).map { get(it) }
