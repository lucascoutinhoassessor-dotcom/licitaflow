# Máquina de lances (app instalável) — plano

Versão 1 · 23/11/2026 · Status: **plano, nada construído ainda**

## 1. Ideia em uma frase

Um programa que o cliente **instala no computador dele**. Ele entra com a conta do LicitaForce, abre a tela do portal, **faz o login e resolve o captcha com as próprias mãos**. A partir daí o programa acompanha a disputa e dá os lances que o cliente configurou no LicitaForce, sem nunca passar do preço-limite de cada item.

## 2. Por que tem que ser instalado na máquina do cliente

- A sessão do portal (login gov.br no Compras.gov) nasce no computador do cliente. O lance sai de lá, com o IP e a sessão dele, como se ele estivesse clicando.
- Não guardamos senha gov.br nem sessão de portal nos nossos servidores. Se vazar algo, vaza do computador do cliente, não de uma base com todos os clientes.
- Não ocupa nenhuma função da Vercel, que já está no limite de 12. O programa fala direto com o Supabase, com as mesmas regras de acesso (RLS) do site.
- É o mesmo modelo do concorrente (SIGA Client, um app Electron). Usamos só como referência de arquitetura: **não copiamos código deles**.

## 3. Regras que não mudam

1. **Login e captcha são sempre do usuário.** O programa abre a página oficial e espera. Não preenche senha, não lê o campo de senha e não resolve captcha (nem por serviço externo).
2. **Captcha no meio da disputa:** o programa para de dar lances, toca o aviso e manda push. O usuário resolve, e o programa continua.
3. **Nunca abaixo do preço-limite** (`itens.preco_limite_unit`, que o LicitaForce já calcula pelo custo e pela margem mínima). Sem preço-limite, o item não entra no automático.
4. **Respeitar as regras do portal:** intervalo mínimo entre lances (no Compras.gov, hoje 20 s entre os lances do próprio licitante e 3 s em relação ao melhor lance; conferir na fase 0) e limite de requisições (o portal responde 429 a quem pede demais).
5. **Botão de parar sempre à vista**, no programa e no site. Parar vale na hora.
6. Tudo que o programa faz fica registrado (lance enviado, recusado, posição, avisos), para o cliente conferir depois.

## 4. Como funciona

```
 Computador do cliente                                  Nuvem
┌───────────────────────────────────────┐         ┌──────────────────────┐
│ Máquina de lances (Electron)          │         │ Supabase             │
│                                       │ itens,  │  itens / estratégias │
│  Janela do portal  ← usuário loga     │ estraté-│  lances_disputa      │
│  (sessão separada, só do portal)      │ gias  ⇄ │  (realtime)          │
│                                       │ lances  └──────────┬───────────┘
│  Motor de lances (processo principal) │                    │
│   lê a sala de disputa, decide,       │         ┌──────────▼───────────┐
│   envia o lance com a sessão do user  │         │ Site LicitaForce     │
└───────────────┬───────────────────────┘         │ configura e assiste  │
                │                                 │ a disputa ao vivo    │
                ▼                                 └──────────────────────┘
          Compras.gov (e depois outros portais)
```

- **Login no LicitaForce:** a mesma conta do site (Supabase Auth). O token fica guardado com a criptografia do Windows (`safeStorage` do Electron).
- **Janela do portal:** uma `BrowserWindow` com partição de sessão própria (`persist:portal-comprasnet`). O programa percebe que o usuário logou pelo endereço e pelos cookies da sessão. A senha nunca passa pelo programa.
- **Motor:** roda no processo principal. Usa as mesmas chamadas que a sala de disputa do portal faz, com a sessão do usuário. Cada portal vira um "conector" com a mesma interface (`entrar`, `lerSala`, `enviarLance`), para que outros portais entrem depois sem mexer no motor.
- **Site:** na tela do processo, uma aba "Disputa" para configurar a estratégia de cada item e assistir aos lances ao vivo (Supabase Realtime).

### Estratégia por item (configurada no site)

| Campo | O que é |
|---|---|
| Lance mínimo | Vem do preço-limite do item; o cliente pode subir, nunca descer |
| Decremento | Quanto baixar a cada lance: em R$ ou em % |
| Modo | **Assistido** (sugere e o usuário confirma com um clique) · **Cobrir o melhor** · **Só no fim** (aleatório/prorrogação) |
| Ligado | Liga ou desliga o item na disputa |

## 5. Banco de dados (migração antes do código)

- `estrategias_lance`: item, organização, lance mínimo, decremento (valor ou %), modo, ligado.
- `lances_disputa`: item, horário, valor, situação (enviado, aceito, recusado, superado), posição, mensagem do portal.
- `maquinas_lances`: cada computador pareado (nome, versão, último sinal de vida), para o site mostrar "máquina conectada".
- RLS pela organização, igual às outras tabelas. Realtime ligado em `lances_disputa`.
- Módulo novo `maquina-lances` nasce **oculto** até o master liberar (padrão dos módulos).

## 6. Instalação e atualização

- **Windows primeiro** (é o que os clientes usam). Instalador `.exe` feito com electron-builder (NSIS), instala sem pedir senha de administrador.
- Botão **"Baixar máquina de lances"** no site, na tela de Disputa.
- **Atualização automática** (`electron-updater`) a partir de GitHub Releases ou do Storage do Supabase. Na disputa, nunca atualiza no meio; espera terminar.
- **Certificado de assinatura de código:** sem ele, o Windows mostra o aviso "o Windows protegeu o computador" (SmartScreen) na instalação. Custa por ano; decidir antes de lançar para clientes.
- Código em `desktop/` neste repositório, com o próprio `package.json`, fora do build da Vercel. Reaproveita os tipos e as contas de preço de `src/lib`.

## 7. Fases

| Fase | Entrega | Pronto quando |
|---|---|---|
| 0. Descoberta | Mapear as chamadas da sala de disputa do Compras.gov no **ambiente de treinamento** (`treinamento.comprasnet.gov.br`), com o usuário logado na mão; confirmar intervalos e limites | Documento com as chamadas e as regras: [fase 0](maquina-de-lances-fase0.md) (23/11/2026; falta ver uma disputa ao vivo) |
| 1. Esqueleto | Instalador, login LicitaForce, janela do portal, detectar login, sinal de vida no site | Cliente instala, loga e o site mostra "máquina conectada" |
| 2. Acompanhar | Ler a sala ao vivo: melhor lance, posição, fase, mensagens do pregoeiro; aviso com som e push | Disputa de treinamento aparece no site em tempo real |
| 3. Assistido | Sugere o próximo lance dentro da estratégia; usuário confirma com um clique | Lances de treinamento enviados com confirmação |
| 4. Automático | Modos "cobrir o melhor" e "só no fim", com todas as travas da seção 3 | Disputa inteira de treinamento sem erro e sem passar do limite |
| 5. Outros portais | BLL, Licitanet, Portal de Compras Públicas, com o mesmo motor | Um conector por portal |

Cada fase só começa depois que a anterior foi testada no ambiente de treinamento. Disputa real só a partir da fase 3, com um cliente piloto.

## 8. Decisões em aberto

- Certificado de assinatura (custo anual) e o nome que aparece como editor no Windows.
- Onde publicar as atualizações: GitHub Releases ou Supabase Storage.
- Se terá versão para Mac (não está nos planos da fase 1).
- Em qual plano de assinatura a máquina de lances entra.
- Termos de uso: o cliente é responsável pelos lances que configura; revisar com o jurídico antes do piloto.
