package yachtdice.adapter.out.agent

import org.junit.jupiter.api.Test
import java.nio.file.Files
import java.nio.file.Path
import java.util.concurrent.CompletableFuture
import java.util.zip.GZIPInputStream
import kotlin.test.assertEquals

/**
 * Replays the published common-seed evaluation (docs/analysis/yacht-dp/scores.csv.gz, columns
 * 250-dp and 280-dp) through the agent port. The published games came from the C++ oracle that
 * [TargetDp] ports bit for bit, so every one of the 8,192 totals must be the same.
 */
class TargetDpEvaluationTest {
    @Test
    fun `server games match every published 250-point and 280-point DP total`() {
        val path = Path.of("../docs/analysis/yacht-dp/scores.csv.gz")
        val lines = GZIPInputStream(Files.newInputStream(path)).bufferedReader().readLines()
        val header = lines.first().split(",")
        val rows = lines.drop(1).map { it.split(",") }
        val policy = TargetDpAgentPolicy(CompletableFuture.completedFuture(TestDp.target))
        for (target in TargetDpAgentPolicy.TARGETS) {
            val id = target.descriptor.id
            val column = header.indexOf(id)
            val different = rows.parallelStream().filter { row ->
                TestDp.playSolo(row[0].toLong(), policy, id, target.descriptor.policyVersion) != row[column].toInt()
            }.map { it[0] }.toList()
            val reached = rows.count { it[column].toInt() >= target.points }
            println("$id: ${rows.size} seeds, ${rows.size - different.size} identical totals, $reached reached ${target.points}")
            assertEquals(emptyList(), different.take(5), "${different.size} seeds differ for $id")
        }
        assertEquals(8192, rows.size)
    }

    @Test
    fun `policy versions name the start probabilities`() {
        val dp = TestDp.target
        assertEquals("0.0859060", "%.7f".format(dp.read(DiceTables.ALL_OPEN, 0, 250)))
        assertEquals("0.0039089", "%.7f".format(dp.read(DiceTables.ALL_OPEN, 0, 280)))
    }
}
