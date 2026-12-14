package yachtdice.adapter.out.agent

import yachtdice.application.port.out.AgentDecision
import yachtdice.application.port.out.AgentDescriptor
import yachtdice.application.port.out.AgentPolicyPort
import yachtdice.application.port.out.DecisionState
import yachtdice.application.port.out.PolicyDecision

/** Lists the agents of several policies in order and sends each decision to the one that owns it. */
class CombinedAgentPolicy(private val policies: List<AgentPolicyPort>) : AgentPolicyPort {
    override fun agents(): List<AgentDescriptor> = policies.flatMap { it.agents() }

    override fun decide(agentId: String, state: DecisionState): AgentDecision = decideWithDetails(agentId, state).move

    override fun decideWithDetails(agentId: String, state: DecisionState): PolicyDecision {
        val policy = policies.firstOrNull { policy -> policy.agents().any { it.id == agentId } }
            ?: throw IllegalArgumentException("Agent $agentId is not connected")
        return policy.decideWithDetails(agentId, state)
    }
}
