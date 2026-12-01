plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// Test-build signing key comes from GitHub Actions secrets (see scripts/create-signing-secrets.sh).
// Without it the build falls back to the machine's throwaway debug key.
val spikeKeystore = System.getenv("SPIKE_KEYSTORE_PATH")?.let { file(it) }?.takeIf { it.exists() }

android {
    namespace = "app.productbridge.spike"
    compileSdk = 35

    defaultConfig {
        applicationId = "app.productbridge.spike"
        minSdk = 29
        targetSdk = 35
        versionCode = (System.getenv("GITHUB_RUN_NUMBER") ?: "1").toInt()
        versionName = "0.0." + (System.getenv("GITHUB_RUN_NUMBER") ?: "1") + "-spike"
        buildConfigField("String", "GIT_SHA", "\"" + (System.getenv("GITHUB_SHA") ?: "local").take(7) + "\"")
    }

    signingConfigs {
        if (spikeKeystore != null) {
            create("spike") {
                storeFile = spikeKeystore
                storePassword = System.getenv("SPIKE_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("SPIKE_KEY_ALIAS")
                keyPassword = System.getenv("SPIKE_KEY_PASSWORD")
            }
        }
    }

    buildTypes {
        getByName("debug") {
            if (spikeKeystore != null) signingConfig = signingConfigs.getByName("spike")
        }
    }

    buildFeatures { buildConfig = true }

    // Single source of truth for the page scripts: ../../extractor/src
    sourceSets["main"].assets.srcDirs("../../extractor/src")

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
}

dependencies {
    implementation("androidx.core:core:1.13.1")
    testImplementation("junit:junit:4.13.2")
}
