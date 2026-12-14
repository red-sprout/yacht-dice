package yachtdice.adapter.out.agent

import org.junit.jupiter.api.Test
import java.nio.file.Files
import java.nio.file.Path
import java.util.zip.GZIPInputStream
import kotlin.math.abs
import kotlin.test.assertTrue

/**
 * Replays the published common-seed evaluation (docs/analysis/yacht-dp/scores.csv.gz, column
 * mean-dp) with the server policy.
 *
 * The published games came from the C++ oracle. It breaks exact ties between equally valued
 * moves differently from FullGameDP, which the server ports. scripts/compare_with_evaluation_oracle.py
 * found 1,775 such states among 281,095, all with a value gap below 1e-13 (the result is in
 * test resources). After a tie the dice differ, so some game totals differ while the policy is
 * the same in value. This test therefore checks the mean over all 8,192 seeds.
 */
class MeanDpEvaluationTest {
    @Test
    fun `server games match the published average DP mean on the common seeds`() {
        val path = Path.of("../docs/analysis/yacht-dp/scores.csv.gz")
        val lines = GZIPInputStream(Files.newInputStream(path)).bufferedReader().readLines()
        val header = lines.first().split(",")
        val seedColumn = header.indexOf("seed")
        val meanColumn = header.indexOf("mean-dp")
        val rows = lines.drop(1).map { it.split(",") }
        val published = rows.map { it[meanColumn].toInt() }
        val server = rows.map { TestDp.playSolo(it[seedColumn].toLong()) }
        val same = published.indices.count { published[it] == server[it] }
        val publishedMean = published.average()
        val serverMean = server.average()
        println("Seeds ${rows.size}: published mean %.4f, server mean %.4f, same total in %d games"
            .format(publishedMean, serverMean, same))
        // The published 95% interval half-width is about 0.66 points; ties move far less.
        assertTrue(abs(serverMean - publishedMean) < 0.5, "published $publishedMean, server $serverMean")
        assertTrue(rows.size == 8192)
    }
}
