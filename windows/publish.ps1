<#
.SYNOPSIS
  Builds the Windows client: dist-windows\Terminal\ and dist-windows\Terminal-<version>-win-x64.zip.

.DESCRIPTION
  The Windows app is a WebView2 client only: it shows the web client served by the Terminal server
  (Docker, see README). Nothing here builds, bundles or starts a server. The version comes from
  client/package.json. Layout of the bundle:
    Terminal.exe    the app (needs the .NET 11 Desktop Runtime and WebView2, both standard on Windows 11)
    terminal.json   settings: { "server": "http://localhost:7335" } (created with defaults if missing)

.EXAMPLE
  pwsh windows/publish.ps1
#>
$ErrorActionPreference = 'Stop'
$root = Resolve-Path (Join-Path $PSScriptRoot '..')
$out = Join-Path $root 'dist-windows\Terminal'
$version = (Get-Content -Raw (Join-Path $root 'client\package.json') | ConvertFrom-Json).version

function Step($what) { Write-Host "`n== $what" -ForegroundColor Cyan }
function Check($what) { if ($LASTEXITCODE -ne 0) { throw "$what failed (exit $LASTEXITCODE)" } }

Remove-Item -Recurse -Force $out -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force $out | Out-Null

Step "Windows app $version"
dotnet publish (Join-Path $root 'windows\Terminal.Windows') -c Release -o $out --nologo "-p:Version=$version"
Check 'app publish'
Get-ChildItem $out -File | Where-Object { $_.Extension -in '.pdb', '.xml' } | Remove-Item

$json = Join-Path $out 'terminal.json'
if (-not (Test-Path $json)) {
  @'
{
  // The Terminal server to show (the Docker container). On this PC: http://localhost:7335. Elsewhere: http://192.168.1.20:7335
  "server": "http://localhost:7335"
}
'@ | Set-Content -Encoding utf8 $json
}

Step 'Zip'
$zip = Join-Path $root "dist-windows\Terminal-$version-win-x64.zip"
Remove-Item $zip -ErrorAction SilentlyContinue
Compress-Archive -Path (Join-Path $out '*') -DestinationPath $zip
$size = (Get-ChildItem -Recurse $out | Measure-Object Length -Sum).Sum / 1MB
Write-Host ("`nBundle: {0} ({1:N1} MB)`nZip:    {2}" -f $out, $size, $zip) -ForegroundColor Green
