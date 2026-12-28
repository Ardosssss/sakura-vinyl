# Rendert Landschaften in Endqualität, aufgeteilt in senkrechte Streifen:
#   scripts\render-tiles.ps1 -Jobs 'spring:bg','spring:fg'
# Fertige Streifen bleiben erhalten; nach einer Unterbrechung geht es beim nächsten weiter.
# Läuft nur am Netzteil und mit genügend freiem Speicher, sonst wartet das Skript.
param(
  [string[]]$Jobs, [int]$Width = 5120, [int]$Samples = 40, [int]$Tiles = 4,
  [int]$Threads = 10, [string]$Prefix = 'final', [int]$MinFreeMB = 2500
)
Add-Type -AssemblyName System.Windows.Forms
$root = Split-Path $PSScriptRoot
$inv = [Globalization.CultureInfo]::InvariantCulture
# Überlappung, damit Entrauscher und Pixelfilter an den Nähten denselben Bildinhalt sehen
$overlap = 32 / $Width

function Wait-Ready {
  $told = $false
  while ($true) {
    $ac = [System.Windows.Forms.SystemInformation]::PowerStatus.PowerLineStatus -eq 'Online'
    $free = (Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory / 1KB
    if ($ac -and $free -ge $MinFreeMB) { return }
    if (-not $told) { "{0:HH:mm} wartet (Netzteil: {1}, frei: {2:n0} MB)" -f (Get-Date), $ac, $free; $told = $true }
    Start-Sleep -Seconds 60
  }
}

foreach ($j in $Jobs) {
  $s, $l = $j -split ':'
  for ($i = 0; $i -lt $Tiles; $i++) {
    $out = "$root\.render\${Prefix}_${s}_${l}_t$i"
    if (Test-Path "$out.exr") { "$j Streifen $i schon vorhanden"; continue }
    Wait-Ready
    $x0 = [Math]::Max([double]0, $i / $Tiles - $overlap)
    $x1 = [Math]::Min([double]1, ($i + 1) / $Tiles + $overlap)
    $crop = [string]::Format($inv, '{0:0.######},{1:0.######},0,1', $x0, $x1)
    $t = Get-Date
    # Erst unter vorläufigem Namen, damit ein abgebrochener Streifen nicht als fertig gilt
    & "$PSScriptRoot\render.ps1" -Season $s -Layer $l -Width $Width -Samples $Samples -Threads $Threads -Crop $crop -Out "$out.part" | Out-Null
    $done = Test-Path "$out.part.exr"
    if ($done) { Move-Item -LiteralPath "$out.part.exr" "$out.exr" }
    "{0:HH:mm} {1} Streifen {2}: {3:n0} s, {4}" -f (Get-Date), $j, $i, ((Get-Date) - $t).TotalSeconds, $(if ($done) { 'fertig' } else { "FEHLER, siehe $out.part.err" })
  }
}
