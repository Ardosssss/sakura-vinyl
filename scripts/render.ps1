# Rendert eine Landschaftsebene mit niedriger Prozesspriorität, damit der Rechner nutzbar bleibt.
#   scripts\render.ps1 -Season spring -Layer bg -Width 6144 -Samples 128
param(
  [string]$Season = 'spring', [string]$Layer = 'bg', [int]$Width = 1024, [int]$Samples = 24,
  [string]$Out = '', [string]$Crop = '', [int]$Threads = 12,
  [string]$Blender = 'C:\Program Files\Blender Foundation\Blender 5.3\blender.exe'
)
$root = Split-Path -Parent $PSScriptRoot
if (-not $Out) { $Out = "$root\.render\${Season}_$Layer" }
New-Item -ItemType Directory -Force "$root\.render" | Out-Null
$a = @('-b', '--factory-startup', '--python', "`"$root\blender\landscape.py`"", '--', '--season', $Season, '--layer', $Layer,
  '--width', $Width, '--samples', $Samples, '--out', "`"$Out`"", '--threads', $Threads)
if ($Crop) { $a += @('--crop', $Crop) }
$p = Start-Process $Blender -ArgumentList $a -PassThru -WindowStyle Hidden -RedirectStandardOutput "$Out.log" -RedirectStandardError "$Out.err"
$p.PriorityClass = 'Idle'
$p.WaitForExit()
Get-Content "$Out.log" | Select-String -Pattern '^\[|Error|Saved' | Select-Object -Last 5
Get-Content "$Out.err" | Select-String -Pattern 'Error|Traceback|line \d+' | Select-Object -Last 8
