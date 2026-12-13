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

## Segundo plano, bateria e sino (Sentinela 1.2.7)

O sinal do celular parava com a tela apagada ("última comunicação" antiga no LicitaForce) porque o Android
encerra apps em segundo plano. A 1.2.7 junta tudo o que mantém o vigia vivo:

- **Configurar o celular** (cartão no painel do app): lista o que falta liberar e abre a tela certa do Android:
  notificações, **bateria sem restrição**, **aparecer sobre outros apps** e, nas marcas que travam apps (Xiaomi,
  Oppo, Vivo, Huawei, Samsung, Asus…), **início automático** (o Android não informa este; o cliente toca em
  "Já liberei"). O cartão some quando tudo está liberado (`Ajustes.kt`, `itensAjustes` em `celular/motor/logica.js`).
- **Despertador** (`Despertador.kt`): com o vigia ligado, um alarme que vale em economia de bateria acorda o app a
  cada 10 min. Se o serviço morreu, ele nasce de novo; se está vivo, roda o ciclo na hora (sinal de vida + leitura).
  Tirar o app dos recentes reabre o serviço em 1 min.
- **Notificação fixa** avisa quando a bateria está com restrição.
- **Sino**: com o app LicitaForce instalado, o sino chega por ele (Firebase) e o Sentinela não repete. Sem o app
  LicitaForce no celular, o Sentinela passa a mostrar os avisos do sino da pessoa (os da organização e os dela).
- O sinal de vida grava em `pav_computadores.estado.ajustes` o que está liberado (bateria, notificações, sobrepor).
- No site, o aparelho Android sem sinal mostra a dica para concluir "Configurar o celular".
- **Sem internet ao abrir (1.2.8):** o app não fica mais preso na página "Página da Web não disponível" (ex.: `net::ERR_NAME_NOT_RESOLVED`). Mostra "Sem conexão com o LicitaForce" e tenta de novo sozinho (10 s, 20 s… até 1 min, e na hora em que a internet volta). O portal sem rede recarrega em 30 s.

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

## Avisos no app LicitaForce (Firebase)

O app LicitaForce recebe os avisos da conta como notificação do Android, com o app fechado, com o som do
LicitaForce (`res/raw/licitaforce.mp3`) e no número do ícone. O caminho:

1. O app pega o token do Firebase do aparelho (`Avisos.kt`) e entrega à página (`window.LFSite.tokenPush`).
2. A página logada registra o token na conta (`src/lib/appNativo.ts` → `api/push` `inscrever-app`); ele fica em
   `push_inscricoes` com o endereço `https://licitaforce.com.br/push-app/<token>`. Ao sair da conta, sai também.
3. Todo envio de push do servidor passa por `server/pushNativo.js`: endereços do app vão pelo Firebase
   (HTTP v1), os de navegador continuam pelo Web Push. Token que morreu é apagado como inscrição morta.

Configuração (uma vez só):

1. Em https://console.firebase.google.com crie o projeto **LicitaForce** (sem Google Analytics).
2. Adicione um app **Android** com o pacote `br.com.licitaforce.app`. Baixe o `google-services.json` e copie
   para `celular/android/firebase.properties` (são dados públicos do app, podem ir para o repositório):
   ```
   app_id=<client[0].client_info.mobilesdk_app_id>
   api_key=<client[0].api_key[0].current_key>
   sender_id=<project_info.project_number>
   project_id=<project_info.project_id>
   ```
3. Configurações do projeto → **Contas de serviço** → **Gerar nova chave privada**. O JSON baixado vai inteiro
   na variável `FIREBASE_CONTA_SERVICO` da Vercel (produção). Este é secreto: nunca vai para o repositório.
4. Publique o app de novo (Actions → **LicitaForce no celular (Android)** → **Run workflow**).
