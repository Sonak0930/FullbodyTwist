# Tablet watchdog: every 15 s check fullscreen flag, heartbeat age and whether the tablet Chrome window is minimized.
# On a problem: create STOP (no new training round), stop the parent script (the running arm job finishes its round and goes home), log why. ASCII only.
param([int]$Parent)
$sp = 'C:\Users\samsung\AppData\Local\Temp\claude\s\490895940773\scratchpad'
Add-Type @"
using System; using System.Runtime.InteropServices; using System.Collections.Generic;
public class W {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
  public static List<bool> Iconic(HashSet<uint> pids) {
    var r = new List<bool>();
    EnumWindows((h, l) => { uint p; GetWindowThreadProcessId(h, out p); if (pids.Contains(p) && IsWindowVisible(h)) r.Add(IsIconic(h)); return true; }, IntPtr.Zero);
    return r;
  }
}
"@
$lastAlive = Get-Date
while ($true) {
    if (-not (Get-Process -Id $Parent -ErrorAction SilentlyContinue)) { "$(Get-Date -Format HH:mm:ss) parent ended - watchdog exits"; break }
    try { $st = (Invoke-WebRequest -UseBasicParsing -TimeoutSec 5 http://127.0.0.1:8770/api/robot/state).Content | ConvertFrom-Json } catch { $st = $null }
    if ($st -and $st.tablet_alive) { $lastAlive = Get-Date }
    $pids = New-Object 'System.Collections.Generic.HashSet[uint32]'
    Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" | Where-Object { $_.CommandLine -match 'tablet_chrome' } | ForEach-Object { [void]$pids.Add([uint32]$_.ProcessId) }
    $ic = [W]::Iconic($pids)
    $why = $null
    if (-not $st) { $why = 'server not answering' }
    elseif ($st.tablet_screen -and -not $st.tablet_screen.fs) { $why = 'tablet not fullscreen' }
    # heartbeat gaps are not a stop reason: Chrome throttles the page to ~1 beat/min when it thinks the window is covered (12-13/14 false stops)
    elseif ($ic.Count -gt 0 -and -not ($ic -contains $false)) { $why = 'tablet window minimized' }
    if ($why) {
        "$(Get-Date -Format HH:mm:ss) STOP: $why (windows iconic=$($ic -join ','))"
        New-Item -ItemType File -Force "$sp\STOP" | Out-Null
        Set-Content "$sp\STOP_REASON.txt" "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') $why"
        Stop-Process -Id $Parent -Force -ErrorAction SilentlyContinue
        break
    }
    Start-Sleep 15
}
