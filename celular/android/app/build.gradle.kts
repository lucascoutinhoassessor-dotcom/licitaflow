plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// Assinatura do app: sempre a mesma chave, para o Android aceitar as atualizações por cima.
// O workflow "LicitaForce no celular" passa a chave pelos secrets do GitHub (nunca fica no repositório).
val chave = System.getenv("ANDROID_KEYSTORE_ARQUIVO")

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
            versionCode = 3
            versionName = "1.2.0"
        }
        create("licitaforce") {
            dimension = "app"
            applicationId = "br.com.licitaforce.app"
            versionCode = 1
            versionName = "1.0.0"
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
