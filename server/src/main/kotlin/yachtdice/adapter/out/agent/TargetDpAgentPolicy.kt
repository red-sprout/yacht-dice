package yachtdice.adapter.out.agent

import org.slf4j.LoggerFactory
import yachtdice.application.port.out.AgentDecision
import yachtdice.application.port.out.AgentDescriptor
import yachtdice.application.port.out.AgentPolicyPort
import yachtdice.application.port.out.DecisionState
import java.util.concurrent.CompletableFuture

/**
 * Connects the 250-point and 280-point DP to agent seats. Both read one [TargetDp], whose tables
 * take about 20 seconds and 220 MB to build, so the server starts without them and lists the two
 * agents once the build has finished.
 */
class TargetDpAgentPolicy(private val dp: CompletableFuture<TargetDp>) : AgentPolicyPort {
    fun available(): TargetDp? = if (dp.isDone && !dp.isCompletedExceptionally) dp.join() else null

    override fun agents(): List<AgentDescriptor> =
        if (available() != null) TARGETS.map { it.descriptor } else emptyList()

    override fun decide(agentId: String, state: DecisionState): AgentDecision {
        val target = TARGETS.firstOrNull { it.descriptor.id == agentId } ?: throw IllegalArgumentException("Unknown agent $agentId")
        val card = state.scorecard
        val choice = dp.join().decide(state.dice, card.openMask, card.upperTotal, card.total, target.points, state.rerollsLeft)
        return when (choice) {
            is TargetDp.Choice.Record -> AgentDecision.Record(choice.category)
            is TargetDp.Choice.Reroll -> AgentDecision.Reroll(choice.positions)
        }
    }

    data class Target(val points: Int, val descriptor: AgentDescriptor)

    companion object {
        /** Bump when the tables or the tie-break change. The figures are P(≥ target) from an empty card. */
        const val POLICY_VERSION_250 = "target-dp-kotlin-1 (oracle.cpp, P250 0.0859060)"
        const val POLICY_VERSION_280 = "target-dp-kotlin-1 (oracle.cpp, P280 0.0039089)"

        val TARGETS = listOf(
            Target(250, AgentDescriptor("250-dp", "250점 도전", "250점 이상 받을 확률이 높은 수를 고릅니다.", POLICY_VERSION_250, "250-dp")),
            Target(280, AgentDescriptor("280-dp", "280점 도전", "280점 이상 받을 확률이 높은 수를 고릅니다.", POLICY_VERSION_280, "280-dp")),
        )

        private val log = LoggerFactory.getLogger(TargetDpAgentPolicy::class.java)

        /** Starts the shared build and logs when it is ready. */
        fun background(): TargetDpAgentPolicy {
            val started = System.nanoTime()
            val dp = TargetDp.shared().whenComplete { built, error ->
                if (error != null) {
                    log.error("Could not build the target DP tables; the 250-point and 280-point DP stay offline", error)
                } else {
                    log.info(
                        "Built target DP tables in {} ms, P(250) {}, P(280) {}",
                        (System.nanoTime() - started) / 1_000_000,
                        built.read(DiceTables.ALL_OPEN, 0, 250),
                        built.read(DiceTables.ALL_OPEN, 0, 280),
                    )
                }
            }
            return TargetDpAgentPolicy(dp)
        }
    }
}
