# FINAL training (12-14 afternoon): p20 continued, y boost, up to 180 min, then (overlapping the final fit) old-model scenario runs, then dir4 rebuild and real A/B general vs dir4. ASCII only.
$sp = 'C:\Users\samsung\AppData\Local\Temp\claude\s\490895940773\scratchpad'
Set-Location D:\github\FullbodyTwist\Sim-to-Real
Copy-Item residual_p20.json residual_p20.json.bak_1214_prefinal -Force
Copy-Item residual_p20_data.jsonl residual_p20_data.jsonl.bak_1214_prefinal -Force
$env:RES_AREA = '30,270,30,170'; $env:REG_PRESS = 'draw'; $env:RES_Y_BOOST = '1'; $env:ES_MAX_MIN = '180'
$env:ES_T0 = [string][DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
& "$sp\step11_train.ps1" -Cruise 0 -Name residual_p20 -Press 2.0
Remove-Item Env:RES_AREA, Env:RES_Y_BOOST
$env:PYTHONIOENCODING = 'utf-8'; $env:STS_KI = '0.02'; $env:LAND_H = '1.0'; $env:PRESS_MM = '2.0'; $env:PEN_LOG = 'runs_real/pen_raw_1214.jsonl'
"=== $(Get-Date -Format HH:mm:ss) overlap with final fit: W06 and P07 with the pre-training p20 ==="
foreach ($sc in 'W06','P07') {
    $tb = if ($sc -like 'P*') { 'process' } else { 'weld' }
    Get-Content "$sp\enter.txt" | python -u llm_check/real_run.py --scenario $sc --toolset $tb --residual residual_p20.json.bak_1214_prefinal --model mock --backend real --port COM4 --camera none --no-confirm 2>&1 | ForEach-Object { "$_" }
}
$ffpid = [int](Get-Content "$sp\final_fit_pid.txt")
try { (Get-Process -Id $ffpid -ErrorAction Stop).WaitForExit() } catch {}
"=== $(Get-Date -Format HH:mm:ss) final fit done ==="
Get-Content "$sp\final_fit_log.txt" -Encoding UTF8 | Select-Object -Last 3
python -u llm_check/make_dir_model.py --data residual_p20_data.jsonl --bins 4 --out residual_p20_dir4c.json 2>&1 | ForEach-Object { "$_" }
"=== $(Get-Date -Format HH:mm:ss) A/B general vs dir4 (after more training) ==="
python -u llm_check/ab_shapes.py --backend real --port COM4 --models residual_p20.json,residual_p20_dir4c.json --reps 2 --shapes 4 --press 2.0 --land-h 1.0 --note "after final training: general vs 4-direction" 2>&1 | ForEach-Object { "$_" }
foreach ($m in 'residual_p20.json','residual_p20_dir4c.json') {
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
