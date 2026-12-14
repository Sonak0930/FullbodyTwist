# Step 5 continued (early stop counts only rounds past 2000 samples, 90 min from now via ES_T0), then A/B none vs residual_p10. ASCII only.
$sp = 'C:\Users\samsung\AppData\Local\Temp\claude\s\490895940773\scratchpad'
$env:ES_T0 = [string][DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
& "$sp\step5_train.ps1" -Cruise 0
& "$sp\step5_ab.ps1"
