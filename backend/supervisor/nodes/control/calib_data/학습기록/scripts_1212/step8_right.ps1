# Widen training to the right/far side (x 30-270, y 30-170), then P07 (both regions) with pen check, then A/B. ASCII only.
$sp = 'C:\Users\samsung\AppData\Local\Temp\claude\s\490895940773\scratchpad'
Set-Location D:\github\FullbodyTwist\Sim-to-Real
Copy-Item residual_p10.json residual_p10.json.bak_1213_preright -Force
Copy-Item residual_p10_data.jsonl residual_p10_data.jsonl.bak_1213_preright -Force
$env:RES_AREA = '30,270,30,170'
$env:ES_T0 = [string][DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
& "$sp\step5_train.ps1" -Cruise 0
Remove-Item Env:RES_AREA
& "$sp\step6g_process.ps1" P07
& "$sp\step5_ab.ps1"
