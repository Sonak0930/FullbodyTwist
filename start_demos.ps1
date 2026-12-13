param([switch]$NoBrowser)
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$pipelinePython = Join-Path $root '.venv_yolo\Scripts\python.exe'
$simPython = Join-Path $root 'simulator\.venv_sim\Scripts\python.exe'

if (-not (Test-Path -LiteralPath $pipelinePython)) {
    throw "Missing .venv_yolo. Install the pipeline environment first (see pipeline/README.md)."
}
if (-not (Test-Path -LiteralPath $simPython)) {
    throw "Missing simulator/.venv_sim. Install simulator/llm_check/requirements.txt first."
}

$services = @(
    @{ Name = 'brushset_test'; Port = 8769; Python = $pipelinePython; Args = @('-m', 'http.server', '8769', '--bind', '127.0.0.1', '--directory', (Join-Path $root 'brushset_test')); Url = 'http://127.0.0.1:8769/index.html' },
    @{ Name = 'pipeline'; Port = 5055; Python = $pipelinePython; Args = @((Join-Path $root 'pipeline\app.py')); Url = 'http://127.0.0.1:5055/' },
    @{ Name = 'simulator'; Port = 8770; Python = $simPython; Args = @((Join-Path $root 'simulator\llm_check\sim_server.py'), '--no-reload', '--no-browser', '--robot', 'fake'); Url = 'http://127.0.0.1:8770/index.html' }
)

foreach ($service in $services) {
    $listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, $service.Port)
    try { $listener.Start() } catch { throw "Cannot bind 127.0.0.1:$($service.Port). Check port usage or local network permissions. $($_.Exception.Message)" } finally { $listener.Stop() }
}

$logDir = Join-Path $env:TEMP 'fullbodytwist-demos'
New-Item -ItemType Directory -Path $logDir -Force | Out-Null
$started = @()
try {
    foreach ($service in $services) {
        $out = Join-Path $logDir "$($service.Name).out.log"
        $err = Join-Path $logDir "$($service.Name).err.log"
        $process = Start-Process -FilePath $service.Python -ArgumentList $service.Args -WorkingDirectory $root -WindowStyle Hidden -RedirectStandardOutput $out -RedirectStandardError $err -PassThru
        $started += $process
        $deadline = (Get-Date).AddSeconds(75)
        $ready = $false
        while ((Get-Date) -lt $deadline) {
            if ($process.HasExited) { break }
            try {
                $response = Invoke-WebRequest -Uri $service.Url -UseBasicParsing -TimeoutSec 2
                if ($response.StatusCode -eq 200) { $ready = $true; break }
            } catch { }
            Start-Sleep -Milliseconds 500
        }
        if (-not $ready) { throw "$($service.Name) failed to start. Check $err and $out" }
        Write-Host "$($service.Name): $($service.Url)"
    }
    if (-not $NoBrowser) { foreach ($service in $services) { Start-Process $service.Url } }
    Write-Host "`nAll three pages are open. Press Enter to stop the servers."
    [void][Console]::ReadLine()
} finally {
    foreach ($process in $started) {
        if (-not $process.HasExited) { Stop-Process -Id $process.Id -Force -ErrorAction SilentlyContinue }
    }
}
