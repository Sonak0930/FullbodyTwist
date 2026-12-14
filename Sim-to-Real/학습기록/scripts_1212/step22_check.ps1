# After final training: final fit in background, meanwhile baseline none A/B on the arm; then final model A/B + W01/W06/P07 x2 + lines. ASCII only.
$sp = 'C:\Users\samsung\AppData\Local\Temp\claude\s\490895940773\scratchpad'
Set-Location D:\github\FullbodyTwist\Sim-to-Real
while (Get-Process -Id 17892 -ErrorAction SilentlyContinue) { Start-Sleep 10 }
if (Test-Path "$sp\STOP") { "STOP"; exit 1 }
$env:PYTHONIOENCODING = 'utf-8'; $env:STS_KI = '0.02'; $env:LAND_H = '1.0'; $env:PRESS_MM = '2.0'; $env:PEN_LOG = 'runs_real/pen_raw_1214.jsonl'
"=== $(Get-Date -Format HH:mm:ss) overlap with final fit: A/B none ==="
python -u llm_check/ab_shapes.py --backend real --port COM4 --models none --reps 2 --shapes 4 --press 2.0 --land-h 1.0 --note "final check baseline none" 2>&1 | ForEach-Object { "$_" }
$ffpid = [int](Get-Content "$sp\final_fit_pid.txt")
try { (Get-Process -Id $ffpid -ErrorAction Stop).WaitForExit() } catch {}
"=== $(Get-Date -Format HH:mm:ss) final fit done ==="
Get-Content "$sp\final_fit_log.txt" -Encoding UTF8 | Select-Object -Last 3
python -u llm_check/ab_shapes.py --backend real --port COM4 --models residual_p20.json --reps 2 --shapes 4 --press 2.0 --land-h 1.0 --note "final model" 2>&1 | ForEach-Object { "$_" }
foreach ($rep in 1, 2) { foreach ($sc in 'W01','W06','P07') {
    $tb = if ($sc -like 'P*') { 'process' } else { 'weld' }
    "=== $(Get-Date -Format HH:mm:ss) rep $rep $sc final ==="
    Get-Content "$sp\enter.txt" | python -u llm_check/real_run.py --scenario $sc --toolset $tb --model mock --backend real --port COM4 --camera none --no-confirm 2>&1 | ForEach-Object { "$_" }
} }
foreach ($l in @(@('90,100','210,100'), @('210,100','90,100'), @('150,50','150,150'), @('150,150','150,50'))) {
    python -u llm_check/step_probe.py --backend real --port COM4 --press 2.0 --cond A --reps 2 --from $l[0] --to $l[1] --speed 20 "--model=residual_p20.json" 2>&1 | ForEach-Object { "$_" }
}
"=== $(Get-Date -Format HH:mm:ss) all done ==="
