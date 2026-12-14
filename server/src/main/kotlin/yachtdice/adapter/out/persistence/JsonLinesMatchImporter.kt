package yachtdice.adapter.out.persistence

import org.slf4j.LoggerFactory
import tools.jackson.databind.json.JsonMapper
import tools.jackson.module.kotlin.readValue
import yachtdice.application.port.out.MatchRecordRepository
import yachtdice.domain.match.MatchRecord
import java.nio.file.Files
import java.nio.file.Path

/**
 * Copies matches from the JSON Lines file that earlier versions of the server appended to.
 * Matches already in the database are skipped, so running it on every start is safe.
 */
class JsonLinesMatchImporter(private val file: Path, private val mapper: JsonMapper, private val matches: MatchRecordRepository) {
    fun run(): Int {
        if (!Files.exists(file)) return 0
        val known = matches.list().map { it.gameId }.toSet()
        val records = Files.readAllLines(file).filter { it.isNotBlank() }.map { mapper.readValue<MatchRecord>(it) }
        val fresh = records.filter { it.gameId !in known }
        fresh.forEach(matches::append)
        if (fresh.isNotEmpty()) log.info("Imported {} of {} matches from {}", fresh.size, records.size, file.toAbsolutePath())
        return fresh.size
    }

    private companion object {
        val log = LoggerFactory.getLogger(JsonLinesMatchImporter::class.java)
    }
}
