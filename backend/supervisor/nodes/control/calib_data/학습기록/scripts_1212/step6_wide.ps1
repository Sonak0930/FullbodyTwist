# Widen residual_p10 training area to cover W01 (x 30-230, y 30-150), early stop, then W01 real_run with pen check, then A/B. ASCII only.
$sp = 'C:\Users\samsung\AppData\Local\Temp\claude\s\490895940773\scratchpad'
Set-Location D:\github\FullbodyTwist\Sim-to-Real
$env:RES_AREA = '30,230,30,150'
$env:ES_T0 = [string][DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
& "$sp\step5_train.ps1" -Cruise 0
$pen = Get-CimInstance Win32_Process -Filter "Name like 'python%'" | Where-Object { $_.CommandLine -match 'pen_hid' }
$st = (Invoke-WebRequest -UseBasicParsing http://127.0.0.1:8770/api/robot/state).Content | ConvertFrom-Json
if (-not $pen -or -not $st.tablet_alive -or -not $st.tablet_screen.fs -or (Test-Path "$sp\STOP")) { "pen reader / tablet fullscreen / STOP check failed - skipping W01 and A/B"; exit 1 }
$env:PYTHONIOENCODING = 'utf-8'; $env:STS_KI = '0.02'
"=== $(Get-Date -Format HH:mm:ss) real_run W01 with pen check ==="
Get-Content "$sp\enter.txt" | python -u llm_check/real_run.py --scenario W01 --model mock --backend real --port COM4 --camera none --no-confirm 2>&1 | ForEach-Object { "$_" }
& "$sp\step5_ab.ps1"
