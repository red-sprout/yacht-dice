package yachtdice.adapter.`in`.web

import org.springframework.http.HttpStatus
import org.springframework.http.ResponseEntity
import org.springframework.http.converter.HttpMessageNotReadableException
import org.springframework.web.bind.annotation.ExceptionHandler
import org.springframework.web.bind.annotation.RestControllerAdvice
import org.springframework.web.servlet.HandlerMapping
import jakarta.servlet.http.HttpServletRequest
import yachtdice.application.service.GameNotFoundException
import yachtdice.application.service.GameService
import yachtdice.application.service.InvalidSetupException
import yachtdice.domain.game.GameRuleException
import yachtdice.domain.game.RuleError

@RestControllerAdvice
class ErrorHandler(private val service: GameService) {
    /** A refused command leaves the game unchanged, so the current state comes back with the reason. */
    @ExceptionHandler(GameRuleException::class)
    fun rule(error: GameRuleException, request: HttpServletRequest): ResponseEntity<ErrorView> {
        val status = if (error.error == RuleError.VERSION_CONFLICT) HttpStatus.CONFLICT else HttpStatus.UNPROCESSABLE_CONTENT
        @Suppress("UNCHECKED_CAST")
        val id = (request.getAttribute(HandlerMapping.URI_TEMPLATE_VARIABLES_ATTRIBUTE) as? Map<String, String>)?.get("id")
        val game = id?.let { runCatching { service.get(it).toView(service.agents()) }.getOrNull() }
        return ResponseEntity.status(status).body(ErrorView(error.error.name, error.error.message, game))
    }

    @ExceptionHandler(GameNotFoundException::class)
    fun notFound(error: GameNotFoundException) =
        ResponseEntity.status(HttpStatus.NOT_FOUND).body(ErrorView("GAME_NOT_FOUND", error.message ?: ""))

    @ExceptionHandler(InvalidSetupException::class)
    fun setup(error: InvalidSetupException) =
        ResponseEntity.badRequest().body(ErrorView("INVALID_SETUP", error.message ?: ""))

    @ExceptionHandler(HttpMessageNotReadableException::class)
    fun unreadable(error: HttpMessageNotReadableException) =
        ResponseEntity.badRequest().body(ErrorView("INVALID_REQUEST", "요청 형식이 올바르지 않습니다."))
}
