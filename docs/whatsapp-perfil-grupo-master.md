# Perfil do grupo existente no WhatsApp

Mantém o cadastro **Master → WhatsApp e grupos → Grupos por empresa**. A ação nova `wpp_perfil_grupo` passa pela checagem Master já existente em `/api/push`. Não chama criação de grupo, convites, participantes, envio de mensagem ou ajuste do webhook. O grupo precisa corresponder ao vínculo salvo da empresa; o identificador do browser é apenas uma guarda contra edição em tela antiga. Para edição, a empresa, o grupo e a conexão precisam estar habilitados.

- Nome, descrição e logo alteram o perfil no WhatsApp, um campo por ação. PNG/JPEG enviado como base64, até 256 KB; URLs são rejeitadas. Não é remoção de logo.
- Nome só é espelhado no cadastro após resposta afirmativa da Evolution para o mesmo vínculo. Se a atualização do espelho não for confirmada, o WhatsApp já confirmou e a interface diz que o cadastro local ainda não acompanhou. A descrição e a presença de logo são lidas da Evolution, não armazenadas em coluna nova.
- Em timeout ou confirmação ausente, a interface não tenta novamente por conta própria: recarregue o perfil e confira antes de repetir. Permissão de editar no WhatsApp depende da conta conectada e das regras daquele grupo, verificáveis apenas no ambiente real.
- Referência da versão configurada: [rotas Evolution 2.3.8](https://github.com/evolution-foundation/evolution-api/blob/2.3.8/src/api/routes/group.router.ts), [validação de groupJid](https://github.com/evolution-foundation/evolution-api/blob/2.3.8/src/api/abstract/abstract.router.ts) e [adaptador Baileys](https://github.com/evolution-foundation/evolution-api/blob/2.3.8/src/api/integrations/channel/whatsapp/whatsapp.baileys.service.ts).

## Preferências locais por plano

Configuração atual tem nome de novos grupos e mensagem inicial globais em `whatsapp_config`; `whatsapp_grupos` não guarda conteúdo por plano ou por grupo. A fila atual recebe texto pronto de fontes distintas e não traz as categorias/acesso verificado por grupo necessários para classificar com segurança. O resolvedor isolado `resolverPreferenciasConteudoWhatsapp` comprova herança do plano, ajuste por grupo dentro da política e lista vazia como desativação explícita. Não foi ligado ao agendador, não classifica texto já enfileirado nem muda o comportamento da Consultora ou do piloto. A persistência e o consumo dessas preferências pedem contrato próprio autorizado; nenhum controle de salvar preferências sem efeito é apresentado.

## Montagem após o piloto

O componente novo `EditorPerfilGrupoWhatsapp` já chama a rota autenticada. No painel existente, montá-lo em cada linha de grupo criado, conectado e não suspenso, com `key` por empresa+grupo, reaproveitando `aoMudar` após editar o nome. Esta revisão reaplica somente o ponto de montagem sobre o candidato do piloto, sem tocar a branch anterior. Não publicar antes do piloto. Grupos fora do cadastro existente não são descobertos nem criados por esse editor.

Fixtures validam o handler real com Evolution/Supabase falsos. Nenhuma operação em grupo real autorizada ou executada durante o desenvolvimento.
