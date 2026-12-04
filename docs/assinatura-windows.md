# Assinatura do Pregão ao Vivo no Windows

O alerta enviado pelo usuário é um bloqueio do Avast enquanto o arquivo `old-uninstaller.exe` passa por análise. O aplicativo instalado da versão 0.2.5 está sem assinatura digital. Isso não prova uma infecção nem permite afirmar que o arquivo foi liberado.

## Publicar a próxima versão

O workflow `.github/workflows/pregao-ao-vivo.yml` assina e verifica a assinatura quando os secrets do certificado existem. Sem eles, por decisão do usuário em 04/12/2026 (sem gastar com certificado por enquanto), publica o instalador SEM assinatura e deixa um aviso na execução. As versões antigas já publicadas permanecem disponíveis.

1. Obter um certificado de assinatura de código Windows emitido para a identidade responsável pelo LicitaForce. Este fluxo usa certificado exportável em PFX; certificados em hardware ou serviços de assinatura precisam de integração específica.
2. Cadastrar no GitHub Actions os secrets `WINDOWS_CSC_LINK` (PFX codificado em base64, formato aceito por electron-builder) e `WINDOWS_CSC_KEY_PASSWORD` (senha do certificado). Nunca colocar esses valores no código ou enviar em chat.
3. Aumentar a versão em `desktop/package.json` e no lockfile, testar e enviar a tag correspondente.
4. O electron-builder assina o aplicativo e os componentes NSIS, incluindo o desinstalador. O workflow exige assinatura, verifica os executáveis gerados com Authenticode e só então publica instalador, blockmap e metadados de atualização.
5. Validar instalação, atualização e desinstalação em uma máquina Windows com Avast antes de distribuir amplamente.

A assinatura identifica o editor e protege a integridade; não garante ausência de verificações ou liberação imediata pelo antivírus. Não desativar o Avast nem cadastrar exclusões para resolver a distribuição.

## Revisão pelo Avast

Usar o [formulário oficial de revisão](https://www.avast.com/submit-a-sample), com nome da detecção, ID do alerta, descrição e arquivo afetado. O [suporte do Avast](https://support.avast.com/article/258/) explica o procedimento. A captura atual não contém ID de detecção; registrar esse dado se o antivírus o apresentar. Enviar somente o executável de distribuição, sem chaves, configurações particulares ou dados de usuários.

Referência: [assinatura no electron-builder](https://www.electron.build/docs/features/code-signing/code-signing-win/).

## Situação desta revisão

Fluxo de assinatura preparado. Certificado não fornecido/configurado nesta revisão. Nenhuma nova versão desktop sem assinatura foi publicada e nenhum arquivo foi enviado ao Avast por esta revisão.
