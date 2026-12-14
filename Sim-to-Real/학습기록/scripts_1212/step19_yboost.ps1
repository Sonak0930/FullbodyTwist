# Overlap while variant models build: y-boost effect = 11-round p20 (before) vs current p20 file, shapes A/B + vertical lines. ASCII only.
$sp = 'C:\Users\samsung\AppData\Local\Temp\claude\s\490895940773\scratchpad'
Set-Location D:\github\FullbodyTwist\Sim-to-Real
$env:PYTHONIOENCODING = 'utf-8'; $env:STS_KI = '0.02'
Copy-Item residual_p20.json residual_p20_16r.json -Force
"=== $(Get-Date -Format HH:mm:ss) A/B y-boost: before (11 rounds) vs after (16 rounds) ==="
python -u llm_check/ab_shapes.py --backend real --port COM4 --models residual_p20.json.bak_1214_premore,residual_p20_16r.json --reps 2 --shapes 4 --press 2.0 --land-h 1.0 --note "y-boost effect: 11-round vs 16-round p20" 2>&1 | ForEach-Object { "$_" }
foreach ($m in 'residual_p20.json.bak_1214_premore','residual_p20_16r.json') {
    foreach ($l in @(@('150,50','150,150'), @('150,150','150,50'), @('90,100','210,100'))) {
        "=== $(Get-Date -Format HH:mm:ss) line $($l[0]) -> $($l[1]) $m ==="
        python -u llm_check/step_probe.py --backend real --port COM4 --press 2.0 --cond A --reps 2 --from $l[0] --to $l[1] --speed 20 "--model=$m" 2>&1 | ForEach-Object { "$_" }
    }
}
"=== $(Get-Date -Format HH:mm:ss) all done ==="
