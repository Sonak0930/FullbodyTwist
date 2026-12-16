# More weld scenarios on the real arm with pen check (W06 full process, W04 bead line, W03 spatter). ASCII only.
$sp = 'C:\Users\samsung\AppData\Local\Temp\claude\s\490895940773\scratchpad'
Set-Location D:\github\FullbodyTwist\Sim-to-Real
$env:PYTHONIOENCODING = 'utf-8'; $env:STS_KI = '0.02'; $env:LAND_H = '1.5'
foreach ($sc in $args) {
    foreach ($k in 1..25) { $st = (Invoke-WebRequest -UseBasicParsing http://127.0.0.1:8770/api/robot/state).Content | ConvertFrom-Json; if ($st.tablet_alive) { break }; Start-Sleep 3 }
    $pen = Get-CimInstance Win32_Process -Filter "Name like 'python%'" | Where-Object { $_.CommandLine -match 'pen_hid' }
    $hot = ($st.last.servos | Measure-Object temp -Maximum).Maximum
    "check $sc : pen=$([bool]$pen) alive=$($st.tablet_alive) fs=$($st.tablet_screen.fs) estop=$($st.estop) maxtemp=$hot stop=$(Test-Path "$sp\STOP")"
    if (-not $pen -or -not $st.tablet_alive -or -not $st.tablet_screen.fs -or $st.estop -or $hot -ge 55 -or (Test-Path "$sp\STOP")) { "check failed - stopping"; exit 1 }
    "=== $(Get-Date -Format HH:mm:ss) real_run $sc with pen check ==="
    Get-Content "$sp\enter.txt" | python -u llm_check/real_run.py --scenario $sc --model mock --backend real --port COM4 --camera none --no-confirm 2>&1 | ForEach-Object { "$_" }
}
"=== $(Get-Date -Format HH:mm:ss) done ==="
