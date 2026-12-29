$ErrorActionPreference = 'Stop'
$pidFile = Join-Path $PSScriptRoot 'data\server.pid'
if (!(Test-Path -LiteralPath $pidFile)) { Write-Output 'No service PID file found.'; exit }
$serverProcessId = [int](Get-Content -LiteralPath $pidFile)
$server = Get-CimInstance Win32_Process -Filter "ProcessId = $serverProcessId"
if ($server -and $server.CommandLine -like '*--import tsx server/index.ts*') {
  # Stop only this service and its official app-server descendants.
  $children = Get-CimInstance Win32_Process -Filter "ParentProcessId = $serverProcessId"
  foreach ($child in $children) { Stop-Process -Id $child.ProcessId -ErrorAction SilentlyContinue }
  Stop-Process -Id $serverProcessId
}
Remove-Item -LiteralPath $pidFile
Write-Output 'Project service stopped.'
