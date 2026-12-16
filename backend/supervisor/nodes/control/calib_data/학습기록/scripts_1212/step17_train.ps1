# Step 5: one retrain into residual_p10 (integral on), early stop decided by residual.py --fit-only (prints EARLY_STOP).
# Each round: precheck -> draw 24 shapes (--no-fit) -> wait for previous fit -> stop if it said EARLY_STOP -> start fit (idle priority, 4 threads).
# Safety caps inside early_stop(): 30 rounds / 90 min. Every residual.py run ends with arm home + torque off. ASCII only.
param([string]$Cruise = '0', [string]$Name = 'residual_p10', [string]$Press = '1.0')
Set-Location D:\github\FullbodyTwist\Sim-to-Real
$env:PYTHONIOENCODING = 'utf-8'
$env:STS_KI = '0.02'
$env:CRUISE = $Cruise
$u = 'http://127.0.0.1:8770/api/robot/state'
$sp = Split-Path -Parent $MyInvocation.MyCommand.Path
$fit = $null
$p0 = Get-CimInstance Win32_Process -Filter "Name like 'python%'" | Where-Object { $_.CommandLine -match '--fit-only' } | Select-Object -First 1
if ($p0) { $fit = Get-Process -Id $p0.ProcessId; "adopting running fit pid $($fit.Id)" }
function Wait-Ready {
    foreach ($k in 1..15) {
        try { $s = (Invoke-WebRequest -UseBasicParsing -TimeoutSec 5 $u).Content | ConvertFrom-Json } catch { $s = $null }
        if ($s -and $s.status -eq 'connected' -and $s.source -eq 'serial') { return $s }
        Start-Sleep 2
    }
    return $s
}
function Wait-Fit {
    if ($script:fit) {
        $script:fit.WaitForExit()
        Get-Content "$sp\p10_fit_log.txt" -Encoding UTF8 | Select-Object -Last 3 | Out-Host   # Out-Host: function output would make 'if (Wait-Fit)' always true
        if (Select-String -Path "$sp\p10_fit_log.txt" -Pattern 'EARLY_STOP' -Quiet) { return $true }
    }
    return $false
}
foreach ($i in 1..30) {
    if (Test-Path "$sp\STOP") { "STOP file found - not starting round $i"; break }
    $s = Wait-Ready
    foreach ($k in 1..25) { if ($s.tablet_alive) { break }; Start-Sleep 3; $s = Wait-Ready }   # throttled tablet page beats about once a minute
    $hot = if ($s) { ($s.last.servos | Measure-Object temp -Maximum).Maximum } else { -1 }
    $pen = Get-CimInstance Win32_Process -Filter "Name like 'python%'" | Where-Object { $_.CommandLine -match 'pen_hid' }
    if (-not $s -or $s.status -ne 'connected' -or $s.source -ne 'serial' -or $s.estop -or $hot -ge 55 -or -not $pen -or -not $s.tablet_alive -or -not $s.tablet_screen.fs) {
        "PRECHECK FAILED before round $i (status=$($s.status) estop=$($s.estop) maxtemp=$hot penreader=$([bool]$pen) tablet_alive=$($s.tablet_alive) fs=$($s.tablet_screen.fs)) - stopping"
        break
    }
    "=== $(Get-Date -Format HH:mm:ss) round $i, 24 shapes (max servo temp $hot C, CRUISE=$Cruise) ==="
    python -u llm_check/residual.py --backend real --port COM4 --name $Name --press $Press --land-h 1.0 --shapes 24 --no-fit 2>&1 | ForEach-Object { "$_" }
    if ($LASTEXITCODE -ne 0) { "round $i exited with code $LASTEXITCODE - stopping"; break }
    if ($script:fit -and -not $script:fit.HasExited) { "fit $($script:fit.Id) still running - next round without waiting (arm stays busy)"; continue }
    if (Wait-Fit) { "EARLY_STOP from previous fit - stopping after round $i"; break }
    $env:OMP_NUM_THREADS = '6'; $env:OPENBLAS_NUM_THREADS = '6'
    $script:fit = Start-Process python -ArgumentList '-u','llm_check/residual.py','--backend','real','--fit-only','--name',$Name -WindowStyle Hidden -PassThru `
        -RedirectStandardOutput "$sp\p10_fit_log.txt" -RedirectStandardError "$sp\p10_fit_err.txt"
    Remove-Item Env:OMP_NUM_THREADS, Env:OPENBLAS_NUM_THREADS
    try { $script:fit.PriorityClass = 'BelowNormal' } catch {}
    "fit started pid $($script:fit.Id)"
}
"final fit:"
$null = Wait-Fit
# final fit runs in the background (normal priority) so the caller can use the arm meanwhile; pid in final_fit_pid.txt
$env:OMP_NUM_THREADS = '6'
$ff = Start-Process python -ArgumentList '-u','llm_check/residual.py','--backend','real','--fit-only','--name',$Name -WindowStyle Hidden -PassThru -RedirectStandardOutput "$sp\final_fit_log.txt" -RedirectStandardError "$sp\final_fit_err.txt"
Set-Content "$sp\final_fit_pid.txt" $ff.Id
"final fit started pid $($ff.Id)"
$s = Wait-Ready
"post $(Get-Date -Format HH:mm:ss): $($s.msg) temps=" + (($s.last.servos | ForEach-Object { $_.temp }) -join ',')
"=== done ==="
