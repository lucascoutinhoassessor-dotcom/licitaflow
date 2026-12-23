# Atualiza a ponte do WhatsApp no PC, espera um "Oi" no grupo e diz onde parou. Somente ASCII.
& {
  $ErrorActionPreference = 'Stop'
  $pasta = "$env:USERPROFILE\licitaforce-whatsapp"
  $hash = '5ded5c549f35205825b33f9b45954993b1907800111490ccf8da615ea21f0d0a'
  $url = 'https://raw.githubusercontent.com/lucascoutinhoassessor-dotcom/licitaflow/cae7554d81cbde42685ac131a766c1d3f24a7348/scripts/consultora-docker.mjs'
  if (!(Test-Path "$pasta\.env.consultora") -or !(Test-Path "$pasta\consultora.mjs")) { Write-Host 'PAROU: nao achei os arquivos da ponte.'; return }
  Set-Location $pasta
  $antes = docker compose ps -q consultora
  if ($LASTEXITCODE -ne 0 -or !$antes) { Write-Host 'PAROU: abra o Docker Desktop, espere ele iniciar e tente de novo.'; return }
  [Net.ServicePointManager]::SecurityProtocol = 'Tls12'
  Invoke-WebRequest -UseBasicParsing $url -OutFile "$pasta\consultora.novo"
  if ((Get-FileHash "$pasta\consultora.novo").Hash -ne $hash) { Write-Host 'PAROU, nada mudou: o arquivo baixado nao confere.'; return }
  $cfg = [IO.File]::ReadAllText("$pasta\.env.consultora")
  $copia = "$pasta\copia-" + (Get-Date -Format 'yyyyMMdd-HHmmss')
  New-Item -ItemType Directory $copia | Out-Null
  Copy-Item "$pasta\consultora.mjs","$pasta\.env.consultora" $copia
  $linhas = @($cfg -split '\r?\n' | Where-Object { $_ -and $_ -notmatch '^LF_PONTE_CENTRAL_(CONVERSA|PROPRIO)=' }) + 'LF_PONTE_CENTRAL_CONVERSA=1' + 'LF_PONTE_CENTRAL_PROPRIO=1'
  [IO.File]::WriteAllText("$pasta\.env.consultora", ($linhas -join "`n") + "`n")
  Copy-Item "$pasta\consultora.novo" "$pasta\consultora.mjs" -Force
  docker compose up -d --no-deps --force-recreate consultora
  $ok = $false
  if ($LASTEXITCODE -eq 0) {
    Write-Host 'Atualizando, pode levar 2 minutos...'
    foreach ($i in 1..30) {
      Start-Sleep 5
      $id = docker compose ps -q consultora
      if ($id -and (docker inspect -f '{{.State.Health.Status}}' $id) -eq 'healthy') { $ok = $true; break }
    }
  }
  if (!$ok) {
    docker compose logs --tail 15 consultora
    Copy-Item "$copia\consultora.mjs","$copia\.env.consultora" $pasta -Force
    docker compose up -d --no-deps --force-recreate consultora
    Write-Host 'RESULTADO: nao atualizou. Voltei para a versao anterior.' -ForegroundColor Yellow
    return
  }
  Write-Host ''
  Write-Host '>>> AGORA mande  Oi  no grupo, digitando no CELULAR. Estou escutando por 4 minutos... <<<' -ForegroundColor Cyan
  $etapas = @()
  foreach ($i in 1..80) {
    Start-Sleep 3
    $etapas = @(docker compose logs --no-log-prefix consultora | ForEach-Object { if ("$_" -match 'Central WhatsApp: (.+)$') { $Matches[1].Trim() } })
    $fim = @($etapas | Where-Object { $_ -ne 'recebida' -and $_ -notlike 'ignorada_automatica*' })
    if ($fim.Count) { break }
  }
  if ($etapas -contains 'respondida') { Write-Host 'RESULTADO: FUNCIONOU. O assistente recebeu e respondeu no grupo.' -ForegroundColor Green; return }
  if ($etapas.Count) { $r = "chegou, mas parou em: $(@($etapas | Select-Object -Unique) -join ', ')" }
  else {
    $e = @(docker compose logs --since 10m evolution)
    $r = "nenhuma mensagem chegou na ponte. Evolution: $($e.Count) linhas, $(@($e | Select-String 'decrypt|Bad MAC|No session').Count) ao abrir mensagem, $(@($e | Select-String 'webhook|ECONNREFUSED|ENOTFOUND').Count) ao avisar a ponte"
  }
  Write-Host "RESULTADO: $r" -ForegroundColor Yellow
}
