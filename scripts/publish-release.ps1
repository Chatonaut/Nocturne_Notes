$ErrorActionPreference = 'Stop'
if ($env:GITHUB_EVENT_NAME -cne 'push' -or $env:GITHUB_REF -cne 'refs/heads/main') {
  throw 'Stable publication must run from a push to main'
}
$releaseTag = 'v3.0.0'
$repo = $env:GITHUB_REPOSITORY
$assetNames = @('Nocturne.Notes.Setup.exe', 'Nocturne.Notes.Portable.exe', 'SHA256SUMS.txt')
foreach ($asset in $assetNames) {
  if (!(Test-Path -LiteralPath (Join-Path 'release-assets' $asset) -PathType Leaf)) { throw "Missing $asset" }
}
function Verify-Checksums($directory) {
  $names = @($assetNames | Where-Object { $_.EndsWith('.exe') })
  $lines = @(Get-Content -LiteralPath (Join-Path $directory 'SHA256SUMS.txt'))
  if ($lines.Length -ne $names.Length) { throw 'Invalid checksum manifest length' }
  foreach ($name in $names) {
    $hash = (Get-FileHash -LiteralPath (Join-Path $directory $name) -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($lines -cnotcontains "$hash  $name") { throw "Invalid checksum: $name" }
  }
}
Verify-Checksums 'release-assets'

# Reuse a draft only when it belongs to the exact stable build being retried.
$existing = gh release view $releaseTag --repo $repo --json isDraft,targetCommitish 2>$null
if ($LASTEXITCODE -eq 0) {
  $release = $existing | ConvertFrom-Json
  if (!$release.isDraft -or $release.targetCommitish -cne $env:GITHUB_SHA) { throw 'A release for this tag already exists' }
} else {
  gh release create $releaseTag --repo $repo --target $env:GITHUB_SHA --draft --title 'Nocturne Notes 3.0' --notes-file RELEASE_NOTES.md
  if ($LASTEXITCODE -ne 0) { throw 'Could not create release draft' }
}
$paths = @($assetNames | ForEach-Object { Join-Path 'release-assets' $_ })
gh release upload $releaseTag @paths --repo $repo --clobber
if ($LASTEXITCODE -ne 0) { throw 'Could not upload release assets' }
gh release download $releaseTag --repo $repo --dir release-verification
if ($LASTEXITCODE -ne 0) { throw 'Could not download uploaded assets' }
Verify-Checksums 'release-verification'
if ((Get-FileHash 'release-assets/SHA256SUMS.txt').Hash -cne (Get-FileHash 'release-verification/SHA256SUMS.txt').Hash) {
  throw 'Uploaded checksum manifest differs from the build'
}

gh release edit $releaseTag --repo $repo --draft=false --latest
if ($LASTEXITCODE -ne 0) { throw 'Could not publish the verified release' }
