# Ajustes do instalador do Pregão ao Vivo (o electron-builder inclui este arquivo sozinho: build/installer.nsh).
#
# Problema: na atualização automática, o instalador novo roda o desinstalador da versão antiga e, se algum
# arquivo da pasta do programa ainda estiver em uso (o programa demorando a fechar, um processo filho ou o
# antivírus examinando a pasta), o desinstalador desiste com o código 2 e o instalador abria a caixa
# "Failed to uninstall old application files ... : 2" com um OK e parava ali: a versão nova não entrava e o
# programa não voltava sozinho.
#
# Agora:
#  1. antes de mexer nos arquivos, fecha à força qualquer processo que esteja rodando de dentro da pasta do
#     programa (não só o .exe principal, que é o único que o instalador padrão procura);
#  2. se a desinstalação da versão antiga falhar mesmo assim, fecha de novo, espera e tenta mais 3 vezes;
#  3. se ainda falhar, segue sem caixa de mensagem: a instalação grava os arquivos novos por cima dos antigos
#     (a cópia do instalador já tenta de novo sozinha e, no fim, sobrescreve) e o programa abre na versão nova.

# Ao definir customCheckAppRunning, o electron-builder deixa de incluir a biblioteca do ${GetProcessInfo} que a
# checagem padrão (_CHECK_APP_RUNNING, usada abaixo) precisa, nem declara a variável $pid: os dois vêm daqui.
!include "getProcessInfo.nsh"
Var pid

!macro lfFecharProcessosDaPasta
  # A pasta e o processo atual vão por variável de ambiente: nada de aspas montadas na linha de comando
  # (uma pasta com apóstrofo quebraria o comando). O próprio processo fica de fora porque o desinstalador
  # pode estar rodando de dentro da pasta.
  System::Call 'kernel32::GetCurrentProcessId() i .r9'
  System::Call 'kernel32::SetEnvironmentVariable(t "LF_PASTA", t "$INSTDIR")'
  System::Call 'kernel32::SetEnvironmentVariable(t "LF_PID", t "$9")'
  ${if} "$INSTDIR" != ""
    nsExec::Exec `"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -Command "$$p = [IO.Path]::GetFullPath($$env:LF_PASTA).TrimEnd('\') + '\'; Get-Process | Where-Object { $$_.Id -ne [int]$$env:LF_PID -and $$_.Path -and $$_.Path.StartsWith($$p, [StringComparison]::OrdinalIgnoreCase) } | Stop-Process -Force -ErrorAction SilentlyContinue"`
    Pop $9
  ${endif}
!macroend

!macro customCheckAppRunning
  !insertmacro _CHECK_APP_RUNNING
  !insertmacro lfFecharProcessosDaPasta
  # Dá tempo ao Windows de soltar os arquivos dos processos fechados.
  Sleep 1500
!macroend

# Substitui a conferência padrão do resultado da desinstalação da versão antiga (que abria a caixa com OK e
# encerrava o instalador). Aqui $R0 é o código de saída do desinstalador antigo.
!macro lfConferirDesinstalacao
  # Sem rótulos: o electron-builder põe as duas conferências (usuário e máquina) na mesma função.
  ${if} ${Errors}
    # O desinstalador antigo nem abriu (não existe mais): segue com a instalação, como o padrão.
    ClearErrors
  ${else}
    StrCpy $R6 0
    ${DoWhile} $R0 != 0
      IntOp $R6 $R6 + 1
      ${if} $R6 > 3
        DetailPrint `A versão antiga não saiu por inteiro (código $R0); os arquivos novos vão por cima.`
        ${Break}
      ${endif}
      DetailPrint `Arquivos da versão antiga em uso (código $R0); fechando e tentando de novo.`
      !insertmacro lfFecharProcessosDaPasta
      Sleep 3000
      ClearErrors
      # $uninstallerFileNameTemp e $installationDir do electron-builder só são declarados mais abaixo no arquivo
      # dele (dentro de uninstallOldVersion), então aqui não existem: usa o mesmo caminho fixo da cópia do
      # desinstalador antigo e a pasta do programa ($INSTDIR). $0 ainda tem os parâmetros montados por ele.
      ExecWait '"$PLUGINSDIR\old-uninstaller.exe" /S /KEEP_APP_DATA $0 _?=$INSTDIR' $R0
      ${if} ${Errors}
        ${Break}
      ${endif}
    ${Loop}
    ClearErrors
  ${endif}
!macroend

!macro customUnInstallCheck
  !insertmacro lfConferirDesinstalacao
!macroend

!macro customUnInstallCheckCurrentUser
  !insertmacro lfConferirDesinstalacao
!macroend
