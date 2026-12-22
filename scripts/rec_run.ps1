# 외판 실물 실행을 화면 녹화와 함께 돌림 (2026-12-21, 외판 실물 7~11차에 쓴 스크립트).
# Kamvas(주 모니터가 아닌 화면)와 메인 모니터를 따로 mp4로 남기고, 끝나면 그 실행의 결과 폴더(실행 폴더: ...)로 옮김.
# 쓰는 법 (저장소 맨 위 폴더에서):
#   .\scripts\rec_run.ps1 -Tile P-c25-r03 -Quadrant q3 --temp 21.7 --humidity 54.8 --backend http://127.0.0.1:8001
#   나머지 인자는 backend.supervisor.run 에 그대로 넘어감. 뒤에 준 --backend 가 기본 8000 을 덮어씀.
# 준비: 팔 COM4·robot_server.py(8770), 백엔드, vite 대시보드, 실행용 대시보드 창(scripts\dashboard_run.ps1)을 메인 모니터 맨 앞에.
# 필요: ffmpeg (PATH 에 없으면 WinGet 패키지 폴더에서 찾음; winget install Gyan.FFmpeg).
# 회차별 구간은 같은 폴더의 run.log 에 있는 judge 줄 시각(실행 시작부터 초)으로 찾음. 녹화도 실행과 같이 시작함.
# 이 파일은 UTF-8 BOM 으로 저장해야 함 (BOM 이 없으면 Windows PowerShell 5.1 이 한글을 깨뜨림).
[CmdletBinding(PositionalBinding = $false)]   # run.py 인자(--temp 21.7 …)가 -Fps 등에 위치로 묶이지 않게
param(
  [string]$Tile = 'P-c25-r03',
  [string]$Quadrant = 'q3',
  [string]$Detect = 'labels',
  [string]$Port = 'COM4',
  [int]$Fps = 8,
  [Parameter(ValueFromRemainingArguments = $true)][string[]]$Rest
)
$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$ffmpeg = (Get-Command ffmpeg -ErrorAction SilentlyContinue).Source
if (-not $ffmpeg) { $ffmpeg = Get-ChildItem "$env:LOCALAPPDATA\Microsoft\WinGet\Packages" -Recurse -Filter ffmpeg.exe -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty FullName }
if (-not $ffmpeg) { throw 'ffmpeg 를 못 찾았어요 (winget install Gyan.FFmpeg)' }

Add-Type -AssemblyName System.Windows.Forms
$screens = [System.Windows.Forms.Screen]::AllScreens
$tab = $screens | Where-Object { -not $_.Primary } | Select-Object -First 1   # Kamvas = 주 모니터가 아닌 화면
$main = $screens | Where-Object { $_.Primary } | Select-Object -First 1

$tmpRoot = if (Test-Path 'D:\') { 'D:\tmp' } else { $env:TEMP }
$tmp = Join-Path $tmpRoot ("rec_" + (Get-Date -f 'yyyyMMdd_HHmmss')); New-Item -ItemType Directory -Force $tmp | Out-Null

function Start-Rec($scr, $name) {
  $b = $scr.Bounds
  $psi = New-Object System.Diagnostics.ProcessStartInfo $ffmpeg
  $psi.Arguments = "-y -loglevel error -f gdigrab -framerate $Fps -offset_x $($b.X) -offset_y $($b.Y) -video_size $($b.Width)x$($b.Height) -draw_mouse 0 -i desktop -c:v libx264 -preset ultrafast -crf 30 -pix_fmt yuv420p `"$tmp\$name`""
  $psi.UseShellExecute = $false; $psi.RedirectStandardInput = $true; $psi.CreateNoWindow = $true
  [System.Diagnostics.Process]::Start($psi)
}
$recs = @()
if ($tab) { $recs += Start-Rec $tab 'rec_tablet.mp4' }
$recs += Start-Rec $main 'rec_main.mp4'

$log = Join-Path $tmp 'run.log'
Push-Location $repo
try {
  $env:PYTHONIOENCODING = 'utf-8'
  $ErrorActionPreference = 'Continue'   # 파이썬 stderr 줄이 PS 5.1 에서 오류로 바뀌어 실행 중에 스크립트가 끊기지 않게
  [Console]::OutputEncoding = [System.Text.Encoding]::UTF8   # 파이썬 utf-8 출력을 PS 5.1 이 깨뜨리지 않게 (실행 폴더 줄 찾기)
  python -u -m backend.supervisor.run "frontend\public\assets\rendered_tiles\$($Tile.Substring(0,1))\${Tile}_tab.jpg" --tile $Tile --detect $Detect --arm real --port $Port --quadrant $Quadrant --backend http://127.0.0.1:8000 @Rest 2>&1 | Tee-Object -FilePath $log
} finally {
  Pop-Location
  foreach ($p in $recs) { try { $p.StandardInput.Write('q'); $p.StandardInput.Close() } catch {} }   # q = ffmpeg 정상 종료 (mp4 마무리)
  foreach ($p in $recs) { if (-not $p.WaitForExit(15000)) { $p.Kill() } }
  $outDir = (Select-String -Path $log -Pattern '실행 폴더: (.+)$' | Select-Object -First 1).Matches.Groups[1].Value
  if ($outDir -and (Test-Path $outDir)) {
    Move-Item "$tmp\*" $outDir -Force
    Remove-Item $tmp -Force
    Write-Host "녹화·로그: $outDir"
  } else {
    Write-Host "실행 폴더를 못 찾아 녹화는 $tmp 에 남겨 둠"
  }
}
