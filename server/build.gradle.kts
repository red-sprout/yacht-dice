plugins {
    kotlin("jvm") version "2.4.21"
    kotlin("plugin.spring") version "2.4.21"
    id("org.springframework.boot") version "4.2.0"
    id("io.spring.dependency-management") version "1.1.7"
}

group = "yachtdice"
version = "0.1.0"

java {
    toolchain {
        languageVersion = JavaLanguageVersion.of(21)
    }
}

repositories {
    mavenCentral()
}

dependencies {
    implementation("org.springframework.boot:spring-boot-starter-webmvc")
    implementation("tools.jackson.module:jackson-module-kotlin")
    implementation("org.jetbrains.kotlin:kotlin-reflect")
    implementation("org.springframework.boot:spring-boot-starter-jdbc")
    implementation("org.springframework.boot:spring-boot-starter-flyway")
    runtimeOnly("com.h2database:h2")
    testImplementation("org.springframework.boot:spring-boot-starter-webmvc-test")
    testImplementation("org.jetbrains.kotlin:kotlin-test-junit5")
    testRuntimeOnly("org.junit.platform:junit-platform-launcher")
}

kotlin {
    compilerOptions {
        freeCompilerArgs.addAll("-Xjsr305=strict")
    }
}

tasks.withType<Test> {
    useJUnitPlatform()
    maxHeapSize = "2g"
    testLogging {
        events("failed")
    }
}

// Only the runnable jar is needed.
tasks.named<Jar>("jar") {
    enabled = false
}

// bootRun stops the JIT at C1 by default to start faster, which doubles the target DP build time.
tasks.named<org.springframework.boot.gradle.tasks.run.BootRun>("bootRun") {
    optimizedLaunch = false
}

// The served imitation checkpoint lives with the other checkpoints under artifacts/.
tasks.named<ProcessResources>("processResources") {
    from("../artifacts/serving") {
        include("dp-imitation-80000-seed-100.safetensors")
        into("imitation")
    }
}

tasks.register<JavaExec>("evaluateVersus") {
    group = "verification"
    description = "Replay paired-seed games for the versus policy; see docs/versus-agent.md."
    classpath = sourceSets["test"].runtimeClasspath
    mainClass = "yachtdice.adapter.out.agent.VersusEvaluation"
    maxHeapSize = "2g"
}

tasks.register<JavaExec>("evaluateLlm") {
    group = "verification"
    description = "Measure the local Ollama LLM against the average DP; see docs/llm-baseline.md."
    classpath = sourceSets["test"].runtimeClasspath
    mainClass = "yachtdice.adapter.out.agent.LlmBaseline"
    maxHeapSize = "2g"
}
