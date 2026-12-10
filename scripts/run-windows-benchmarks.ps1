$ErrorActionPreference = 'Stop'
$baseline = Join-Path $env:RUNNER_TEMP 'nocturne-performance-baselines'
$public = 'https://github.com/Chatonaut/Nocturne_Notes.git'
$nodeModules = (Resolve-Path 'node_modules').Path
$nativeBinding = (Resolve-Path 'native/build/Release/nocturne_cipher.node').Path
New-Item -ItemType Directory -Path $baseline -Force | Out-Null
function Export-Baseline([string]$name, [string]$sha) {
  $source = Join-Path $baseline $name
  New-Item -ItemType Directory -Path $source -Force | Out-Null
  git -C $source init --quiet
  if ($LASTEXITCODE -ne 0) { throw "Could not initialize $name baseline" }
  git -C $source fetch --quiet --depth=1 $public $sha
  if ($LASTEXITCODE -ne 0) { throw "Could not fetch $name baseline" }
  git -C $source checkout --quiet --detach FETCH_HEAD
  if ($LASTEXITCODE -ne 0 -or (git -C $source rev-parse HEAD) -ne $sha) { throw "Unexpected revision for $name" }
  New-Item -ItemType Junction -Path (Join-Path $source 'node_modules') -Target $nodeModules | Out-Null
  $nativeDirectory = Join-Path $source 'native/build/Release'
  New-Item -ItemType Directory -Path $nativeDirectory -Force | Out-Null
  Copy-Item -LiteralPath $nativeBinding -Destination $nativeDirectory
  return $source
}
$legacy = Export-Baseline '2.5.0' '725c9d469c5bbb90e261cfdf310243a3156d2a6e'
$stable = Export-Baseline '3.0.0' '6b86bd9020e7e5cc94a3bc580498af8bdd62602a'
$env:NODE_PATH = $nodeModules
$env:ELECTRON_RUN_AS_NODE = '1'
$PSNativeCommandUseErrorActionPreference = $false
node node_modules/electron/cli.js scripts/benchmark-v31.js $legacy $stable windows-benchmark-comparison.json
$comparisonExit = $LASTEXITCODE
node node_modules/electron/cli.js scripts/benchmark-attachments.js windows-benchmark-attachments.json
$attachmentExit = $LASTEXITCODE
if ($comparisonExit -ne 0 -or $attachmentExit -ne 0) {
  throw "Windows benchmarks failed. Graphical comparison: $comparisonExit. Attachment workload: $attachmentExit."
}
