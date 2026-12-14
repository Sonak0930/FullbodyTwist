# FINAL training, chained right after the scenario A/B so the arm never idles. p20 continued, y boost, up to 120 min, non-blocking fits. ASCII only.
$sp = 'C:\Users\samsung\AppData\Local\Temp\claude\s\490895940773\scratchpad'
Set-Location D:\github\FullbodyTwist\Sim-to-Real
while (Get-Process -Id 24416 -ErrorAction SilentlyContinue) { Start-Sleep 10 }
if (Test-Path "$sp\STOP") { "STOP - not starting final training"; exit 1 }
Copy-Item residual_p20_data.jsonl residual_p20_data.jsonl.bak_1214_prefinal2 -Force
$env:RES_AREA = '30,270,30,170'; $env:REG_PRESS = 'draw'; $env:RES_Y_BOOST = '1'; $env:ES_MAX_MIN = '120'
$env:ES_T0 = [string][DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
"=== $(Get-Date -Format HH:mm:ss) final training start ==="
& "$sp\step17_train.ps1" -Cruise 0 -Name residual_p20 -Press 2.0
"=== $(Get-Date -Format HH:mm:ss) final training loop done ==="
