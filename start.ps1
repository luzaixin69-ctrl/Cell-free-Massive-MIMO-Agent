$ErrorActionPreference = 'Stop'
$projectRoot = $PSScriptRoot
$nodePath = Join-Path $projectRoot 'tools\node-v22.24.0-win-x64\node.exe'
if (!(Test-Path -LiteralPath $nodePath)) { $nodePath = (Get-Command node -ErrorAction Stop).Source }
if (!$env:CODEX_BIN) {
  $codexProcess = Get-Process -Name codex -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path.EndsWith('codex.exe') } | Select-Object -First 1
  if ($codexProcess) { $env:CODEX_BIN = $codexProcess.Path }
}
if (!(Test-Path -LiteralPath (Join-Path $projectRoot 'dist\index.html'))) { throw 'Run npm run build first. See README.' }
$pidFile = Join-Path $projectRoot 'data\server.pid'
if (Test-Path -LiteralPath $pidFile) {
  $previousPid = [int](Get-Content -LiteralPath $pidFile)
  $runningProcess = Get-Process -Id $previousPid -ErrorAction SilentlyContinue
  if ($runningProcess) { Write-Output 'Service process is running: http://127.0.0.1:4318 . Use stop.ps1 to stop it.'; exit }
}
New-Item -ItemType Directory -Path (Join-Path $projectRoot 'data') -Force | Out-Null
$process = Start-Process -FilePath $nodePath -ArgumentList '--import tsx server/index.ts' -WorkingDirectory $projectRoot -WindowStyle Hidden -RedirectStandardOutput (Join-Path $projectRoot 'data\server.log') -RedirectStandardError (Join-Path $projectRoot 'data\server-error.log') -PassThru
Set-Content -LiteralPath $pidFile -Value $process.Id
Write-Output "Service started in background, PID $($process.Id): http://127.0.0.1:4318"
