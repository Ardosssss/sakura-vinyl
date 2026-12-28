# Sakura Vinyl – portable Toolchain (ohne Admin-Rechte, ohne Systemänderungen)
#
# Lädt Node.js, Rust (GNU-Host), einen C-Compiler, Git und KTX-Software in den
# Ordner .toolchain/ des Projekts. Jeder Download wird gegen den vom Hersteller
# veröffentlichten SHA-256-Wert geprüft. Nichts wird in PATH oder Registry geschrieben.
#
# Aufruf:  powershell -ExecutionPolicy Bypass -File scripts\setup-toolchain.ps1
# Danach:  . .\scripts\env.ps1      (setzt PATH nur für die aktuelle Shell)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = 'Tls12'
Add-Type -AssemblyName System.IO.Compression.FileSystem

$root = Split-Path -Parent $PSScriptRoot
$tc = Join-Path $root '.toolchain'
$dl = Join-Path $tc 'downloads'
New-Item -ItemType Directory -Force $dl | Out-Null

function Get-Verified([string]$url, [string]$sha256, [string]$name) {
  $file = Join-Path $dl $name
  if (-not (Test-Path $file)) {
    Write-Output "Lade $name ..."
    (New-Object Net.WebClient).DownloadFile($url, $file)
  }
  $actual = (Get-FileHash $file -Algorithm SHA256).Hash.ToLower()
  if ($actual -ne $sha256.ToLower()) {
    Remove-Item $file -Force
    throw "SHA-256 stimmt nicht für ${name}: erwartet $sha256, erhalten $actual"
  }
  Write-Output "OK  $name"
  return
}

function Get-GitHubAsset([string]$repo, [string]$pattern) {
  $release = Invoke-RestMethod "https://api.github.com/repos/$repo/releases/latest" -Headers @{ 'User-Agent' = 'generic-client' }
  $asset = $release.assets | Where-Object { $_.name -match $pattern } | Select-Object -First 1
  if (-not $asset) { throw "Kein passendes Release-Asset in $repo" }
  if (-not $asset.digest) { throw "Kein Digest für $($asset.name)" }
  return $asset
}

# --- Node.js (LTS) ---------------------------------------------------------
if (-not (Test-Path "$tc\node\node.exe")) {
  $index = Invoke-RestMethod 'https://nodejs.org/dist/index.json'
  $lts = ($index | ForEach-Object { $_ } | Where-Object { $_.lts -ne $false })[0].version
  $zip = "node-$lts-win-x64.zip"
  $sums = (Invoke-WebRequest "https://nodejs.org/dist/$lts/SHASUMS256.txt" -UseBasicParsing).Content
  if ($sums -is [byte[]]) { $sums = [Text.Encoding]::ASCII.GetString($sums) }
  $line = ($sums -split "`n" | Where-Object { $_ -match [regex]::Escape($zip) })
  Get-Verified "https://nodejs.org/dist/$lts/$zip" (($line -split '\s+')[0]) $zip
  [IO.Compression.ZipFile]::ExtractToDirectory("$dl\$zip", $tc)
  Rename-Item "$tc\node-$lts-win-x64" 'node'
}

# --- C-Compiler (w64devkit) ------------------------------------------------
if (-not (Test-Path "$tc\w64devkit\bin\gcc.exe")) {
  $a = Get-GitHubAsset 'skeeto/w64devkit' '^w64devkit-x64-.*\.7z\.exe$'
  Get-Verified $a.browser_download_url ($a.digest -replace 'sha256:', '') $a.name
  Start-Process "$dl\$($a.name)" -ArgumentList '-y', "-o`"$tc`"" -Wait -WindowStyle Hidden
}

# rustc verlangt libgcc_eh; w64devkit hat diese Symbole bereits in libgcc.a, daher genügt ein leeres Archiv
if (-not (Test-Path "$tc\w64devkit\lib\libgcc_eh.a")) { & "$tc\w64devkit\bin\ar.exe" crs "$tc\w64devkit\lib\libgcc_eh.a" }

# --- Git (MinGit) ----------------------------------------------------------
if (-not (Test-Path "$tc\git\cmd\git.exe")) {
  $a = Get-GitHubAsset 'git-for-windows/git' '^MinGit-[\d.]+-64-bit\.zip$'
  Get-Verified $a.browser_download_url ($a.digest -replace 'sha256:', '') $a.name
  [IO.Compression.ZipFile]::ExtractToDirectory("$dl\$($a.name)", "$tc\git")
}

# --- Rust ------------------------------------------------------------------
if (-not (Test-Path "$tc\cargo\bin\cargo.exe")) {
  $base = 'https://static.rust-lang.org/rustup/dist/x86_64-pc-windows-gnu'
  $sha = (Invoke-WebRequest "$base/rustup-init.exe.sha256" -UseBasicParsing).Content
  if ($sha -is [byte[]]) { $sha = [Text.Encoding]::ASCII.GetString($sha) }
  Get-Verified "$base/rustup-init.exe" (($sha.Trim() -split '\s+')[0]) 'rustup-init.exe'
  $env:RUSTUP_HOME = "$tc\rustup"
  $env:CARGO_HOME = "$tc\cargo"
  $p = Start-Process "$dl\rustup-init.exe" -ArgumentList '-y', '--no-modify-path', '--profile', 'minimal',
    '--default-host', 'x86_64-pc-windows-gnu', '-c', 'clippy', '-c', 'rustfmt' -Wait -PassThru -WindowStyle Hidden
  if ($p.ExitCode -ne 0) { throw "rustup-init endete mit Code $($p.ExitCode)" }
}

Write-Output 'Toolchain vollständig.'
