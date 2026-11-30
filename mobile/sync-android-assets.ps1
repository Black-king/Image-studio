$ErrorActionPreference = "Stop"

# The WebView ships the Astryx build. `mobile/web-react` writes it directly into
# the Android asset folder, so this script only verifies (or, when asked, rebuilds)
# it -- copying the legacy `mobile/web` page here would overwrite the new UI.
$root = Split-Path -Parent $PSScriptRoot
$webReact = Join-Path $root "mobile\web-react"
$target = Join-Path $root "mobile\android\app\src\main\assets\www"
$entry = Join-Path $target "index.html"

if ($args -contains "-Rebuild" -or -not (Test-Path $entry)) {
  Write-Host "Building the Astryx UI with Vite..."
  if (-not (Test-Path (Join-Path $webReact "node_modules"))) {
    & npm --prefix $webReact install
    if ($LASTEXITCODE -ne 0) { throw "npm install failed in $webReact" }
  }
  & npm --prefix $webReact run build
  if ($LASTEXITCODE -ne 0) { throw "vite build failed in $webReact" }
}

if (-not (Test-Path $entry)) {
  throw "No built UI at $target. Run: cd mobile\web-react; npm run build"
}

$html = Get-Content -Raw $entry
if ($html -match 'type="module"') {
  throw "index.html still loads an ES module; the WebView needs the classic IIFE build (see mobile\web-react\vite.config.js)."
}

$stamp = (Get-Item $entry).LastWriteTime
Write-Host "Using the Astryx UI built at ${stamp}: ${target}"