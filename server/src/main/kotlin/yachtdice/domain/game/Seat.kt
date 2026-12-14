package yachtdice.domain.game

/** Who controls a seat. An agent seat names the policy and the version that plays it. */
sealed interface Controller {
    data object Human : Controller
    data class Agent(val agentId: String, val policyVersion: String) : Controller
}

data class Seat(val index: Int, val name: String, val controller: Controller) {
    val isHuman: Boolean get() = controller is Controller.Human
}

/** Who sends a command. The game accepts it only from the controller of the seat in turn. */
sealed interface Actor {
    data object Human : Actor
    data class Agent(val agentId: String, val decisionNanos: Long) : Actor
}
