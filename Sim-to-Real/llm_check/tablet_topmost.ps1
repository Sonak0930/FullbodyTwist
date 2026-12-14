# 태블릿 작업판 크롬 창(.tablet_chrome 프로필)을 항상 맨 위로 고정 (모니터 하나일 때 다른 창이 덮지 않게). 풀기: -Off
param([switch]$Off)
Add-Type @"
using System; using System.Runtime.InteropServices; using System.Collections.Generic; using System.Text;
public class TabTop {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr a, int x, int y, int cx, int cy, uint f);
  public static List<string> Set(HashSet<uint> pids, bool on) {
    var r = new List<string>();
    EnumWindows((h, l) => { uint p; GetWindowThreadProcessId(h, out p);
      if (pids.Contains(p) && IsWindowVisible(h)) { var sb = new StringBuilder(256); GetWindowText(h, sb, 256);
        r.Add(sb.ToString() + " -> " + SetWindowPos(h, new IntPtr(on ? -1 : -2), 0, 0, 0, 0, 0x13)); }
      return true; }, IntPtr.Zero);
    return r;
  }
}
"@
$pids = New-Object 'System.Collections.Generic.HashSet[uint32]'
Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" | Where-Object { $_.CommandLine -match 'tablet_chrome' } | ForEach-Object { [void]$pids.Add([uint32]$_.ProcessId) }
[TabTop]::Set($pids, -not $Off)
