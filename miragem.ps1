# miragem.ps1 - menu do Miragem para Windows (Doom NDK na TV + espelho com audio)
$ErrorActionPreference = "Stop"
$repo = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $repo
$cli = Join-Path $repo "tools\miragem_cli.py"
function Get-Py {
  $p = Get-Command python -ErrorAction SilentlyContinue
  if ($p) { return $p.Source }
  $p = Get-Command py -ErrorAction SilentlyContinue
  if ($p) { return $p.Source }
  throw "Python 3 nao encontrado no PATH."
}
$py = Get-Py
$env:PYTHONIOENCODING = "utf-8"
function Run-Cli([string[]]$a) {
  & $py $cli @a
}
while ($true) {
  Write-Host ""
  Write-Host "==============================================" -ForegroundColor Cyan
  Write-Host "  MIRAGEM - TV Roku (192.168.18.76)" -ForegroundColor Cyan
  Write-Host "==============================================" -ForegroundColor Cyan
  Write-Host " 1 - Abrir Doom na TV (root/patch automatico)"
  Write-Host " 2 - Espelhar TV ao vivo com audio (janela + som p/ OBS)"
  Write-Host " 3 - Abrir Doom + Espelhar com audio"
  Write-Host " 4 - Status da TV (root, canal dev, Doom/manager)"
  Write-Host " 5 - Parar espelho/audio na TV"
  Write-Host " 0 - Sair"
  Write-Host ""
  $op = Read-Host "Escolha"
  switch ($op) {
    "1" { Run-Cli @("doom"); if ($LASTEXITCODE -ne 0) { Write-Host "Falhou." -ForegroundColor Red }; Read-Host "Enter para voltar" | Out-Null }
    "2" { Run-Cli @("mirror") }
    "3" { $ok = (Run-Cli @("doom")); if ($LASTEXITCODE -eq 0) { Start-Sleep -Milliseconds 800; Run-Cli @("mirror") } else { Read-Host "Enter" | Out-Null } }
    "4" { Run-Cli @("status"); Read-Host "Enter para voltar" | Out-Null }
    "5" { Run-Cli @("stop"); Read-Host "Enter para voltar" | Out-Null }
    "0" { break }
    default { Write-Host "Opcao invalida." -ForegroundColor Yellow; Start-Sleep -Milliseconds 600 }
  }
}
