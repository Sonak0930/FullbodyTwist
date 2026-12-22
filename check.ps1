# 고치고 나서 한 번: 정적 검사 → 단위 → 통합 → 시나리오 → E2E. 실물 팔·태블릿·로봇 서버는 건드리지 않는다.
#   .\check.ps1          전부 (E2E 포함 약 2분)
#   .\check.ps1 -Quick   E2E 빼고
param([switch]$Quick)
$root = $PSScriptRoot
$py = "$root\backend\.venv\Scripts\python.exe"   # backend 서버용 (fastapi)
$failed = @()
function Invoke-Check($name, [scriptblock]$cmd) {
    Write-Host "`n== $name" -ForegroundColor Cyan
    & $cmd
    if ($LASTEXITCODE -ne 0) { $script:failed += $name }
}

Push-Location $root
try {
    # supervisor 는 cv2·numpy 가 있는 파이썬으로 (vite 가 쓰는 것과 같은 규칙: .venv_yolo 있으면 그것, 없으면 python)
    $sup = if (Test-Path "$root\.venv_yolo\Scripts\python.exe") { "$root\.venv_yolo\Scripts\python.exe" } else { "python" }
    $env:SUP_PY = $sup
    Invoke-Check "타입 검사 (tsc)"         { Push-Location frontend; npx tsc --noEmit; Pop-Location }
    Invoke-Check "공구 중계 (relayTool)"   { node frontend\relayTool.check.ts }
    Invoke-Check "웹=수퍼바이저 쌍둥이 규칙" { Push-Location frontend; node twins.check.ts; Pop-Location }
    Invoke-Check "파이썬 문법 (compileall)" { & $py -m compileall -q backend\main.py backend\db.py backend\config.py backend\llm.py backend\recorder.py backend\routers backend\sources backend\supervisor device | Out-Null }
    foreach ($t in Get-ChildItem backend\supervisor\tests\test_*.py) {
        Invoke-Check "supervisor $($t.BaseName)" { & $sup -m "backend.supervisor.tests.$($t.BaseName)" }
    }
    Invoke-Check "비상 정지 경로 (가짜 팔)" { & $sup backend\supervisor\nodes\control\tests\test_estop.py }
    Invoke-Check "backend 단위 (db)"      { & $py backend\tests\test_db.py }
    Invoke-Check "backend API (통합)"      { & $py backend\tests\test_api.py }
    Invoke-Check "시나리오 (수퍼바이저→backend)" { & $sup -m backend.tests.test_scenario }
    if (-not $Quick) {
        Invoke-Check "E2E 스모크 (화면)"   { Push-Location frontend; node e2e.smoke.mjs; Pop-Location }
        Invoke-Check "작업 영역 일치 (선박 위치=시뮬레이터=태블릿)" { Push-Location frontend; node workArea.e2e.mjs; Pop-Location }
    }
} finally { Pop-Location }

if ($failed) { Write-Host "`n실패: $($failed -join ', ')" -ForegroundColor Red; exit 1 }
Write-Host "`n모두 통과" -ForegroundColor Green
