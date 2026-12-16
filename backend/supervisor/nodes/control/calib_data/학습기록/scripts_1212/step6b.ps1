# W01 real_run with pen check, then A/B none vs residual_p10. ASCII only.
$sp = 'C:\Users\samsung\AppData\Local\Temp\claude\s\490895940773\scratchpad'
Set-Location D:\github\FullbodyTwist\Sim-to-Real
# tablet page heartbeat comes about once a minute when Chrome throttles it, so wait up to 75 s for one
foreach ($k in 1..25) { $st = (Invoke-WebRequest -UseBasicParsing http://127.0.0.1:8770/api/robot/state).Content | ConvertFrom-Json; if ($st.tablet_alive) { break }; Start-Sleep 3 }
$pen = Get-CimInstance Win32_Process -Filter "Name like 'python%'" | Where-Object { $_.CommandLine -match 'pen_hid' }
"check: pen=$([bool]$pen) alive=$($st.tablet_alive) fs=$($st.tablet_screen.fs) stop=$(Test-Path "$sp\STOP")"
if (-not $pen -or -not $st.tablet_alive -or -not $st.tablet_screen.fs -or (Test-Path "$sp\STOP")) { "check failed - stopping"; exit 1 }
$env:PYTHONIOENCODING = 'utf-8'; $env:STS_KI = '0.02'
"=== $(Get-Date -Format HH:mm:ss) real_run W01 with pen check ==="
Get-Content "$sp\enter.txt" | python -u llm_check/real_run.py --scenario W01 --model mock --backend real --port COM4 --camera none --no-confirm 2>&1 | ForEach-Object { "$_" }
& "$sp\step5_ab.ps1"
