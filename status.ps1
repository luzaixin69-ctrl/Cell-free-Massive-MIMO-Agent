param([switch]$AsJson)
$ErrorActionPreference = 'Stop'
$projectRoot = [IO.Path]::GetFullPath($PSScriptRoot)
$result = [ordered]@{ url = 'http://127.0.0.1:4318'; healthy = $false; pid = $null; root = $projectRoot; message = ''; startupError = '' }
try {
  $health = Invoke-RestMethod -Uri 'http://127.0.0.1:4318/api/health' -TimeoutSec 3
  $process = Get-CimInstance Win32_Process -Filter "ProcessId = $($health.pid)"
  $entryPath = Join-Path $projectRoot 'server\index.ts'
  $listener = Get-NetTCPConnection -LocalPort 4318 -State Listen -ErrorAction SilentlyContinue | Where-Object { $_.LocalAddress -eq '127.0.0.1' -and $_.OwningProcess -eq $health.pid }
  $result.healthy = $health.service -eq 'cell-free-agent-ide' -and $health.root -eq $projectRoot -and $process -and $process.CommandLine -and $process.CommandLine.IndexOf($entryPath,[StringComparison]::OrdinalIgnoreCase) -ge 0 -and [bool]$listener
  $result.pid = $health.pid
  $result.message = if ($result.healthy) { 'HTTP 200, process identity and loopback listener verified.' } else { 'The port responds, but it does not match this checkout. No process was changed.' }
} catch { $result.message = 'Service is not healthy or connection refused. Run start.cmd or start.ps1; inspect startup-error.log.' }
$errorPath = Join-Path $projectRoot 'data\startup-error.log'
if (Test-Path -LiteralPath $errorPath) { $result.startupError = Get-Content -LiteralPath $errorPath -Raw }
if ($AsJson) { $result | ConvertTo-Json } else { [pscustomobject]$result | Format-List }
if (!$result.healthy) { exit 1 }
