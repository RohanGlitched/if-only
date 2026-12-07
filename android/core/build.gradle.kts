plugins {
    id("org.jetbrains.kotlin.jvm")
    id("org.jetbrains.kotlin.plugin.serialization")
}

java {
    sourceCompatibility = JavaVersion.VERSION_17
    targetCompatibility = JavaVersion.VERSION_17
}

kotlin {
    compilerOptions { jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17) }
}

dependencies {
    api("org.jetbrains.kotlinx:kotlinx-coroutines-core:1.10.2")
    api("org.jetbrains.kotlinx:kotlinx-serialization-json:1.9.0")
    testImplementation(kotlin("test-junit"))
    testImplementation("junit:junit:4.13.2")
    // Cross-checks our PDA / curve code against an independent implementation.
    testImplementation("org.sol4k:sol4k:0.6.0")
}

tasks.test {
    // ./gw.sh :core:test -Pdevnet=true runs DevnetSmokeTest against the live program.
    systemProperty("devnet", (project.findProperty("devnet") as String?) ?: "false")
    project.findProperty("rpc")?.let { systemProperty("rpc", it as String) }
    outputs.upToDateWhen { false }
    testLogging {
        events("passed", "failed", "skipped")
        exceptionFormat = org.gradle.api.tasks.testing.logging.TestExceptionFormat.FULL
    }
}
