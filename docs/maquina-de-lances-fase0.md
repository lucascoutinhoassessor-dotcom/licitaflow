# Máquina de lances — fase 0: o que o Compras.gov faz na disputa

23/11/2026 · Ambiente de **treinamento** (`treinamento.comprasnet.gov.br` → `tre-cnetmobile.estaleiro.serpro.gov.br`), com o Lucas logado à mão como fornecedor de teste. Nada foi enviado: só observamos as chamadas da página e lemos o código público dela (Angular 21). Complementa o [plano](maquina-de-lances.md).

## 1. Resumo

- O login termina com um **token JWT** (`accessToken` + `refreshToken`) guardado no `sessionStorage` da página. Toda chamada leva `Authorization: Bearer <accessToken>`, e a página renova sozinha quando ele vence.
- A disputa ao vivo chega por **WebSocket (STOMP)**, não só por consulta repetida.
- **Enviar lance não pede captcha.** O captcha (hCaptcha invisível) só é pedido nas **listagens** (compras, itens aguardando, encerrados) e no chat.
- As travas de valor ficam no próprio item (variação mínima entre lances) e no servidor. A página só pede confirmação nos lances abaixo de 50%.

## 2. Login e sessão

| O quê | Como |
|---|---|
| Entrada | `treinamento.comprasnet.gov.br/seguro/loginPortal.asp` → perfil Fornecedor → login/senha ou gov.br |
| Passagem para o app novo | `comprasnet-web/seguro/fornecedor/compras?compras-id=<uuid>` |
| Troca pelo token | `GET comprasnet-usuario/api/v2/sessao/fornecedor/usuario/token/<uuid>` |
| Onde fica | `sessionStorage.accessToken` / `sessionStorage.refreshToken` (some ao fechar a janela) |
| Uso | Cabeçalho `Authorization: Bearer …` (interceptador da página) |

**Para a máquina:** a janela do portal no Electron é onde o usuário loga. O programa percebe o login quando aparece o `accessToken` naquela janela. O token continua dentro da janela do portal e não vai para o Supabase.

## 3. Captcha

- `GET comprasnet-fase-externa/api/v1/captcha/configuracao` → `hcaptchaHabilitado: true` (reCAPTCHA desligado).
- A página carrega o hCaptcha em modo invisível e chama `hcaptcha.execute()` antes de algumas consultas. O token vai na URL (`?captcha=…`) em:
  - `fase-externa/v1/compras/participacoes`, `…/itens/em-selecao-fornecedores`, `…/itens/aguardando-disputa`, `disputa/…/itens/disputa-encerrada`, `fase-externa/v1/compras/em-disputa`
  - `comprasnet-mensagem/api/v2/chat/{compra}/itens/{n}`
- **Não pedem captcha:** `disputa/v1/compras/{compra}/itens/em-disputa`, `…/em-disputa/atualizacoes`, `…/valores-disputa`, `POST …/lances`.

**Para a máquina:** as listagens que pedem captcha são feitas pela própria página do portal, na janela onde o usuário está. Se o hCaptcha pedir desafio visível, quem resolve é o usuário. O motor de lances só usa as chamadas sem captcha.

## 4. Chamadas da disputa (base `…/comprasnet-disputa/api`)

| Para quê | Chamada |
|---|---|
| Hora oficial (sincronizar relógio) | `GET /v1/datahorabrasilia` |
| Tabelas de situação | `GET /v1/enums` |
| Itens em disputa | `GET /v1/compras/{compra}/itens/em-disputa` |
| Atualizações dos itens | `GET /v1/compras/{compra}/itens/em-disputa/atualizacoes` |
| Itens de um grupo | `GET /v1/compras/{compra}/itens/em-disputa/{grupo}/itens-grupo` |
| Melhor valor / valores | `GET /v1/compras/{compra}/itens/{n}/valores-disputa` |
| Histórico de lances | `GET /v1/compras/{compra}/itens/{n}/lances` e `…/lances/por-participante` |
| **Enviar lance** | `POST /v1/compras/{compra}/itens/{n}/lances` com `{ "valorInformado": <valor>, "faseItem": "<fase>" }` |
| Excluir o próprio lance | `DELETE /v1/compras/{compra}/itens/{n}/lances/{id}` (até 15 s depois, com limite de exclusões por item) |
| Desistir do desempate | `PUT /v1/compras/{compra}/itens/{n}/lances/desistencia-desempate` |

`{compra}` é a chave de 17 dígitos: UASG (6) + modalidade (2) + número (5) + ano (4). Por exemplo, `15841906000012022`.

### Ao vivo (WebSocket)

- `wss://tre-cnetmobile.estaleiro.serpro.gov.br/comprasnet-websocket/socket/websocket` (STOMP, `Authorization` no `CONNECT`, batimento a cada 20 s).
- Tópico do fornecedor: `/topic/disputa/fornec/{compra}/{identificação do fornecedor no token}`.

## 5. Regras que a página mostra

- **Variação mínima entre lances** é configurada por item (`tipoVariacaoMinimaEntreLances`: em valor ou em %, e `variacaoMinimaEntreLances`). Pode ser "não há intervalo mínimo".
- Confirmação extra quando o lance fica **abaixo de 50%** do lance anterior ou do valor estimado.
- Lance pode ser excluído só nos **15 s** seguintes, com número máximo de exclusões por item.
- Fases do item: aberta, fechada ("lance único"), desempate (ME/EPP), encerramento aleatório e 2 minutos finais (filtros 4 e 5 em `FiltroDisputaItemEnum`).
- O tempo mínimo entre lances (20 s entre os próprios e 3 s em relação ao melhor) **não está no código da página**: é aplicado no servidor. Falta ver a mensagem de recusa numa disputa ao vivo.

## 6. O que ainda falta ver (precisa de disputa ao vivo)

O treinamento não tinha disputa aberta na hora (madrugada). Há três jeitos de testar:
1. Achar no treinamento um pregão em disputa no horário comercial, em "Todas as compras" → Disputa.
2. Usar um perfil **Governo** de treinamento para abrir uma disputa e participar como fornecedor.
3. Acompanhar uma disputa real só lendo, sem dar lance.

O que conferir:
- O formato exato das mensagens do WebSocket (lance novo, posição, encerramento aleatório).
- A resposta do servidor a um lance fora das regras (intervalo de tempo e variação mínima).
- Se o `em-disputa/atualizacoes` responde 429 quando chamado rápido demais. Com o WebSocket, não precisamos consultar repetidamente.
- Os valores de `faseItem` em cada fase.

## 7. Decisões para a fase 1

- O motor roda **dentro da janela do portal** (script de pré-carregamento do Electron), usando o token que já está ali. Assim nenhuma senha nem token sai da janela, e o captcha das listagens continua com a página e o usuário.
- Ler a sala pelo WebSocket. Consultar `em-disputa/atualizacoes` só para reconectar.
- Validar antes de enviar: preço-limite do LicitaForce, variação mínima do item e o tempo desde o último lance.
- Não implementar exclusão automática de lance.
