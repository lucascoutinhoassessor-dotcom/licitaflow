# Apps LicitaForce para Android

São **dois apps** com a mesma base (`celular/android`, sabores do Gradle) e a mesma chave de assinatura:

| App | Pacote | Arquivo na release `celular` | Download pelo site |
|---|---|---|---|
| **LicitaForce** (painel do site) | `br.com.licitaforce.app` | `LicitaForce-App.apk` | `/baixar/licitaforce.apk` |
| **LicitaForce Sentinela** (vigia) | `br.com.licitaforce.celular` | `LicitaForce-Celular.apk` | `/baixar/sentinela.apk` |

`versoes.json` na mesma release guarda o `versionCode` de cada um (o app LicitaForce avisa quando há versão nova;
o Sentinela avisa pela faixa do painel). O site reconhece o app LicitaForce instalado (`getInstalledRelatedApps`,
`/.well-known/assetlinks.json`) e, no Android, oferece baixá-lo em vez do atalho do navegador.

## Sentinela (vigia no celular)

O app Sentinela faz parte da **tríade do Sentinela**: computador (Pregão ao Vivo), celular Android e LicitaForce.

## Como funciona

- O app tem duas telas web dentro de um serviço que continua rodando com a tela apagada:
  - **Painel** (`https://licitaforce.com.br/celular/`, código em `celular/motor`): conta do LicitaForce,
    decide o que ler e grava no LicitaForce.
  - **Compras.gov.br**: o cliente entra com a conta gov.br dele, na própria tela do governo. O LicitaForce
    nunca vê a senha, e o token do portal não sai dessa tela: só o corpo das respostas passa para o painel.
- A cada minuto o painel:
  1. manda o sinal de vida (`pav_computadores`, `tipo = 'android'`);
  2. pergunta ao LicitaForce quem está vigiando (`pav_vigia`);
  3. se for a vez dele, lê o chat, o quadro informativo e os itens monitorados dos pregões monitorados.
- **O computador tem a preferência.** Com ele lendo, o celular fica de reserva e assume sozinho se o computador
  parar.
- A leitura usa os mesmos módulos do Pregão ao Vivo (`desktop/src/vigia*.cjs`). Com isso, cada evento tem a
  mesma impressão nos dois aparelhos: o banco grava uma vez só e o cliente recebe um aviso só.
- **Avisos no celular Android:** os do Sentinela (sino) viram notificação do Android.
- **Avisos no iPhone:** chegam por push do LicitaForce, com o site na Tela de Início e as notificações
  ativas. Isso inclui os avisos da própria tríade: "o celular assumiu", "ninguém vigiando" (das 7h às 21h),
  "sem login no portal" e "computador de volta".

## Publicar uma versão

1. Suba `versionCode` e `versionName` do app que mudou em `celular/android/app/build.gradle.kts`
   (`productFlavors`: `sentinela` primeiro, `licitaforce` depois).
2. Em GitHub → Actions → **LicitaForce no celular (Android)** → **Run workflow** na `main`.
3. Os dois APKs e o `versoes.json` vão para a release fixa `celular`, marcada como pré-lançamento para não virar a
   "latest" do Windows.
   A tela do app oferece o download quando a versão instalada é mais antiga que a do site.

## Chave de assinatura (uma vez só)

O Android só instala uma atualização por cima se ela vier assinada com a **mesma chave**. A chave nunca vai
para o repositório. Fica em dois secrets do GitHub (Settings → Secrets and variables → Actions → New
repository secret):

| Secret | Conteúdo |
| --- | --- |
| `ANDROID_KEYSTORE_BASE64` | o arquivo `.jks` em base64 |
| `ANDROID_KEYSTORE_SENHA` | a senha do arquivo e da chave (alias `licitaforce`) |

Guarde uma cópia do `.jks` e da senha fora do GitHub, num cofre de senhas. Sem essa chave, as próximas versões
exigem desinstalar o app para instalar de novo.

## Compilar localmente

Com Android SDK (`platforms;android-35`) e JDK 17 ou mais novo:

```
cd celular/android && ./gradlew assembleRelease lintSentinelaRelease lintLicitaforceRelease
```

O painel é gerado no build do site (`node scripts/gerar-celular.mjs`, dentro de `npm run build`), com a chave
pública do Supabase. Os testes da lógica ficam em `celular/motor/logica.test.ts` (rodam no `vitest`).
