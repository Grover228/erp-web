param([Parameter(Mandatory=$true)][ValidatePattern('^[0-9a-f]{40}$')][string]$Commit)
# Streetstream ERP: upgrade only the existing Windows print-server directory.
# Run from the directory containing server.js, raw-print.ps1 and package.json.
$ErrorActionPreference = 'Stop'
if (!(Test-Path -LiteralPath '.\server.js') -or !(Test-Path -LiteralPath '.\raw-print.ps1') -or !(Test-Path -LiteralPath '.\package.json')) {
    throw 'Open PowerShell in the existing print-server directory first.'
}
if (Get-NetTCPConnection -LocalPort 3001 -State Listen -ErrorAction SilentlyContinue) {
    throw 'Stop the existing print server (Ctrl+C in its console) before updating.'
}
$base = "https://raw.githubusercontent.com/Grover228/erp-web/$Commit/print-server"
$files = @('server.js', 'label-renderer.js', 'product-labels.cjs', 'test-package-raster.cjs', 'package.json', 'package-lock.json')
$stage = Join-Path $env:TEMP ('erp-print-update-' + [Guid]::NewGuid().ToString('N'))
$backup = Join-Path (Get-Location).Path ('backup-print-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
New-Item -ItemType Directory -Path $stage, $backup | Out-Null
$applied = $false
$reinstall = $false
try {
    foreach ($file in $files) {
        Invoke-WebRequest -UseBasicParsing -Uri "$base/$file" -OutFile (Join-Path $stage $file)
    }
    foreach ($file in @('package.json','package-lock.json')) {
        if (!(Test-Path -LiteralPath $file)) { $reinstall = $true }
        elseif ((Get-FileHash -LiteralPath $file).Hash -ne (Get-FileHash -LiteralPath (Join-Path $stage $file)).Hash) { $reinstall = $true }
    }
    foreach ($module in @('bwip-js','puppeteer-core','pngjs','express','iconv-lite')) {
        if (!(Test-Path -LiteralPath ".\node_modules\$module\package.json")) { $reinstall = $true }
    }
    foreach ($file in @('server.js','label-renderer.js','product-labels.cjs','test-package-raster.cjs')) {
        & node.exe --check (Join-Path $stage $file)
        if ($LASTEXITCODE -ne 0) { throw "Invalid JavaScript in $file" }
    }
    foreach ($file in $files) {
        if (Test-Path -LiteralPath $file) { Copy-Item -LiteralPath $file -Destination $backup }
    }
    $applied = $true
    foreach ($file in $files) { Copy-Item -LiteralPath (Join-Path $stage $file) -Destination $file -Force }
    if ($reinstall) {
        & npm.cmd ci --no-audit --no-fund
        if ($LASTEXITCODE -ne 0) { throw 'npm ci failed' }
    } else { Write-Host 'Dependencies unchanged; npm install skipped.' }
    & node.exe -e "require('./label-renderer').browserPath(); require('pngjs'); require('./product-labels.cjs').ean13('2042288000653'); console.log('Renderer ready')"
    if ($LASTEXITCODE -ne 0) { throw 'Microsoft Edge or Chrome is unavailable' }
    & node.exe .\test-package-raster.cjs
    if ($LASTEXITCODE -ne 0) { throw 'Package label raster smoke failed; no jobs sent' }
    Write-Host 'UPDATE OK: 2026-12-25-native-raster-product-v3' -ForegroundColor Green
    Write-Host "Backup: $backup"
} catch {
    if ($applied) {
        Write-Warning 'Update failed; restoring previous files and dependencies.'
        foreach ($file in $files) {
            $old = Join-Path $backup $file
            if (Test-Path -LiteralPath $old) { Copy-Item -LiteralPath $old -Destination $file -Force }
            elseif (Test-Path -LiteralPath $file) { Remove-Item -LiteralPath $file -Force }
        }
        if ($reinstall) {
            & npm.cmd ci --no-audit --no-fund
            if ($LASTEXITCODE -ne 0) { Write-Warning 'Previous dependencies could not be reinstalled; do not start the service yet.' }
        }
    }
    throw
} finally {
    Remove-Item -LiteralPath $stage -Recurse -Force -ErrorAction SilentlyContinue
}
