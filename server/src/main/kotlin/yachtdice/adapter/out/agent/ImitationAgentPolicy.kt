package yachtdice.adapter.out.agent

import org.slf4j.LoggerFactory
import yachtdice.application.port.out.AgentDecision
import yachtdice.application.port.out.AgentDescriptor
import yachtdice.application.port.out.AgentPolicyPort
import yachtdice.application.port.out.DecisionState

/** Connects the DP imitation model to agent seats. The weights are packaged into the server jar. */
class ImitationAgentPolicy(val model: ImitationModel) : AgentPolicyPort {
    private val descriptor = AgentDescriptor(
        id = AGENT_ID,
        name = "신경망형",
        objective = "미리 학습한 신경망으로 남길 주사위와 기록할 칸을 고릅니다.",
        policyVersion = POLICY_VERSION,
        evaluationId = "imitation-80000",
    )

    init {
        check(model.sha256 == CHECKPOINT_SHA256) { "Unexpected imitation checkpoint ${model.sha256}" }
    }

    override fun agents(): List<AgentDescriptor> = listOf(descriptor)

    override fun decide(agentId: String, state: DecisionState): AgentDecision {
        require(agentId == AGENT_ID) { "Unknown agent $agentId" }
        return when (val move = model.decide(state.dice, state.scorecard, state.rerollsLeft)) {
            is ImitationModel.Move.Record -> AgentDecision.Record(move.category)
            is ImitationModel.Move.Reroll -> AgentDecision.Reroll(move.positions)
        }
    }

    companion object {
        const val AGENT_ID = "dp-imitation"

        /** artifacts/serving/dp-imitation-80000-seed-100.safetensors, the published imitation-80000-100. */
        const val CHECKPOINT_SHA256 = "256fabcc0f04956de4059186bc9b01114abc199205fda1882902f41233f12a86"
        const val RESOURCE = "/imitation/dp-imitation-80000-seed-100.safetensors"
        const val POLICY_VERSION = "dp-imitation-kotlin-1 (80000 steps, seed 100, 256fabcc)"

        private val log = LoggerFactory.getLogger(ImitationAgentPolicy::class.java)

        fun load(): ImitationAgentPolicy {
            val stream = ImitationAgentPolicy::class.java.getResourceAsStream(RESOURCE)
                ?: error("Missing $RESOURCE; it is copied from artifacts/serving at build time")
            return ImitationAgentPolicy(ImitationModel.load(stream)).also { log.info("Loaded DP imitation model {}", it.model.sha256) }
        }
    }
}
