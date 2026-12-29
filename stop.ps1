$ErrorActionPreference = 'Stop'
$projectRoot = [IO.Path]::GetFullPath($PSScriptRoot)
try { $health = Invoke-RestMethod -Uri 'http://127.0.0.1:4318/api/health' -TimeoutSec 3 } catch { Write-Output 'No healthy service detected. No process was stopped; inspect status.ps1.'; exit 0 }
if ($health.service -ne 'cell-free-agent-ide' -or $health.root -ne $projectRoot) { throw 'The port belongs to another service or checkout. No process was stopped.' }
$server = Get-CimInstance Win32_Process -Filter "ProcessId = $($health.pid)"
$entryPath = Join-Path $projectRoot 'server\index.ts'
if (!$server -or !$server.CommandLine -or $server.CommandLine.IndexOf($entryPath,[StringComparison]::OrdinalIgnoreCase) -lt 0) { throw 'Process identity mismatch. No process was stopped.' }
$listener = Get-NetTCPConnection -LocalPort 4318 -State Listen -ErrorAction Stop | Where-Object { $_.LocalAddress -eq '127.0.0.1' -and $_.OwningProcess -eq $health.pid }
if (!$listener) { throw 'Loopback listener identity mismatch. No process was stopped.' }
& taskkill.exe /PID $health.pid /T /F | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Could not stop the verified service process tree.' }
$deadline = [DateTime]::UtcNow.AddSeconds(8)
while ((Get-NetTCPConnection -LocalPort 4318 -State Listen -ErrorAction SilentlyContinue | Where-Object { $_.OwningProcess -eq $health.pid }) -and [DateTime]::UtcNow -lt $deadline) { Start-Sleep -Milliseconds 100 }
if (Get-NetTCPConnection -LocalPort 4318 -State Listen -ErrorAction SilentlyContinue | Where-Object { $_.OwningProcess -eq $health.pid }) { throw 'The verified process is still listening; stop was not confirmed.' }
foreach ($name in @('service.json','server.pid')) { $path = Join-Path $projectRoot ('data\' + $name); if (Test-Path -LiteralPath $path) { Remove-Item -LiteralPath $path } }
Write-Output 'Verified service process tree stopped; its listener is gone.'
