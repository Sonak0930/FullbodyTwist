# Step 5 check: none vs residual_p10.json (integral on), same 4 shapes, 2 reps. ASCII only.
Set-Location D:\github\FullbodyTwist\Sim-to-Real
$env:PYTHONIOENCODING = 'utf-8'
$env:STS_KI = '0.02'
"=== $(Get-Date -Format HH:mm:ss) A/B none vs residual_p10 ==="
python -u llm_check/ab_shapes.py --backend real --port COM4 --models none,residual_p10.json --reps 2 --shapes 4 --press 1.0 --land-h 1.0 --note "step5 STS_KI=0.02 residual_p10 early-stopped 6 rounds"
"=== $(Get-Date -Format HH:mm:ss) done ==="
