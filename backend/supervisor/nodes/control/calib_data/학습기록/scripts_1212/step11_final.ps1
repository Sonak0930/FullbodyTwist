# Final training at press 2.0 into residual_p20 (area x 30-270, y 30-170, reg at drawing press), then while the final fit runs: no-model baselines;
# after the fit: model A/B + lines + scenarios with full pen log. ASCII only.
$sp = 'C:\Users\samsung\AppData\Local\Temp\claude\s\490895940773\scratchpad'
Set-Location D:\github\FullbodyTwist\Sim-to-Real
Copy-Item reg.json reg.json.bak_1213_prep20 -Force
$env:RES_AREA = '30,270,30,170'; $env:REG_PRESS = 'draw'
$env:ES_T0 = [string][DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
& "$sp\step11_train.ps1" -Cruise 0 -Name residual_p20 -Press 2.0
Remove-Item Env:RES_AREA
$env:PYTHONIOENCODING = 'utf-8'; $env:STS_KI = '0.02'; $env:LAND_H = '1.0'; $env:PRESS_MM = '2.0'; $env:PEN_LOG = 'runs_real/pen_raw_1213.jsonl'
"=== $(Get-Date -Format HH:mm:ss) overlap with final fit: A/B baseline none at press 2.0 ==="
python -u llm_check/ab_shapes.py --backend real --port COM4 --models none --reps 2 --shapes 4 --press 2.0 --land-h 1.0 --note "final p20 baseline none, press 2.0" 2>&1 | ForEach-Object { "$_" }
$ffpid = [int](Get-Content "$sp\final_fit_pid.txt")
try { (Get-Process -Id $ffpid -ErrorAction Stop).WaitForExit() } catch {}
"=== $(Get-Date -Format HH:mm:ss) final fit done ==="
Get-Content "$sp\final_fit_log.txt" -Encoding UTF8 | Select-Object -Last 3
"=== $(Get-Date -Format HH:mm:ss) A/B residual_p20 ==="
python -u llm_check/ab_shapes.py --backend real --port COM4 --models residual_p20.json --reps 2 --shapes 4 --press 2.0 --land-h 1.0 --note "final p20 model, press 2.0" 2>&1 | ForEach-Object { "$_" }
foreach ($l in @(@('90,100','210,100'), @('210,100','90,100'), @('150,50','150,150'), @('40,60','110,60'))) {
    "=== $(Get-Date -Format HH:mm:ss) line $($l[0]) -> $($l[1]) residual_p20 press 2.0 ==="
    python -u llm_check/step_probe.py --backend real --port COM4 --press 2.0 --cond A --reps 2 --from $l[0] --to $l[1] --speed 20 --model=residual_p20.json 2>&1 | ForEach-Object { "$_" }
}
foreach ($sc in 'W01','W06','P07') {
    "=== $(Get-Date -Format HH:mm:ss) real_run $sc residual_p20 press 2.0 ==="
    $tb = if ($sc -like 'P*') { @('--toolset','process') } else { @('--toolset','weld') }
    Get-Content "$sp\enter.txt" | python -u llm_check/real_run.py --scenario $sc $tb[0] $tb[1] --residual residual_p20.json --model mock --backend real --port COM4 --camera none --no-confirm 2>&1 | ForEach-Object { "$_" }
}
"=== $(Get-Date -Format HH:mm:ss) all done ==="
