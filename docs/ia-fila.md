# Fila de IAs dos agentes (19/12/2026)

Master → IA dos agentes → "Fila de IAs (gratuitas)". Várias chaves em ordem; os agentes (Leitor, Jurídico, Cotador,
Fornecedores, engajamento e planejamento) usam a primeira e passam para a próxima quando ela falha.

- **Serviços:** Gemini (Google AI Studio, API nativa), OpenRouter, NVIDIA, Groq, Z.ai (GLM), Cerebras, Mistral e
  "outro" compatível com OpenAI (`/v1/chat/completions`, só https público: 127.0.0.1 e redes internas são recusados).
- **Troca automática:** limite do dia (429), fora do ar (5xx), chave recusada, demora, resposta vazia, cortada ou
  fora do JSON pedido. Erro de programação não é engolido.
- **Arquivos:** PDF escaneado e imagem só vão ao Gemini da fila; os outros serviços são pulados nesses pedidos.
- **Pesquisa na internet (Fornecedores):** usa o primeiro Gemini da fila, começando no `gemini-2.5-flash`
  (pesquisa grátis no AI Studio: 500/dia na chave gratuita; o Gemini 3 não pesquisa no plano gratuito).
  O mesmo vale para a conexão Gemini comum dos agentes.
- **Gemini por cliente:** o Gemini da fila respeita `ia_gemini_liberado`; sem a liberação, o cliente usa as outras IAs.
- **Guardado:** a lista inteira (com as chaves) cifrada em `ia_chaves_agentes.cifrada` (provedor `fila`); `modelos`
  guarda `servico|modelo` na ordem e `final` os 4 últimos caracteres de cada chave. Só para os agentes
  (o assistente dos clientes e a "Minha IA" não aceitam a fila).
- **Ativar:** testa cada IA com um pedido mínimo; só ativa se ao menos uma responder; desativa a conexão anterior.
- Migração `20261219120000_ia_fila_agentes.sql` (só amplia a regra do provedor). Testes: `server/iaFila.test.ts`.
