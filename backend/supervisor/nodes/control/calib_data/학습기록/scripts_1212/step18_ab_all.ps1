# Real A/B of all remaining variants on the same 17-round p20 data (press 2.0, 4 shapes x 2 reps). Waits for the model files. ASCII only.
$sp = 'C:\Users\samsung\AppData\Local\Temp\claude\s\490895940773\scratchpad'
Set-Location D:\github\FullbodyTwist\Sim-to-Real
$need = 'residual_p20_dir4c.json','residual_p20_dir8.json','residual_p20_dir4m.json','residual_p20_more.json'
while (Get-Process -Id 12620 -ErrorAction SilentlyContinue) { 'waiting for y-boost run'; Start-Sleep 20 }
while ($true) {
    $miss = $need | Where-Object { -not (Test-Path $_) -or (Get-Item $_).LastWriteTime -lt (Get-Date '2026-12-14 15:36') }
    $fit = Get-CimInstance Win32_Process -Filter "Name like 'python%'" | Where-Object { $_.CommandLine -match '--fit-only' }
    if (-not $miss -and -not $fit) { break }
    "waiting: $($miss -join ',') fit=$([bool]$fit)"; Start-Sleep 20
}
foreach ($k in 1..25) { $st = (Invoke-WebRequest -UseBasicParsing http://127.0.0.1:8770/api/robot/state).Content | ConvertFrom-Json; if ($st.tablet_alive -and -not $st.external) { break }; Start-Sleep 3 }
$pen = Get-CimInstance Win32_Process -Filter "Name like 'python%'" | Where-Object { $_.CommandLine -match 'pen_hid' }
"check: pen=$([bool]$pen) alive=$($st.tablet_alive) fs=$($st.tablet_screen.fs) estop=$($st.estop)"
if (-not $pen -or -not $st.tablet_screen.fs -or $st.estop -or (Test-Path "$sp\STOP")) { "check failed - stopping"; exit 1 }
$env:PYTHONIOENCODING = 'utf-8'; $env:STS_KI = '0.02'
"=== $(Get-Date -Format HH:mm:ss) A/B all variants ==="
python -u llm_check/ab_shapes.py --backend real --port COM4 --models residual_p20.json,residual_p20_dir4c.json,residual_p20_dir8.json,residual_p20_dir4m.json,residual_p20_more.json,residual_p20.json.bak_1214_premore --reps 2 --shapes 4 --press 2.0 --land-h 1.0 --note "17-round p20: general, dir4, dir8, dir4+motion, +wrist/joint-rate inputs, and 11-round (before y boost)" 2>&1 | ForEach-Object { "$_" }
"=== $(Get-Date -Format HH:mm:ss) all done ==="
