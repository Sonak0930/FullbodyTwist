# Real-robot setup for the PC that has the SO-101 arm plugged in.
#   powershell -ExecutionPolicy Bypass -File .\setup_robot_pc.ps1
# Writes backend\.env (real data), installs dependencies, then opens
# backend (8000), robot server (8770) and frontend (5174) in three windows.
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$py = Join-Path $root '.venv_backend\Scripts\python.exe'

Write-Host "PC: $env:COMPUTERNAME"

# 1) backend\.env : keep existing keys, set only the two data sources
$envFile = Join-Path $root 'backend\.env'
if (-not (Test-Path $envFile)) { Copy-Item (Join-Path $root 'backend\.env.example') $envFile }
$lines = @(Get-Content $envFile -Encoding UTF8 | Where-Object { $_ -notmatch '^\s*(ROBOT_SOURCE|PROCESS_SOURCE)\s*=' })
$lines += 'ROBOT_SOURCE=sim_ws'
$lines += 'PROCESS_SOURCE=ingest'
[IO.File]::WriteAllLines($envFile, [string[]]$lines, (New-Object Text.UTF8Encoding $false))

# 2) dependencies
if (-not (Test-Path $py)) {
    python -m venv (Join-Path $root '.venv_backend')
    if ($LASTEXITCODE -ne 0) { throw 'venv creation failed (is Python installed?)' }
}
& $py -m pip install -q -r (Join-Path $root 'backend\requirements.txt')
if ($LASTEXITCODE -ne 0) { throw 'pip install failed' }
npm install --prefix (Join-Path $root 'frontend')
if ($LASTEXITCODE -ne 0) { throw 'npm install failed (is Node.js installed?)' }

# 3) servers (skip a port that is already in use)
function Start-Server($port, $dir, $command) {
    if (Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue) {
        Write-Host "port $port is already in use: close that server and run this script again"
        return
    }
    Start-Process powershell -WorkingDirectory $dir -ArgumentList '-NoExit', '-Command', $command
}
Start-Server 8770 $root "& '$py' backend\supervisor\nodes\control\robot\robot_server.py"
Start-Server 8000 (Join-Path $root 'backend') "& '$py' -m uvicorn main:app --port 8000"
Start-Server 5174 (Join-Path $root 'frontend') 'npm run dev'

# 4) does Windows see the arm?
Write-Host ('COM ports: ' + ([System.IO.Ports.SerialPort]::GetPortNames() -join ', '))
Write-Host 'Dashboard: http://localhost:5174'
