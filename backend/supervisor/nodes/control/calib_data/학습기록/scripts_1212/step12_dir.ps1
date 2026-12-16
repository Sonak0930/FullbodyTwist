# Real-arm A/B: general residual_p20 vs 4-direction residual_p20_dir4 (press 2.0): shapes A/B, lines (continuity/pressure), W01. ASCII only.
$sp = 'C:\Users\samsung\AppData\Local\Temp\claude\s\490895940773\scratchpad'
Set-Location D:\github\FullbodyTwist\Sim-to-Real
$env:PYTHONIOENCODING = 'utf-8'; $env:STS_KI = '0.02'; $env:LAND_H = '1.0'; $env:PRESS_MM = '2.0'; $env:PEN_LOG = 'runs_real/pen_raw_1213.jsonl'
foreach ($k in 1..25) { $st = (Invoke-WebRequest -UseBasicParsing http://127.0.0.1:8770/api/robot/state).Content | ConvertFrom-Json; if ($st.tablet_alive -and -not $st.external) { break }; Start-Sleep 3 }
$pen = Get-CimInstance Win32_Process -Filter "Name like 'python%'" | Where-Object { $_.CommandLine -match 'pen_hid' }
"check: pen=$([bool]$pen) alive=$($st.tablet_alive) fs=$($st.tablet_screen.fs) estop=$($st.estop)"
if (-not $pen -or -not $st.tablet_alive -or -not $st.tablet_screen.fs -or $st.estop) { "check failed - stopping"; exit 1 }
"=== $(Get-Date -Format HH:mm:ss) A/B general vs dir4 ==="
python -u llm_check/ab_shapes.py --backend real --port COM4 --models residual_p20.json,residual_p20_dir4.json --reps 2 --shapes 4 --press 2.0 --land-h 1.0 --note "general p20 vs 4-direction p20_dir4, press 2.0" 2>&1 | ForEach-Object { "$_" }
foreach ($m in 'residual_p20.json','residual_p20_dir4.json') {
    foreach ($l in @(@('90,100','210,100'), @('210,100','90,100'), @('150,50','150,150'), @('150,150','150,50'))) {
        "=== $(Get-Date -Format HH:mm:ss) line $($l[0]) -> $($l[1]) $m ==="
        python -u llm_check/step_probe.py --backend real --port COM4 --press 2.0 --cond A --reps 2 --from $l[0] --to $l[1] --speed 20 "--model=$m" 2>&1 | ForEach-Object { "$_" }
    }
    "=== $(Get-Date -Format HH:mm:ss) real_run W01 $m ==="
    Get-Content "$sp\enter.txt" | python -u llm_check/real_run.py --scenario W01 --residual $m --model mock --backend real --port COM4 --camera none --no-confirm 2>&1 | ForEach-Object { "$_" }
}
"=== $(Get-Date -Format HH:mm:ss) all done ==="
