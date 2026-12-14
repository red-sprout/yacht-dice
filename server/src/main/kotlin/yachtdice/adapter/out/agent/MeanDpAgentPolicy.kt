package yachtdice.adapter.out.agent

import org.slf4j.LoggerFactory
import yachtdice.application.port.out.AgentDecision
import yachtdice.application.port.out.AgentDescriptor
import yachtdice.application.port.out.AgentPolicyPort
import yachtdice.application.port.out.DecisionState

/**
 * Connects the average DP to agent seats. The tables are built once when the server starts.
 * This is the only connected policy; 250-point and 280-point DP, the imitation model and the
 * rule-based player are follow-up work.
 */
class MeanDpAgentPolicy(private val dp: MeanDp) : AgentPolicyPort {
    private val descriptor = AgentDescriptor(
        id = AGENT_ID,
        name = "평균 DP",
        objective = "최종 총점의 기댓값 최대화",
        policyVersion = POLICY_VERSION,
        evaluationId = "mean-dp",
    )

    override fun agents(): List<AgentDescriptor> = listOf(descriptor)

    override fun decide(agentId: String, state: DecisionState): AgentDecision {
        require(agentId == AGENT_ID) { "Unknown agent $agentId" }
        val choice = dp.decide(state.dice, state.scorecard.openMask, state.scorecard.upperTotal, state.rerollsLeft)
        return when (choice) {
            is MeanDp.Choice.Record -> AgentDecision.Record(choice.category)
            is MeanDp.Choice.Reroll -> AgentDecision.Reroll(choice.positions)
        }
    }

    companion object {
        const val AGENT_ID = "mean-dp"

        /** Bump when the tables or the tie-break change. 190.0414855 is the start value. */
        const val POLICY_VERSION = "mean-dp-kotlin-1 (FullGameDP, 190.0414855)"

        private val log = LoggerFactory.getLogger(MeanDpAgentPolicy::class.java)

        fun build(): MeanDpAgentPolicy {
            val started = System.nanoTime()
            val dp = MeanDp.build()
            log.info("Built average DP tables in {} ms, start value {}", (System.nanoTime() - started) / 1_000_000, dp.startValue())
            return MeanDpAgentPolicy(dp)
        }
    }
}
