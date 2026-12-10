$ErrorActionPreference = 'Stop'
if ($env:GITHUB_EVENT_NAME -cne 'workflow_dispatch' -or $env:GITHUB_REF -cne 'refs/heads/main') {
  throw 'Stable publication requires an explicit dispatch from main'
}
$releaseTag = 'v3.1.0'
$repo = $env:GITHUB_REPOSITORY
$sha = $env:NOCTURNE_VERIFIED_SHA
$runId = $env:NOCTURNE_VERIFIED_RUN
if ($runId -cnotmatch '^[1-9][0-9]*$' -or $sha -cnotmatch '^[0-9a-f]{40}$' -or $sha -cne $env:GITHUB_SHA) {
  throw 'Expected a verified run ID and the current main commit'
}
function Invoke-GitHub {
  $result = & gh @args
  if ($LASTEXITCODE -ne 0) { throw "GitHub CLI failed: $($args[0]) $($args[1])" }
  $result
}
$run = Invoke-GitHub api "repos/$repo/actions/runs/$runId" | ConvertFrom-Json
if ($run.head_sha -cne $sha -or $run.head_branch -cne 'main' -or $run.status -cne 'completed' -or $run.conclusion -cne 'success' -or $run.path -cne '.github/workflows/windows.yml') {
  throw 'The selected run is not the successful Windows build for this SHA'
}
$releases = Invoke-GitHub release list --repo $repo --limit 100 --json tagName | ConvertFrom-Json
if ($releaseTag -cin $releases.tagName) { throw "Existing release for $releaseTag" }
$refs = Invoke-GitHub api "repos/$repo/git/matching-refs/tags/$releaseTag" | ConvertFrom-Json
if ("refs/tags/$releaseTag" -cin $refs.ref) { throw "Existing tag $releaseTag" }
Invoke-GitHub run download $runId --repo $repo --name 'Nocturne-Notes-3.1.0-Windows-x64' --dir release-assets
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

Invoke-GitHub api --method POST "repos/$repo/git/refs" -f "ref=refs/tags/$releaseTag" -f "sha=$sha" --silent
$tag = Invoke-GitHub api "repos/$repo/git/ref/tags/$releaseTag" | ConvertFrom-Json
if ($tag.object.type -cne 'commit' -or $tag.object.sha -cne $sha) { throw 'Release tag does not match the verified SHA' }
Invoke-GitHub release create $releaseTag --repo $repo --verify-tag --draft --title 'Nocturne Notes 3.1.0' --notes-file RELEASE_NOTES.md
$paths = @($assetNames | ForEach-Object { Join-Path 'release-assets' $_ })
Invoke-GitHub release upload $releaseTag @paths --repo $repo
Invoke-GitHub release download $releaseTag --repo $repo --dir release-verification
Verify-Checksums 'release-verification'
if ((Get-FileHash 'release-assets/SHA256SUMS.txt').Hash -cne (Get-FileHash 'release-verification/SHA256SUMS.txt').Hash) {
  throw 'Uploaded checksum manifest differs from the build'
}

Invoke-GitHub release edit $releaseTag --repo $repo --draft=false --latest
Invoke-GitHub release download $releaseTag --repo $repo --dir published-verification
Verify-Checksums 'published-verification'
if ((Get-FileHash 'release-assets/SHA256SUMS.txt').Hash -cne (Get-FileHash 'published-verification/SHA256SUMS.txt').Hash) {
  throw 'Published checksum manifest differs from the verified build'
}
$latest = Invoke-GitHub api "repos/$repo/releases/latest" | ConvertFrom-Json
if ($latest.tag_name -cne $releaseTag -or $latest.name -cne 'Nocturne Notes 3.1.0' -or $latest.draft -or $latest.prerelease) { throw 'Unexpected latest release metadata' }
