package yachtdice

import org.springframework.boot.autoconfigure.SpringBootApplication
import org.springframework.boot.runApplication

@SpringBootApplication
class YachtDiceApplication

fun main(args: Array<String>) {
    runApplication<YachtDiceApplication>(*args)
}
