import java.io.FileInputStream
import java.time.Instant
import java.time.temporal.ChronoUnit
import java.util.Properties

plugins {
    id("com.android.application")
    // The Flutter Gradle Plugin must be applied after the Android and Kotlin Gradle plugins.
    id("dev.flutter.flutter-gradle-plugin")
}

val keystoreProperties = Properties()
val keystorePropertiesFile = rootProject.file("key.properties")
if (keystorePropertiesFile.exists()) {
    FileInputStream(keystorePropertiesFile).use { keystoreProperties.load(it) }
}

fun resolveGitCommit(): String {
    return try {
        val repoRoot = rootProject.projectDir.parentFile?.parentFile?.parentFile ?: rootProject.projectDir
        val shaProc = ProcessBuilder("git", "rev-parse", "--short", "HEAD")
            .directory(repoRoot)
            .redirectErrorStream(true)
            .start()
        val sha = shaProc.inputStream.bufferedReader().readText().trim()
        val shaOk = shaProc.waitFor() == 0 && sha.isNotEmpty()
        if (!shaOk) return "unknown"
        val statusProc = ProcessBuilder("git", "status", "--porcelain")
            .directory(repoRoot)
            .redirectErrorStream(true)
            .start()
        val dirty = statusProc.inputStream.bufferedReader().readText().trim().isNotEmpty()
        statusProc.waitFor()
        if (dirty) "$sha-dirty" else sha
    } catch (_: Throwable) {
        "unknown"
    }
}

val resolvedGitCommit: String = System.getenv("GIT_COMMIT")?.takeIf { it.isNotBlank() } ?: resolveGitCommit()
val resolvedBuildTime: String = System.getenv("BUILD_TIME")?.takeIf { it.isNotBlank() }
    ?: Instant.now().truncatedTo(ChronoUnit.SECONDS).toString()

val releaseStoreFilePath: String? =
    System.getenv("ANDROID_KEYSTORE_PATH") ?: keystoreProperties.getProperty("storeFile")
val releaseStorePassword: String? =
    System.getenv("ANDROID_KEYSTORE_PASSWORD") ?: keystoreProperties.getProperty("storePassword")
val releaseKeyAlias: String? =
    System.getenv("ANDROID_KEY_ALIAS") ?: keystoreProperties.getProperty("keyAlias")
val releaseKeyPassword: String? =
    System.getenv("ANDROID_KEY_PASSWORD") ?: keystoreProperties.getProperty("keyPassword")

val hasReleaseSigning = !releaseStoreFilePath.isNullOrBlank() &&
    !releaseStorePassword.isNullOrBlank() &&
    !releaseKeyAlias.isNullOrBlank() &&
    !releaseKeyPassword.isNullOrBlank() &&
    file(releaseStoreFilePath).exists()

android {
    namespace = "com.anylisten.any_listen_mobile"
    compileSdk = flutter.compileSdkVersion
    ndkVersion = flutter.ndkVersion

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildFeatures {
        buildConfig = true
    }

    defaultConfig {
        applicationId = "com.anylisten.android"
        minSdk = flutter.minSdkVersion
        targetSdk = flutter.targetSdkVersion
        versionCode = flutter.versionCode
        versionName = flutter.versionName

        buildConfigField("String", "GIT_COMMIT", "\"${resolvedGitCommit.replace("\"", "\\\"")}\"")
        buildConfigField("String", "BUILD_TIME", "\"${resolvedBuildTime.replace("\"", "\\\"")}\"")

        ndk {
            abiFilters += listOf("arm64-v8a")
        }

        externalNativeBuild {
            cmake {
                abiFilters("arm64-v8a")
            }
        }
    }

    externalNativeBuild {
        cmake {
            path = file("src/main/cpp/CMakeLists.txt")
            version = "3.22.1"
        }
    }

    signingConfigs {
        if (hasReleaseSigning) {
            create("release") {
                storeFile = file(releaseStoreFilePath!!)
                storePassword = releaseStorePassword
                keyAlias = releaseKeyAlias
                keyPassword = releaseKeyPassword
            }
        }
    }

    buildTypes {
        release {
            signingConfig = if (hasReleaseSigning) {
                signingConfigs.getByName("release")
            } else {
                signingConfigs.getByName("debug")
            }
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro",
            )
        }
    }
}

kotlin {
    compilerOptions {
        jvmTarget = org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17
    }
}

flutter {
    source = "../.."
}

dependencies {
    implementation("androidx.media:media:1.7.0")
    implementation("androidx.media3:media3-exoplayer:1.4.1")
    testImplementation("junit:junit:4.13.2")
}
