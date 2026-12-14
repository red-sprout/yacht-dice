package yachtdice.adapter.out.persistence

import yachtdice.application.port.out.GameRepository
import yachtdice.domain.game.Game
import java.util.concurrent.ConcurrentHashMap

/** Games in progress live in memory and are lost when the server stops. */
class InMemoryGameRepository : GameRepository {
    private val games = ConcurrentHashMap<String, Game>()

    override fun save(game: Game) {
        games[game.id] = game
    }

    override fun find(id: String): Game? = games[id]
}
