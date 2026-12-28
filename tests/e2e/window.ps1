# Hilfsprozess für app.mjs und measure.mjs. Liest je Zeile einen Befehl und antwortet mit einer Zeile JSON:
#   info <pid>                      Lage, Sichtbarkeit und Elternfenster des Hauptfensters
#   close <pid>                     Schliessen-Kreuz
#   move <pid> <x> <y> <b> <h>      Fenster verschieben
#   minimize <pid>                  Minimieren
#   usage <pid>                     Rechenzeit, Speicher und Grafiklast samt aller Unterprozesse
#   wallpaper                       Pfad des Hintergrundbilds
#   autostart                       Namen der Autostart-Einträge
Add-Type -Namespace W -Name U -MemberDefinition @'
[StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
public delegate bool Cb(IntPtr h, IntPtr p);
[DllImport("user32.dll")] public static extern bool EnumWindows(Cb cb, IntPtr p);
[DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr h, Cb cb, IntPtr p);
[DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
[DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr h, System.Text.StringBuilder s, int n);
[DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, System.Text.StringBuilder s, int n);
[DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
[DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
[DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr h, uint f);
[DllImport("user32.dll")] public static extern IntPtr GetDesktopWindow();
[DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
[DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
[DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr a, int x, int y, int w, int hh, uint f);
[DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr c);
static string Cls(IntPtr h) { var s = new System.Text.StringBuilder(256); GetClassName(h, s, 256); return s.ToString(); }
static string Txt(IntPtr h) { var s = new System.Text.StringBuilder(256); GetWindowText(h, s, 256); return s.ToString(); }
public static IntPtr Find(uint id) {
  IntPtr hit = IntPtr.Zero;
  Cb see = (h, p) => { uint o; GetWindowThreadProcessId(h, out o); if (o == id && Txt(h) == "Sakura Vinyl" && Cls(h).IndexOf("Tray") < 0) { hit = h; return false; } return true; };
  EnumWindows(see, IntPtr.Zero);
  if (hit == IntPtr.Zero) EnumWindows((h, p) => { string c = Cls(h); if (c == "Progman" || c == "WorkerW") EnumChildWindows(h, see, IntPtr.Zero); return hit == IntPtr.Zero; }, IntPtr.Zero);
  return hit;
}
public static string Parent(IntPtr h) { IntPtr a = GetAncestor(h, 1); return a == GetDesktopWindow() ? "" : Cls(a); }
'@
[void][W.U]::SetProcessDpiAwarenessContext([IntPtr](-4))
function Get-Usage([int]$root) {
  $all = Get-CimInstance Win32_Process -Property ProcessId, ParentProcessId, KernelModeTime, UserModeTime, PrivatePageCount
  $ids = @($root)
  do { $n = $ids.Count; $ids = @($ids + @($all | Where-Object { $ids -contains $_.ParentProcessId } | ForEach-Object { [int]$_.ProcessId }) | Select-Object -Unique) } while ($ids.Count -gt $n)
  $mine = $all | Where-Object { $ids -contains $_.ProcessId }
  $own = { $ids -contains [int]($_.Name -replace '^pid_(\d+)_.*', '$1') }
  $load = Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUEngine | Where-Object { $_.Name -like '*engtype_3D' } | Where-Object $own
  $mem = Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUProcessMemory | Where-Object $own
  @{
    cpuMs = [int64](($mine | ForEach-Object { $_.KernelModeTime + $_.UserModeTime } | Measure-Object -Sum).Sum / 10000)
    privateMb = [int](($mine | Measure-Object PrivatePageCount -Sum).Sum / 1MB)
    gpu = [int]($load | Measure-Object UtilizationPercentage -Sum).Sum
    gpuMb = [int](($mem | ForEach-Object { $_.DedicatedUsage + $_.SharedUsage } | Measure-Object -Sum).Sum / 1MB)
  }
}
function Get-Answer([string[]]$c) {
  if ($c[0] -eq 'usage') { return Get-Usage ([int]$c[1]) }
  if ($c[0] -eq 'wallpaper') { return (Get-ItemProperty 'HKCU:\Control Panel\Desktop').WallPaper }
  if ($c[0] -eq 'autostart') { return (Get-Item 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run').Property -join ';' }
  $h = [W.U]::Find([uint32]$c[1])
  if ($h -eq [IntPtr]::Zero) { return $null }
  if ($c[0] -eq 'close') { [void][W.U]::PostMessage($h, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero) }
  if ($c[0] -eq 'minimize') { [void][W.U]::ShowWindow($h, 6) }
  if ($c[0] -eq 'move') { [void][W.U]::SetWindowPos($h, [IntPtr]::Zero, [int]$c[2], [int]$c[3], [int]$c[4], [int]$c[5], 0x0014) }
  $r = New-Object W.U+RECT
  [void][W.U]::GetWindowRect($h, [ref]$r)
  @{ x = $r.L; y = $r.T; width = $r.R - $r.L; height = $r.B - $r.T; visible = [W.U]::IsWindowVisible($h); parent = [W.U]::Parent($h) }
}
[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false
while ($null -ne ($line = [Console]::In.ReadLine())) {
  $a = Get-Answer ($line -split ' ')
  [Console]::Out.WriteLine($(if ($null -eq $a) { 'null' } else { ConvertTo-Json -Compress -InputObject $a }))
}
