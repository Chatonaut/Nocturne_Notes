param([switch]$PortableOnly)
$ErrorActionPreference = 'Stop'
$version = (Get-Content -LiteralPath package.json -Raw | ConvertFrom-Json).version
if ($version -cne '3.1.0') { throw "Unexpected release version: $version" }

$locales = @(Get-ChildItem -LiteralPath 'dist/win-unpacked/locales' -Filter '*.pak' | Select-Object -ExpandProperty Name | Sort-Object)
if (($locales -join '|') -cne 'en-US.pak|ru.pak') { throw "Unexpected locales: $($locales -join ', ')" }

$assets = [ordered]@{
  'Nocturne Notes Setup.exe' = 'Nocturne.Notes.Setup.exe'
  'Nocturne Notes Portable.exe' = 'Nocturne.Notes.Portable.exe'
}
if ($PortableOnly) { $assets.Remove('Nocturne Notes Setup.exe') }
$installed = Get-Item -LiteralPath 'dist/win-unpacked/Nocturne Notes.exe'
foreach ($file in @($installed) + @($assets.Keys | ForEach-Object { Get-Item -LiteralPath (Join-Path 'dist' $_) })) {
  if ($file.Length -lt 10000000) { throw "Unexpected executable size: $($file.Name)" }
  $info = $file.VersionInfo
  $productVersion = "$($info.ProductMajorPart).$($info.ProductMinorPart).$($info.ProductBuildPart)"
  if ($productVersion -cne $version -or $info.ProductVersion -cne $version -or $info.FileVersion -cne $version) {
    throw "Unexpected version in $($file.Name): FileVersion=$($info.FileVersion), ProductVersion=$($info.ProductVersion)"
  }
  Write-Host "Verified $($file.Name), product version $($info.ProductVersion)"
}

$dest = Join-Path 'dist' 'release-assets'
New-Item -ItemType Directory -Path $dest -Force | Out-Null
$sums = foreach ($source in $assets.Keys) {
  $name = $assets[$source]
  $target = Join-Path $dest $name
  Copy-Item -LiteralPath (Join-Path 'dist' $source) -Destination $target
  $hash = Get-FileHash -LiteralPath $target -Algorithm SHA256
  "$($hash.Hash.ToLowerInvariant())  $name"
}
$sums | Set-Content -LiteralPath (Join-Path $dest 'SHA256SUMS.txt') -Encoding ascii
Get-Content -LiteralPath (Join-Path $dest 'SHA256SUMS.txt')
