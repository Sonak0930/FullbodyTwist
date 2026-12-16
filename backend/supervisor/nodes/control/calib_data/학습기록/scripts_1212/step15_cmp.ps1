# Resume after the 10:22 watchdog stop: rebuild 4-direction model from the p20 data (13 rounds), then real A/B general vs dir4b + lines + W01/W06/P07. ASCII only.
$sp = 'C:\Users\samsung\AppData\Local\Temp\claude\s\490895940773\scratchpad'
Set-Location D:\github\FullbodyTwist\Sim-to-Real
$env:PYTHONIOENCODING = 'utf-8'; $env:STS_KI = '0.02'; $env:LAND_H = '1.0'; $env:PRESS_MM = '2.0'; $env:PEN_LOG = 'runs_real/pen_raw_1214.jsonl'
python -u llm_check/make_dir_model.py --data residual_p20_data.jsonl --bins 4 --out residual_p20_dir4b.json 2>&1 | ForEach-Object { "$_" }
"=== $(Get-Date -Format HH:mm:ss) A/B general vs dir4 (after more training) ==="
python -u llm_check/ab_shapes.py --backend real --port COM4 --models residual_p20.json,residual_p20_dir4b.json --reps 2 --shapes 4 --press 2.0 --land-h 1.0 --note "after y-boost training: general vs 4-direction" 2>&1 | ForEach-Object { "$_" }
foreach ($m in 'residual_p20.json','residual_p20_dir4b.json') {
    foreach ($l in @(@('90,100','210,100'), @('210,100','90,100'), @('150,50','150,150'), @('150,150','150,50'))) {
        "=== $(Get-Date -Format HH:mm:ss) line $($l[0]) -> $($l[1]) $m ==="
        python -u llm_check/step_probe.py --backend real --port COM4 --press 2.0 --cond A --reps 2 --from $l[0] --to $l[1] --speed 20 "--model=$m" 2>&1 | ForEach-Object { "$_" }
    }
    foreach ($sc in 'W01','W06','P07') {
        $tb = if ($sc -like 'P*') { 'process' } else { 'weld' }
        "=== $(Get-Date -Format HH:mm:ss) real_run $sc $m ==="
        Get-Content "$sp\enter.txt" | python -u llm_check/real_run.py --scenario $sc --toolset $tb --residual $m --model mock --backend real --port COM4 --camera none --no-confirm 2>&1 | ForEach-Object { "$_" }
    }
}
"=== $(Get-Date -Format HH:mm:ss) all done ==="
