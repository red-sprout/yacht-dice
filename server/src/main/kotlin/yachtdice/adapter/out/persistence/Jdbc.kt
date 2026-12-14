package yachtdice.adapter.out.persistence

import java.sql.ResultSet
import java.time.Instant
import java.time.OffsetDateTime
import java.time.ZoneOffset

/** Timestamps are stored as TIMESTAMP(9) WITH TIME ZONE so an Instant comes back unchanged. */
internal fun Instant.toDb(): OffsetDateTime = atOffset(ZoneOffset.UTC)

internal fun ResultSet.instant(column: String): Instant? = getObject(column, OffsetDateTime::class.java)?.toInstant()

/** Dice and positions are stored as digit strings such as "15536". */
internal fun List<Int>.digits(): String = joinToString("")

internal fun String.toDigits(): List<Int> = map { it.digitToInt() }

internal fun ResultSet.intOrNull(column: String): Int? = getInt(column).takeUnless { wasNull() }

internal fun ResultSet.longOrNull(column: String): Long? = getLong(column).takeUnless { wasNull() }

/** Positional parameters that may be null; JdbcClient's vararg params takes only non-null values. */
internal fun org.springframework.jdbc.core.simple.JdbcClient.StatementSpec.args(vararg values: Any?) = params(values.toList())
