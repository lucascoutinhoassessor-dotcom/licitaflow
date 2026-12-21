# Política pura de prioridade de IA (candidato inativo)

`node --test scripts/test-ia-prioridade-politica.mjs` (somente fixtures offline).
Nenhum chamador no runtime. Nenhum ajuste de deploy, filas, chaves ativas, planos, tabelas ou clientes. O módulo não envia requisições, não usa segredos, não registra nem gera conteúdo. Não substitui autorização, reserva de cota, transporte ou controles do Master.

Contrato proposto:
- Backend confiável, nunca o cliente, compõe escopo e autorização de org, empresa, função, plano e destino. Uma consulta estruturada sem IA retorna `no_ai`; flag ausente/desligada retorna `legacy` para os demais pedidos.
- Usar referências opacas a credenciais existentes, com informações validadas de acesso, modelo, capacidades e elegibilidade dos dados, escopadas ao destino e à empresa quando privada. Sem copiar chaves. Catálogo de modelos não prova OCR, pesquisa, gratuidade, permissões nem quota. Informações ausentes, vencidas ou ambíguas bloqueiam o candidato. Só avaliar depois de um gate autoritativo atual.
- Primário saudável sempre vence. Fallback explicitamente aprovado, separado por credencial/grupo de quota e, em 503, por provedor. Sem fallback em erros de autenticação, falha ambígua, cobrança incerta, timeout ou incompatibilidade. Códigos 429/503 sozinhos não provam rejeição anterior a execução ou ausência de cobrança. O transporte real atual não fornece essas garantias para todos os fluxos; não deduzir de mensagens ou exceções.
- Sinais de cooldown precisam vir de estado confiável e escopado, com janela limitada e Retry-After interpretado por eventual adaptador. A função não grava o cooldown e não desativa o primário. Fim da janela volta a considerar o primário antes das alternativas.
- Resultado `candidate` não reserva cota: eventual adaptador teria que atomizar reserva por plano/org/empresa, destino e grupo provedor/projeto, garantir no máximo um fallback e idempotência mesmo em concorrência. A arquitetura atual não certifica essa integração. Nenhuma proposta de mudança de schema, ativação, ou fallback compartilhando dados entre clientes.
