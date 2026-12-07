pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}
dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
    }
}
rootProject.name = "IfOnly"

// :core is plain Kotlin/JVM (math, Borsh, Anchor client, simulator) and builds without the Android SDK.
include(":core")

// :app needs the Android SDK. It is included when local.properties (sdk.dir) or ANDROID_HOME points at one,
// so `./gw.sh :core:test` keeps working on a machine without the SDK.
val sdkDir: String? = run {
    val lp = file("local.properties")
    val fromProps = if (lp.exists()) {
        java.util.Properties().apply { lp.inputStream().use { load(it) } }.getProperty("sdk.dir")
    } else null
    fromProps ?: System.getenv("ANDROID_HOME") ?: System.getenv("ANDROID_SDK_ROOT")
}
if (sdkDir != null && file(sdkDir).resolve("platforms").isDirectory) {
    include(":app")
} else {
    println("If Only: no Android SDK found (sdk.dir / ANDROID_HOME); building :core only.")
}
