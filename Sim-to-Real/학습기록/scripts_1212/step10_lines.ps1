# Line continuity / pressure cause test: 6 lines (center x, center y, left x; both ways) x (model / no model) at 20 mm/s, + model at 30 mm/s. pen_hid --log on. ASCII only.
$sp = 'C:\Users\samsung\AppData\Local\Temp\claude\s\490895940773\scratchpad'
Set-Location D:\github\FullbodyTwist\Sim-to-Real
$env:PYTHONIOENCODING = 'utf-8'; $env:STS_KI = '0.02'; $env:LAND_H = '1.0'
$lines = @(@('90,100','210,100'), @('210,100','90,100'), @('150,50','150,150'), @('150,150','150,50'), @('40,60','110,60'), @('110,60','40,60'))
$runs = @(@('model','20'), @('none','20'), @('model','30'))
foreach ($r in $runs) { foreach ($l in $lines) {
    foreach ($k in 1..25) { $st = (Invoke-WebRequest -UseBasicParsing http://127.0.0.1:8770/api/robot/state).Content | ConvertFrom-Json; if ($st.tablet_alive -and -not $st.external) { break }; Start-Sleep 3 }
    $hot = ($st.last.servos | Measure-Object temp -Maximum).Maximum
    if (-not $st.tablet_alive -or -not $st.tablet_screen.fs -or $st.estop -or $hot -ge 55 -or (Test-Path "$sp\STOP")) { "check failed (alive=$($st.tablet_alive) fs=$($st.tablet_screen.fs) estop=$($st.estop) temp=$hot)"; exit 1 }
    $res = if ($r[0] -eq 'model') { @('--model','residual_p10.json') } else { @('--no-res') }
    "=== $(Get-Date -Format HH:mm:ss) line $($l[0]) -> $($l[1]) $($r[0]) speed $($r[1]) ==="
    python -u llm_check/step_probe.py --backend real --port COM4 --press 1.0 --cond A --reps 2 --from $l[0] --to $l[1] --speed $r[1] @res 2>&1 | ForEach-Object { "$_" }
} }
"=== $(Get-Date -Format HH:mm:ss) done ==="
