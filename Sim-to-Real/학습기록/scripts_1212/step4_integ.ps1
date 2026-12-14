# Step 4a: integral correction on (STS_KI). Re-measure height grid + register3 first, then tracking error (step_probe x3 lines) and A/B fills.
# ASCII only. Every python script ends with the arm at home and torque off.
Set-Location D:\github\FullbodyTwist\Sim-to-Real
$env:PYTHONIOENCODING = 'utf-8'
$env:STS_KI = '0.02'
$env:LAND_H = '1.0'
Copy-Item tablet_pose.json tablet_pose.json.bak_1212_preinteg -Force
Copy-Item reg.json reg.json.bak_1212_preinteg -Force
function Run($what, [scriptblock]$cmd) {
    "=== $(Get-Date -Format HH:mm:ss) $what (STS_KI=$env:STS_KI) ==="
    & $cmd
    if ($LASTEXITCODE -ne 0) { "$what failed (exit $LASTEXITCODE) - stopping"; exit 1 }
}
Run 'height grid' { python -u llm_check/height_check.py --backend real --port COM4 --wide --grid }
Run 'register3' { python -u llm_check/register3.py --backend real --port COM4 --press 1.0 }
Run 'probe horizontal' { python -u llm_check/step_probe.py --backend real --port COM4 --press 1.0 --cond A --reps 2 --from 90,100 --to 210,100 }
Run 'probe horizontal back' { python -u llm_check/step_probe.py --backend real --port COM4 --press 1.0 --cond A --reps 2 --from 210,100 --to 90,100 }
Run 'probe vertical' { python -u llm_check/step_probe.py --backend real --port COM4 --press 1.0 --cond A --reps 2 --from 150,50 --to 150,150 }
Run 'A/B fills' { python -u llm_check/ab_shapes.py --backend real --port COM4 --models none,residual.json --reps 1 --shapes 4 --press 1.0 --land-h 1.0 --note "step4 integral STS_KI=0.02, grid+reg re-measured with integral on" }
"=== $(Get-Date -Format HH:mm:ss) done ==="
