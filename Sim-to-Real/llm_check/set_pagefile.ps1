# 페이지 파일을 C: 에 48 GB 고정 (관리자 권한 필요, 적용은 재부팅 뒤)
$log = "C:\Users\samsung\Desktop\Sim-to-Real\llm_check\set_pagefile.log"
try {
    $cs = Get-CimInstance Win32_ComputerSystem
    Set-CimInstance -InputObject $cs -Property @{AutomaticManagedPagefile = $false}
    $pf = Get-CimInstance Win32_PageFileSetting | Where-Object { $_.Name -like 'C:*' }
    if ($pf) { Set-CimInstance -InputObject $pf -Property @{InitialSize = 49152; MaximumSize = 49152} }
    else { New-CimInstance -ClassName Win32_PageFileSetting -Property @{Name = 'C:\pagefile.sys'; InitialSize = 49152; MaximumSize = 49152} | Out-Null }
    $r = Get-CimInstance Win32_PageFileSetting | ForEach-Object { "$($_.Name) 초기 $($_.InitialSize) MB 최대 $($_.MaximumSize) MB" }
    "성공: " + ($r -join "; ") + " · 자동관리=" + (Get-CimInstance Win32_ComputerSystem).AutomaticManagedPagefile | Out-File $log -Encoding utf8
} catch { "실패: $_" | Out-File $log -Encoding utf8 }
