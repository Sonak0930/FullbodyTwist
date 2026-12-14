# Real A/B on work scenarios: general p20 vs 4-direction dir4c (17-round data), interleaved, 2 reps; + vertical lines. ASCII only.
$sp = 'C:\Users\samsung\AppData\Local\Temp\claude\s\490895940773\scratchpad'
Set-Location D:\github\FullbodyTwist\Sim-to-Real
$env:PYTHONIOENCODING = 'utf-8'; $env:STS_KI = '0.02'; $env:LAND_H = '1.0'; $env:PRESS_MM = '2.0'; $env:PEN_LOG = 'runs_real/pen_raw_1214.jsonl'
$pen = Get-CimInstance Win32_Process -Filter "Name like 'python%'" | Where-Object { $_.CommandLine -match 'pen_hid' }
$st = (Invoke-WebRequest -UseBasicParsing http://127.0.0.1:8770/api/robot/state).Content | ConvertFrom-Json
"check: pen=$([bool]$pen) fs=$($st.tablet_screen.fs) estop=$($st.estop)"
if (-not $pen -or -not $st.tablet_screen.fs -or $st.estop) { "check failed - stopping"; exit 1 }
foreach ($rep in 1, 2) {
    foreach ($sc in 'W01', 'W06', 'P07') {
        foreach ($m in 'residual_p20.json', 'residual_p20_dir4c.json') {
            if (Test-Path "$sp\STOP") { "STOP"; exit 1 }
            $tb = if ($sc -like 'P*') { 'process' } else { 'weld' }
            "=== $(Get-Date -Format HH:mm:ss) rep $rep $sc $m ==="
            Get-Content "$sp\enter.txt" | python -u llm_check/real_run.py --scenario $sc --toolset $tb --residual $m --model mock --backend real --port COM4 --camera none --no-confirm 2>&1 | ForEach-Object { "$_" }
        }
    }
}
foreach ($m in 'residual_p20.json', 'residual_p20_dir4c.json') {
    foreach ($l in @(@('150,50','150,150'), @('150,150','150,50'))) {
        "=== $(Get-Date -Format HH:mm:ss) line $($l[0]) -> $($l[1]) $m ==="
        python -u llm_check/step_probe.py --backend real --port COM4 --press 2.0 --cond A --reps 2 --from $l[0] --to $l[1] --speed 20 "--model=$m" 2>&1 | ForEach-Object { "$_" }
    }
}
"=== $(Get-Date -Format HH:mm:ss) all done ==="
