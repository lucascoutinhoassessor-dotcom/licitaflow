import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// Assinatura do app: sempre a mesma chave, para o Android aceitar as atualizações por cima.
// O workflow "LicitaForce no celular" passa a chave pelos secrets do GitHub (nunca fica no repositório).
val chave = System.getenv("ANDROID_KEYSTORE_ARQUIVO")

// Firebase (avisos do app LicitaForce): dados públicos do app no projeto Firebase, em celular/android/firebase.properties
// (app_id, api_key, sender_id, project_id). Os nomes dos recursos são os que o Firebase lê sozinho ao abrir o app.
// Sem o arquivo, o app funciona igual, só sem os avisos com o app fechado.
val firebase = Properties().apply {
    val f = rootProject.file("firebase.properties")
    if (f.exists()) f.inputStream().use { load(it) }
}

android {
    namespace = "br.com.licitaforce.celular"
    compileSdk = 35
    defaultConfig {
        minSdk = 26
        targetSdk = 35
    }
    // Dois apps com a mesma base e a mesma chave de assinatura:
    //  - sentinela: o vigia do Compras.gov.br (mantém o pacote do app 1.x, que se atualiza por cima);
    //  - licitaforce: o painel do site como app.
    // O versionName da sentinela vem primeiro: o site (scripts/gerar-celular.mjs) lê o primeiro deste arquivo.
    flavorDimensions += "app"
    productFlavors {
        create("sentinela") {
            dimension = "app"
            applicationId = "br.com.licitaforce.celular"
            versionCode = 15
            versionName = "1.2.12"
        }
        create("licitaforce") {
            dimension = "app"
            applicationId = "br.com.licitaforce.app"
            versionCode = 8
            versionName = "1.0.7"
            if (firebase.getProperty("app_id").orEmpty().isNotBlank()) {
                resValue("string", "google_app_id", firebase.getProperty("app_id"))
                resValue("string", "google_api_key", firebase.getProperty("api_key"))
                resValue("string", "gcm_defaultSenderId", firebase.getProperty("sender_id"))
                resValue("string", "project_id", firebase.getProperty("project_id"))
            }
        }
    }
    signingConfigs {
        if (chave != null) create("licitaforce") {
            storeFile = file(chave)
            storePassword = System.getenv("ANDROID_KEYSTORE_SENHA")
            keyAlias = System.getenv("ANDROID_KEY_ALIAS") ?: "licitaforce"
            keyPassword = System.getenv("ANDROID_KEYSTORE_SENHA")
        }
    }
    buildTypes {
        release {
            isMinifyEnabled = false
            if (chave != null) signingConfig = signingConfigs.getByName("licitaforce")
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
    lint { abortOnError = true; warningsAsErrors = false }
}

dependencies {
    add("testSentinelaImplementation", "junit:junit:4.13.2")
    // Só o app LicitaForce usa o Firebase (avisos com o app fechado).
    add("licitaforceImplementation", "com.google.firebase:firebase-messaging:24.1.0")
}
