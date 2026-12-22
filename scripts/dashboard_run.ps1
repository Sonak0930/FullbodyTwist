# 실물 실행용 대시보드 창 (2026-12-21, 외판 실물 3·4차 원인)
# 대시보드 탭이 최소화되거나 가려지면 Chrome이 그 탭의 타이머·그리기를 멈춰서, 3D 판이 실물 펜 작업을 따라가지 못하고
# Kamvas에 작업 전 판 그림을 보냈다. 이 창은 따로 프로필을 쓰고 가림·배경 느려짐을 꺼서 가려져도 계속 돈다.
# 실물 실행 동안 대시보드는 이 창 하나만 둔다 (일반 Chrome의 5174 탭은 닫기). 최소화하면 그리기는 멈추니 메인 모니터에 띄워 둔다.
# 쓰는 법:  .\scripts\dashboard_run.ps1            (기본 http://localhost:5174/)
#          .\scripts\dashboard_run.ps1 -DebugPort 0   (원격 디버깅 끔)
[CmdletBinding(PositionalBinding = $false)]
param(
    [string]$Url = 'http://localhost:5174/',
    [string]$Profile = 'D:\tmp\dash_profile',
    [int]$DebugPort = 9334
)
$chrome = @(
    "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
    "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
    "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe"
) | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $chrome) { throw 'chrome.exe 를 찾지 못함' }
Add-Type -AssemblyName System.Windows.Forms
$wa = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
$chromeArgs = @(
    "--user-data-dir=$Profile", '--no-first-run',
    '--disable-features=CalculateNativeWinOcclusion',
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
    '--disable-background-timer-throttling',
    "--window-position=$($wa.X),$($wa.Y)", "--window-size=$($wa.Width),$($wa.Height)",
    '--new-window', $Url
)
if ($DebugPort -gt 0) { $chromeArgs += "--remote-debugging-port=$DebugPort" }
$p = Start-Process -FilePath $chrome -ArgumentList $chromeArgs -PassThru
Write-Host "실행용 대시보드: $Url (PID $($p.Id), 프로필 $Profile)"
