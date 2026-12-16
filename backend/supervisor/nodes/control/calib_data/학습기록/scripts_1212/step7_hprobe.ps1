# Height grid check (no save) at left-edge early-touch spots + controls. ASCII only.
$sp = 'C:\Users\samsung\AppData\Local\Temp\claude\s\490895940773\scratchpad'
Set-Location D:\github\FullbodyTwist\Sim-to-Real
$env:PYTHONIOENCODING = 'utf-8'; $env:STS_KI = '0.02'
foreach ($k in 1..25) { $st = (Invoke-WebRequest -UseBasicParsing http://127.0.0.1:8770/api/robot/state).Content | ConvertFrom-Json; if ($st.tablet_alive) { break }; Start-Sleep 3 }
$pen = Get-CimInstance Win32_Process -Filter "Name like 'python%'" | Where-Object { $_.CommandLine -match 'pen_hid' }
"check: pen=$([bool]$pen) alive=$($st.tablet_alive) fs=$($st.tablet_screen.fs) estop=$($st.estop)"
if (-not $pen -or -not $st.tablet_alive -or -not $st.tablet_screen.fs -or $st.estop -or (Test-Path "$sp\STOP")) { "check failed - stopping"; exit 1 }
python -u llm_check/height_probe.py --backend real --port COM4 --at 30,137 40,138 60,138 47,155 60,156 40,36 40,45 85,75 150,75 150,120 2>&1 | ForEach-Object { "$_" }
"=== $(Get-Date -Format HH:mm:ss) done ==="
