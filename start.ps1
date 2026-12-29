param([switch]$Foreground, [switch]$OpenBrowser)
$ErrorActionPreference = 'Stop'
$projectRoot = [IO.Path]::GetFullPath($PSScriptRoot)
$dataPath = Join-Path $projectRoot 'data'
New-Item -ItemType Directory -Path $dataPath -Force | Out-Null
$errorPath = Join-Path $dataPath 'startup-error.log'
$healthUrl = 'http://127.0.0.1:4318/api/health'
function Get-LocalHealth { try { Invoke-RestMethod -Uri $healthUrl -TimeoutSec 2 -ErrorAction Stop } catch { $null } }
function Assert-ServiceIdentity($health) {
  if ($health.service -ne 'cell-free-agent-ide' -or $health.root -ne $projectRoot) { throw 'Port 4318 is occupied by a different service or checkout. No process was stopped.' }
  $identity = Get-CimInstance Win32_Process -Filter "ProcessId = $($health.pid)"
  $entryPath = Join-Path $projectRoot 'server\index.ts'
  if (!$identity -or !$identity.CommandLine -or $identity.CommandLine.IndexOf($entryPath, [StringComparison]::OrdinalIgnoreCase) -lt 0) { throw 'HTTP health responded, but process identity does not match this project. No process was stopped.' }
  $listener = Get-NetTCPConnection -LocalPort 4318 -State Listen -ErrorAction Stop | Where-Object { $_.LocalAddress -eq '127.0.0.1' -and $_.OwningProcess -eq $health.pid }
  if (!$listener) { throw 'Service HTTP identity and loopback listener do not match.' }
}
try {
  $health = Get-LocalHealth
  if ($health) {
    Assert-ServiceIdentity $health
    Write-Output "Already healthy: http://127.0.0.1:4318 (PID $($health.pid))"
    if ($OpenBrowser) { Start-Process 'http://127.0.0.1:4318' }
    exit 0
  }
  $occupied = Get-NetTCPConnection -LocalPort 4318 -State Listen -ErrorAction SilentlyContinue
  if ($occupied) { throw 'Port 4318 is occupied but this project health endpoint is not responding. Inspect status.ps1; no process was stopped.' }
  $nodeCandidates = @($env:RESEARCH_NODE, (Join-Path $projectRoot 'tools\node-v22.24.0-win-x64\node.exe'), (Join-Path (Split-Path $projectRoot -Parent) 'tools\node-v22.24.0-win-x64\node.exe'))
  $nodePath = $nodeCandidates | Where-Object { $_ -and (Test-Path -LiteralPath $_ -PathType Leaf) } | Select-Object -First 1
  if (!$nodePath) { $nodeCommand = Get-Command node -ErrorAction SilentlyContinue; if ($nodeCommand) { $nodePath = $nodeCommand.Source } }
  if (!$nodePath) { throw 'Node.js not found. Install Node.js 22.12+ or set RESEARCH_NODE to its node.exe path.' }
  $nodePath = [IO.Path]::GetFullPath($nodePath)
  if (!(Test-Path -LiteralPath (Join-Path $projectRoot 'node_modules\tsx\package.json'))) { throw 'Dependencies missing. Run npm.cmd ci in this project before starting.' }
  if (!(Test-Path -LiteralPath (Join-Path $projectRoot 'dist\index.html'))) { throw 'Production build missing. Run npm.cmd run build before starting.' }
  if (!$env:CODEX_BIN) {
    $codexProcess = Get-Process -Name codex -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path.EndsWith('codex.exe') } | Select-Object -First 1
    if ($codexProcess) { $env:CODEX_BIN = $codexProcess.Path }
  }
  $entryPath = Join-Path $projectRoot 'server\index.ts'
  if ($Foreground) {
    Write-Output 'Running in foreground. Keep this Orca --keep-open terminal open; do not close its tab.'
    Set-Location -LiteralPath $projectRoot
    & $nodePath --import tsx $entryPath 2>&1 | Tee-Object -FilePath (Join-Path $dataPath 'server.log')
    if ($LASTEXITCODE -ne 0) { throw "Server exited with code $LASTEXITCODE. See data/server.log." }
    exit 0
  }
  $serverProcess = Start-Process -FilePath $nodePath -ArgumentList @('--import', 'tsx', ('"' + $entryPath + '"')) -WorkingDirectory $projectRoot -WindowStyle Hidden -RedirectStandardOutput (Join-Path $dataPath 'server.log') -RedirectStandardError (Join-Path $dataPath 'server-error.log') -PassThru
  $deadline = [DateTime]::UtcNow.AddSeconds(20)
  do {
    $serverProcess.Refresh()
    if ($serverProcess.HasExited) { $failureLog = Get-Content -LiteralPath (Join-Path $dataPath 'server-error.log') -Raw -ErrorAction SilentlyContinue; throw "Server exited before healthy (code $($serverProcess.ExitCode)). $failureLog" }
    $health = Get-LocalHealth
    if ($health) { Assert-ServiceIdentity $health; if ($health.pid -ne $serverProcess.Id) { throw 'The healthy listener belongs to a different process than the launched server.' }; break }
    Start-Sleep -Milliseconds 250
  } while ([DateTime]::UtcNow -lt $deadline)
  if (!$health) { throw 'Server did not become healthy within 20 seconds. Inspect data/server-error.log and status.ps1; no healthy service was claimed.' }
  if (Test-Path -LiteralPath $errorPath) { Remove-Item -LiteralPath $errorPath }
  Write-Output "HTTP and loopback listener verified: http://127.0.0.1:4318 (PID $($health.pid))"
  if ($OpenBrowser) { Start-Process 'http://127.0.0.1:4318' }
} catch {
  $message = $_.Exception.Message
  [IO.File]::WriteAllText($errorPath, ([DateTime]::UtcNow.ToString('o') + "`r`n" + $message + "`r`n"), [Text.UTF8Encoding]::new($false))
  Write-Error $message
  exit 1
}
