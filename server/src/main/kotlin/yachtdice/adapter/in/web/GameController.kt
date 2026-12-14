package yachtdice.adapter.`in`.web

import org.springframework.http.HttpStatus
import org.springframework.web.bind.annotation.GetMapping
import org.springframework.web.bind.annotation.PathVariable
import org.springframework.web.bind.annotation.PostMapping
import org.springframework.web.bind.annotation.RequestBody
import org.springframework.web.bind.annotation.RequestMapping
import org.springframework.web.bind.annotation.ResponseStatus
import org.springframework.web.bind.annotation.RestController
import yachtdice.application.port.`in`.SeatRequest
import yachtdice.application.port.`in`.StartGameCommand
import yachtdice.application.service.GameService
import yachtdice.domain.match.MatchRecord

@RestController
@RequestMapping("/api")
class GameController(private val service: GameService) {
    @GetMapping("/agents")
    fun agents() = service.agents()

    @PostMapping("/games")
    @ResponseStatus(HttpStatus.CREATED)
    fun start(@RequestBody request: StartGameRequest): GameView =
        service.start(StartGameCommand(request.seats.map { SeatRequest(it.name, it.agentId) }, request.seed)).view()

    @GetMapping("/games/{id}")
    fun get(@PathVariable id: String): GameView = service.get(id).view()

    @PostMapping("/games/{id}/reroll")
    fun reroll(@PathVariable id: String, @RequestBody request: RerollRequest): GameView =
        service.reroll(id, request.version, request.positions).view()

    @PostMapping("/games/{id}/record")
    fun record(@PathVariable id: String, @RequestBody request: RecordRequest): GameView =
        service.record(id, request.version, request.category).view()

    @PostMapping("/games/{id}/agent-step")
    fun agentStep(@PathVariable id: String, @RequestBody request: AgentStepRequest): GameView =
        service.step(id, request.version).view()

    /** Finished matches, newest first. */
    @GetMapping("/matches")
    fun matches(): List<MatchRecord> = service.matches().asReversed()

    /** Decision times and fallbacks per agent and policy version, from every stored AI decision. */
    @GetMapping("/decisions/stats")
    fun decisionStats() = service.decisionStats()

    private fun yachtdice.domain.game.GameSnapshot.view() = toView(service.agents())
}
