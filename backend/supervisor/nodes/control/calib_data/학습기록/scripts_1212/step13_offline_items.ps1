# Real A/B of items so far checked only offline (press 2.0, same 4 shapes x 2 reps each, p20 data):
# 1) input 11 (p20) vs input 6 (in6) vs ridge  2) IK position-first off  3) old joint signs  4) old clock (monotonic). ASCII only.
$sp = 'C:\Users\samsung\AppData\Local\Temp\claude\s\490895940773\scratchpad'
Set-Location D:\github\FullbodyTwist\Sim-to-Real
$env:PYTHONIOENCODING = 'utf-8'; $env:STS_KI = '0.02'
function Check {
    foreach ($k in 1..25) { $st = (Invoke-WebRequest -UseBasicParsing http://127.0.0.1:8770/api/robot/state).Content | ConvertFrom-Json; if ($st.tablet_alive -and -not $st.external) { break }; Start-Sleep 3 }
    $pen = Get-CimInstance Win32_Process -Filter "Name like 'python%'" | Where-Object { $_.CommandLine -match 'pen_hid' }
    $hot = ($st.last.servos | Measure-Object temp -Maximum).Maximum
    "check: pen=$([bool]$pen) alive=$($st.tablet_alive) fs=$($st.tablet_screen.fs) estop=$($st.estop) temp=$hot"
    if (-not $pen -or -not $st.tablet_alive -or -not $st.tablet_screen.fs -or $st.estop -or $hot -ge 55 -or (Test-Path "$sp\STOP")) { "check failed - stopping"; exit 1 }
}
function AB($models, $note) {
    Check
    "=== $(Get-Date -Format HH:mm:ss) A/B $note ==="
    python -u llm_check/ab_shapes.py --backend real --port COM4 --models $models --reps 2 --shapes 4 --press 2.0 --land-h 1.0 --note $note 2>&1 | ForEach-Object { "$_" }
}
AB 'residual_p20.json,residual_p20_in6.json,residual_p20_ridge.json' 'input11 vs input6 vs ridge (p20 data)'
$env:IK_POSFIRST = '0'; AB 'residual_p20.json' 'IK position-first OFF'; Remove-Item Env:IK_POSFIRST
$env:RES_SIGNS = 'old'; AB 'residual_p20_oldsigns.json' 'old joint signs (model trained with old signs)'; Remove-Item Env:RES_SIGNS
$env:STS_CLOCK = 'monotonic'; AB 'residual_p20.json' 'old clock monotonic'; Remove-Item Env:STS_CLOCK
"=== $(Get-Date -Format HH:mm:ss) all done ==="
