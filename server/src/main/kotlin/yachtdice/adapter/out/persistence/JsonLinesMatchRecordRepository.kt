package yachtdice.adapter.out.persistence

import tools.jackson.databind.json.JsonMapper
import tools.jackson.module.kotlin.readValue
import yachtdice.application.port.out.MatchRecordRepository
import yachtdice.domain.match.MatchRecord
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.StandardOpenOption.APPEND
import java.nio.file.StandardOpenOption.CREATE

/** Appends each finished match as one JSON line, so history survives restarts. */
class JsonLinesMatchRecordRepository(private val file: Path, private val mapper: JsonMapper) : MatchRecordRepository {
    @Synchronized
    override fun append(record: MatchRecord) {
        Files.createDirectories(file.toAbsolutePath().parent)
        Files.writeString(file, mapper.writeValueAsString(record) + "\n", CREATE, APPEND)
    }

    @Synchronized
    override fun list(): List<MatchRecord> {
        if (!Files.exists(file)) return emptyList()
        return Files.readAllLines(file).filter { it.isNotBlank() }.map { mapper.readValue<MatchRecord>(it) }
    }
}
