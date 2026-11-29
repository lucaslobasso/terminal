<#
.SYNOPSIS
  Installs (or updates, or removes) the Terminal Windows client for the current user, from dist-windows\Terminal.

.DESCRIPTION
  Copies the bundle built by publish.ps1 to %LOCALAPPDATA%\Programs\Terminal and adds a Start menu
  shortcut named "Terminal". Writes %LOCALAPPDATA%\Terminal\terminal.json (the server address) only
  when it does not exist yet. Installs only the client: never a server. No admin rights needed.

.EXAMPLE
  pwsh windows/publish.ps1; pwsh windows/install.ps1
  pwsh windows/install.ps1 -DesktopShortcut
  pwsh windows/install.ps1 -Uninstall

.PARAMETER DeviceKey
  The PIN gate's device key (the server's TRANSIT_DEVICE_KEY), written to terminal.json as "deviceKey" so this
  app skips the web sign-in. Without it the script reads TRANSIT_DEVICE_KEY from the personal-arr .env
  (Documents\GitHub\personal-arr\.env, or the file named in $env:TRANSIT_ENV_FILE). The key is never printed;
  every other value in terminal.json is kept. No key found: terminal.json is left as it is.
#>
param(
  [switch]$DesktopShortcut,
  [switch]$Uninstall,
  [string]$DeviceKey
)
$ErrorActionPreference = 'Stop'
$root = Resolve-Path (Join-Path $PSScriptRoot '..')
$src = Join-Path $root 'dist-windows\Terminal'
$dest = Join-Path $env:LOCALAPPDATA 'Programs\Terminal'
$data = Join-Path $env:LOCALAPPDATA 'Terminal'
$startLnk = Join-Path ([Environment]::GetFolderPath('Programs')) 'Terminal.lnk'
$deskLnk = Join-Path ([Environment]::GetFolderPath('Desktop')) 'Terminal.lnk'

function Stop-Terminal {
  # Only processes that run from the install folder (not a dev build elsewhere).
  Get-Process Terminal -ErrorAction SilentlyContinue |
    Where-Object { $_.Path -and $_.Path.StartsWith($dest, [StringComparison]::OrdinalIgnoreCase) } |
    ForEach-Object { $_.CloseMainWindow() | Out-Null; if (-not $_.WaitForExit(3000)) { $_.Kill($true) } }
}

if ($Uninstall) {
  Stop-Terminal
  Remove-Item $startLnk, $deskLnk -ErrorAction SilentlyContinue
  Remove-Item -Recurse -Force $dest -ErrorAction SilentlyContinue
  Write-Host "Removed $dest and the shortcuts. terminal.json, the window position and the WebView2 cache in $data were kept; delete that folder to remove them too."
  return
}

if (-not (Test-Path (Join-Path $src 'Terminal.exe'))) { throw "No bundle in $src. Run windows/publish.ps1 first." }

Stop-Terminal
New-Item -ItemType Directory -Force $dest, $data | Out-Null
# The settings live in the data folder (kept across updates); the bundle's copy is only the template.
Copy-Item -Recurse -Force (Join-Path $src '*') $dest -Exclude 'terminal.json'
$json = Join-Path $data 'terminal.json'
if (-not (Test-Path $json)) { Copy-Item (Join-Path $src 'terminal.json') $json }

# PIN gate device key: from -DeviceKey, else TRANSIT_DEVICE_KEY in the personal-arr .env. Merged into terminal.json.
if (-not $DeviceKey) {
  $envFile = if ($env:TRANSIT_ENV_FILE) { $env:TRANSIT_ENV_FILE } else { Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'GitHub\personal-arr\.env' }
  if (Test-Path $envFile) {
    $line = Get-Content $envFile | Where-Object { $_ -match '^\s*TRANSIT_DEVICE_KEY\s*=' } | Select-Object -Last 1
    if ($line) { $DeviceKey = ($line -replace '^\s*TRANSIT_DEVICE_KEY\s*=\s*', '').Trim().Trim('"').Trim("'") }
  }
}
if ($DeviceKey) {
  $cfg = [ordered]@{}
  $raw = Get-Content $json -Raw -ErrorAction SilentlyContinue
  if ($raw) { (ConvertFrom-Json $raw -AsHashtable).GetEnumerator() | ForEach-Object { $cfg[$_.Key] = $_.Value } }
  if ($cfg['deviceKey'] -ne $DeviceKey) {
    $cfg['deviceKey'] = $DeviceKey
    $cfg | ConvertTo-Json -Depth 5 | Set-Content -Path $json -Encoding utf8
  }
  Write-Host 'PIN gate device key saved to terminal.json (not shown).'
} else {
  Write-Host 'No device key (-DeviceKey or TRANSIT_DEVICE_KEY): the app will show the web PIN screen if the server gate is on.' -ForegroundColor Yellow
}

$shell = New-Object -ComObject WScript.Shell
foreach ($lnk in @($startLnk) + $(if ($DesktopShortcut) { @($deskLnk) } else { @() })) {
  $s = $shell.CreateShortcut($lnk)
  $s.TargetPath = Join-Path $dest 'Terminal.exe'
  $s.WorkingDirectory = $dest
  $s.Description = 'Terminal - series, anime and movies (client of the Terminal Docker server)'
  $s.Save()
}
Write-Host "Installed to $dest (Start menu: Terminal). It shows the server in $json." -ForegroundColor Green
