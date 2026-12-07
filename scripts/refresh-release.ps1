$ErrorActionPreference = 'Stop'
if ($env:GITHUB_EVENT_NAME -cne 'push' -or $env:GITHUB_REF -cne 'refs/heads/main' -or $env:GITHUB_SHA -cnotmatch '^[0-9a-f]{40}$') {
  throw 'The release refresh must run from main'
}

$repo = $env:GITHUB_REPOSITORY
$repoPath = "repos/$repo"
$tag = 'v3.0.0'
$tagRead = "$repoPath/git/ref/tags/$tag"
$tagUpdate = "$repoPath/git/refs/tags/$tag"
$releaseTitle = 'Release 3.0'
$assetNames = @('Nocturne.Notes.Setup.exe', 'Nocturne.Notes.Portable.exe', 'SHA256SUMS.txt')
$originals = @{
  'Chatonaut/Nocturne-Notes' = @{
    release = 472455562
    commit = '172f72e598a6e85f7bac6ce682e36a1a5d9f528a'
    assets = @(846034060, 846034059, 846034074)
  }
  'Chatonaut/Nocturne_Notes' = @{
    release = 472451692
    commit = 'be76ceb7fff977ad5dfb000979033eeb35465079'
    assets = @(846023434, 846023438, 846023436)
  }
}
$original = $originals[$repo]
if (!$original) { throw "Unexpected repository: $repo" }
$releasePath = "$repoPath/releases/$($original.release)"

function Invoke-Gh {
  $result = & gh @args
  if ($LASTEXITCODE -ne 0) { throw "GitHub CLI failed: $($args[0]) $($args[1])" }
  $result
}
function Get-Release {
  Invoke-Gh api $releasePath | ConvertFrom-Json
}
function Get-TagCommit {
  Invoke-Gh api $tagRead --jq '.object.sha'
}
function Set-AssetName($assetId, $name) {
  Invoke-Gh api --method PATCH "$repoPath/releases/assets/$assetId" -f "name=$name" --silent
}
function Assert-PublishedFiles($release) {
  foreach ($item in $files) {
    $asset = @($release.assets | Where-Object { $_.name -ceq $item.Name })
    if ($asset.Count -ne 1 -or $asset[0].digest -cne $item.Digest -or $asset[0].state -cne 'uploaded') {
      throw "Published asset does not match the verified build: $($item.Name)"
    }
  }
}

$sums = @(Get-Content -LiteralPath 'release-assets/SHA256SUMS.txt')
if ($sums.Count -ne 2) { throw 'Invalid checksum manifest' }
$shortSha = $env:GITHUB_SHA.Substring(0, 12)
$files = for ($i = 0; $i -lt $assetNames.Count; $i++) {
  $name = $assetNames[$i]
  $hash = (Get-FileHash -LiteralPath "release-assets/$name" -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($name.EndsWith('.exe') -and $sums -cnotcontains "$hash  $name") {
    throw "Invalid build checksum: $name"
  }
  @{
    Name = $name
    Digest = "sha256:$hash"
    Pending = "$name.pending-$shortSha"
    Previous = "$name.previous-$shortSha"
    OldId = $original.assets[$i]
  }
}

$release = Get-Release
if ($release.tag_name -cne $tag -or $release.draft -or $release.prerelease -or $release.immutable) {
  throw 'The requested stable release cannot be refreshed'
}
$currentCommit = Get-TagCommit
if ($currentCommit -cnotin @($original.commit, $env:GITHUB_SHA)) {
  throw "Unexpected source for $tag"
}

if ($currentCommit -ceq $original.commit) {
  # Keep every original asset until the staged files, release and tag are all verified.
  foreach ($item in $files) {
    $existing = $release.assets | Where-Object { $_.id -eq $item.OldId }
    if (!$existing -or $existing.name -cnotin @($item.Name, $item.Previous)) {
      throw "Original release asset is missing: $($item.Name)"
    }
    $replacement = $release.assets | Where-Object {
      $_.id -ne $item.OldId -and $_.name -cin @($item.Name, $item.Pending)
    }
    if (!$replacement) {
      Copy-Item -LiteralPath "release-assets/$($item.Name)" -Destination "release-assets/$($item.Pending)"
      Invoke-Gh release upload $tag "release-assets/$($item.Pending)" --repo $repo | Write-Host
      $replacement = (Get-Release).assets | Where-Object { $_.name -ceq $item.Pending }
    }
    if (!$replacement -or $replacement.digest -cne $item.Digest -or $replacement.state -cne 'uploaded') {
      throw "Staged asset failed verification: $($item.Name)"
    }
    $item.NewId = $replacement.id
  }

  try {
    foreach ($item in $files) {
      Set-AssetName $item.OldId $item.Previous
      Set-AssetName $item.NewId $item.Name
    }
    Assert-PublishedFiles (Get-Release)
    Invoke-Gh api --method PATCH $tagUpdate -f "sha=$env:GITHUB_SHA" -F force=true --silent
  } catch {
    $failure = $_
    if ((Get-TagCommit) -ceq $original.commit) {
      foreach ($item in $files) {
        $live = (Get-Release).assets
        if ($live | Where-Object { $_.id -eq $item.NewId -and $_.name -ceq $item.Name }) {
          Set-AssetName $item.NewId $item.Pending
        }
        Set-AssetName $item.OldId $item.Name
      }
    }
    throw $failure
  }
}

Assert-PublishedFiles (Get-Release)
if ((Get-TagCommit) -cne $env:GITHUB_SHA) { throw 'The release tag does not match the verified source' }
Invoke-Gh release edit $tag --repo $repo --title $releaseTitle --notes-file RELEASE_NOTES.md --latest | Write-Host

foreach ($item in $files) {
  $previous = (Get-Release).assets | Where-Object { $_.id -eq $item.OldId }
  if ($previous) {
    if ($previous.name -cne $item.Previous) { throw "Unexpected retired asset name: $($previous.name)" }
    Invoke-Gh api --method DELETE "$repoPath/releases/assets/$($item.OldId)" --silent
  }
}
$published = Get-Release
Assert-PublishedFiles $published
if ($published.name -cne $releaseTitle -or $published.assets.Count -ne $assetNames.Count) {
  throw 'The refreshed release has unexpected metadata or assets'
}
Write-Host "Verified $releaseTitle at $env:GITHUB_SHA"
