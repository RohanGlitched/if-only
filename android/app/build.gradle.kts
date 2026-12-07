plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
    id("org.jetbrains.kotlin.plugin.serialization")
}

android {
    namespace = "xyz.ifonly.app"
    compileSdk = 36

    defaultConfig {
        applicationId = "xyz.ifonly.app"
        minSdk = 28
        targetSdk = 36
        versionCode = 1
        versionName = "1.0.0"
        ndk { abiFilters += listOf("arm64-v8a", "x86_64") }
        // -Prpc=https://devnet.helius-rpc.com/?api-key=... (or http://10.0.2.2:8899 for a local validator).
        val rpc = (project.findProperty("rpc") as String?) ?: "https://api.devnet.solana.com"
        buildConfigField("String", "RPC_URL", "\"$rpc\"")
        // The web app that hosts /api/relay and /api/faucet. -PapiBase=https://... to override.
        val apiBase = (project.findProperty("apiBase") as String?) ?: "https://ifonlymarkets.xyz"
        buildConfigField("String", "API_BASE", "\"$apiBase\"")
        val programId = (project.findProperty("programId") as String?) ?: "HnUBnTfGvLezvU7VgsZu9y6bb3yhzK8CaMWrCkwh8ngt"
        buildConfigField("String", "PROGRAM_ID", "\"$programId\"")
        // "sim" runs the on-device simulator until the program is live; "devnet" reads the chain.
        val source = (project.findProperty("source") as String?) ?: "sim"
        buildConfigField("String", "DEFAULT_SOURCE", "\"$source\"")
    }

    signingConfigs {
        create("release") {
            storeFile = file("../keys/ifonly-release.keystore")
            storePassword = System.getenv("IFONLY_KEYSTORE_PASSWORD") ?: ""
            keyAlias = "ifonly"
            keyPassword = System.getenv("IFONLY_KEYSTORE_PASSWORD") ?: ""
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            signingConfig = signingConfigs.getByName("release")
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    buildFeatures {
        compose = true
        buildConfig = true
    }
    testOptions {
        unitTests {
            isIncludeAndroidResources = true
            all {
                it.systemProperty("roborazzi.test.record", "true")
                it.maxHeapSize = "3g"
            }
        }
    }
    packaging {
        resources.excludes += setOf("META-INF/*.kotlin_module", "META-INF/versions/**", "META-INF/LICENSE*", "META-INF/NOTICE*")
    }
}

kotlin {
    compilerOptions { jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17) }
}

dependencies {
    implementation(project(":core"))

    val composeBom = platform("androidx.compose:compose-bom:2025.12.01")
    implementation(composeBom)
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.ui:ui-graphics")
    implementation("androidx.compose.foundation:foundation")
    implementation("androidx.compose.animation:animation")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.ui:ui-tooling-preview")
    debugImplementation("androidx.compose.ui:ui-tooling")

    implementation("androidx.core:core-ktx:1.16.0")
    implementation("androidx.activity:activity-compose:1.10.1")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.9.4")
    implementation("androidx.lifecycle:lifecycle-viewmodel-compose:2.9.4")
    implementation("androidx.lifecycle:lifecycle-process:2.9.4")
    implementation("androidx.work:work-runtime-ktx:2.10.5")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.10.2")

    // Solana: Mobile Wallet Adapter, and sol4k for ed25519 signing with the practice key.
    implementation("com.solanamobile:mobile-wallet-adapter-clientlib-ktx:2.0.8")
    implementation("org.sol4k:sol4k:0.6.0")

    // Screenshot tests on the JVM (Robolectric native graphics + Roborazzi): ./gw.sh :app:testDebugUnitTest
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.robolectric:robolectric:4.18.1")
    testImplementation("io.github.takahirom.roborazzi:roborazzi:1.81.0")
    testImplementation("io.github.takahirom.roborazzi:roborazzi-compose:1.81.0")
    testImplementation("androidx.compose.ui:ui-test-junit4")
    debugImplementation("androidx.compose.ui:ui-test-manifest")
}
