# Aktiviert die portable Toolchain für die aktuelle PowerShell-Sitzung:
#   . .\scripts\env.ps1
$tc = Join-Path (Split-Path -Parent $PSScriptRoot) '.toolchain'
$env:RUSTUP_HOME = "$tc\rustup"
$env:CARGO_HOME = "$tc\cargo"
$env:npm_config_cache = "$tc\npm-cache"
$env:npm_config_update_notifier = 'false'
$env:PATH = "$tc\node;$tc\cargo\bin;$tc\w64devkit\bin;$tc\git\cmd;$tc\ktx\bin;$env:PATH"
# Gebaute Programme sollen keine lokalen Ordnerpfade (und damit Benutzernamen) enthalten
$env:CARGO_ENCODED_RUSTFLAGS = "--remap-path-prefix=$(Split-Path -Parent $PSScriptRoot)=sakura-vinyl"
