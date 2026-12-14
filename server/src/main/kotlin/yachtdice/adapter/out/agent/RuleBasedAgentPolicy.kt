package yachtdice.adapter.out.agent

import yachtdice.application.port.out.AgentDecision
import yachtdice.application.port.out.AgentDescriptor
import yachtdice.application.port.out.AgentPolicyPort
import yachtdice.application.port.out.DecisionState
import yachtdice.domain.game.Category

/**
 * Connects the rule-based player, a port of yacht_dice.agents.heuristic_move. It aims at the open
 * slot that scores most now and keeps the dice that slot wants; it needs no tables or weights.
 */
class RuleBasedAgentPolicy : AgentPolicyPort {
    private val descriptor = AgentDescriptor(
        id = AGENT_ID,
        name = "규칙 기반",
        objective = "지금 점수가 높은 칸을 노리고 그 칸에 맞는 주사위를 남깁니다.",
        policyVersion = POLICY_VERSION,
        evaluationId = "heuristic",
    )

    override fun agents(): List<AgentDescriptor> = listOf(descriptor)

    override fun decide(agentId: String, state: DecisionState): AgentDecision {
        require(agentId == AGENT_ID) { "Unknown agent $agentId" }
        return move(state)
    }

    companion object {
        const val AGENT_ID = "rule-based"

        /** Bump when the rules or the tie-break change. */
        const val POLICY_VERSION = "rule-based-kotlin-1 (agents.heuristic_move)"

        fun move(state: DecisionState): AgentDecision {
            val dice = state.dice
            // maxBy keeps the first slot with the largest gain, as Python's max does.
            val category = state.scorecard.openCategories.maxBy { state.scorecard.option(it, dice).gain }
            if (state.rerollsLeft == 0) return AgentDecision.Record(category)

            val keep: Set<Int> = when (category) {
                Category.SMALL_STRAIGHT, Category.LARGE_STRAIGHT -> return AgentDecision.Record(category)
                Category.CHOICE -> setOf(4, 5, 6)
                Category.FOUR_OF_A_KIND, Category.FULL_HOUSE, Category.YACHT ->
                    setOf(dice.maxWith(compareBy<Int> { face -> dice.count { it == face } }.thenBy { it }))
                else -> setOf(category.ordinal + 1)
            }
            val reroll = dice.indices.filter { dice[it] !in keep }.map { it + 1 }
            return if (reroll.isEmpty()) AgentDecision.Record(category) else AgentDecision.Reroll(reroll)
        }
    }
}
