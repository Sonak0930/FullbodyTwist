# Step 4c: speed profile A/B (integral on). none model only, 2 reps each. ASCII only.
Set-Location D:\github\FullbodyTwist\Sim-to-Real
$env:PYTHONIOENCODING = 'utf-8'
$env:STS_KI = '0.02'
foreach ($c in '0', '1') {
    $env:CRUISE = $c
    "=== $(Get-Date -Format HH:mm:ss) A/B CRUISE=$c ==="
    python -u llm_check/ab_shapes.py --backend real --port COM4 --models none --reps 2 --shapes 4 --press 1.0 --land-h 1.0 --note "step4 STS_KI=0.02 CRUISE=$c"
    if ($LASTEXITCODE -ne 0) { "failed - stopping"; exit 1 }
}
"=== $(Get-Date -Format HH:mm:ss) done ==="
