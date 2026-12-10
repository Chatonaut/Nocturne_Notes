# Test an actual per-user install on the disposable Windows CI runner.
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or !$env:RUNNER_TEMP) { throw 'Installer smoke test requires a disposable Windows CI runner' }
$manifest = Get-Content -LiteralPath 'package.json' -Raw | ConvertFrom-Json
$artifactName = $manifest.build.nsis.artifactName.Replace('${version}', [string]$manifest.version)
$setup = (Resolve-Path -LiteralPath (Join-Path 'dist' $artifactName)).Path
$folder = Join-Path $env:RUNNER_TEMP 'NocturneNotesReleaseSmoke'
$exe = Join-Path $folder 'Nocturne Notes.exe'
$uninstall = Join-Path $folder 'Uninstall Nocturne Notes.exe'
$start = Join-Path ([Environment]::GetFolderPath('Programs')) 'Nocturne Notes.lnk'
$desktop = Join-Path ([Environment]::GetFolderPath('DesktopDirectory')) 'Nocturne Notes.lnk'
$icon = Join-Path $folder 'resources\nocturne-start-menu.ico'
function Run-Checked($file, $arguments) {
  $p = Start-Process -FilePath $file -ArgumentList $arguments -WindowStyle Hidden -Wait -PassThru
  if ($p.ExitCode -ne 0) { throw "$file exited with $($p.ExitCode)" }
}
function IconPath($shortcut) {
  return (($shortcut.IconLocation -split ',')[0]).Trim('"')
}
if (!$env:APPDATA) { throw 'Missing APPDATA' }
$userDataDirectory = Join-Path $env:APPDATA 'Nocturne Notes'
$project = Join-Path $env:RUNNER_TEMP 'Nocturne Notes Release Smoke.ns'
$associationKey = 'Registry::HKEY_CURRENT_USER\Software\Classes\.ns'
if (Test-Path -LiteralPath $associationKey) { throw 'Refusing to overwrite an existing .ns file association' }
foreach ($existing in @($folder,$userDataDirectory,$start,$desktop,$project)) {
  if (Test-Path -LiteralPath $existing) { throw "Refusing to overwrite existing resource: $existing" }
}
try {
  Run-Checked $setup "/S /D=$folder"
  foreach ($file in @($exe,$uninstall,$start,$desktop,$icon)) {
    if (!(Test-Path -LiteralPath $file)) { throw "Installed file missing: $file" }
  }
  foreach ($file in @($exe,$uninstall)) {
    $version = (Get-Item -LiteralPath $file).VersionInfo
    if ($version.FileVersion -cne $manifest.version -or $version.ProductVersion -cne $manifest.version) { throw "Unexpected installed version: $file" }
  }
  $entries = @(Get-ChildItem 'Registry::HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Uninstall' |
    Get-ItemProperty | Where-Object { $_.UninstallString -eq ('"{0}" /currentuser' -f $uninstall) })
  if ($entries.Count -ne 1) { throw "Expected one Installed apps entry for the test uninstall executable. Found $($entries.Count)." }
  $expectedName = "$($manifest.build.productName) $($manifest.version)"
  if ($entries[0].DisplayName -cne $expectedName -or $entries[0].DisplayVersion -cne $manifest.version) {
    throw "Unexpected Installed apps metadata. Name=$($entries[0].DisplayName), version=$($entries[0].DisplayVersion), expected $expectedName / $($manifest.version)."
  }
  $shell = New-Object -ComObject WScript.Shell
  $menuLink = $shell.CreateShortcut($start)
  $desktopLink = $shell.CreateShortcut($desktop)
  if ($menuLink.TargetPath -ne $exe -or (IconPath $menuLink) -ne $icon) { throw "Incorrect Start Menu shortcut: $($menuLink.TargetPath) $($menuLink.IconLocation)" }
  if ($desktopLink.TargetPath -ne $exe -or (IconPath $desktopLink) -ne $exe) { throw "Incorrect desktop shortcut: $($desktopLink.TargetPath) $($desktopLink.IconLocation)" }
  if ((Get-FileHash $icon).Hash -ne (Get-FileHash 'assets/nocturne-start-menu.ico').Hash) { throw 'Incorrect installed Start Menu icon bytes' }
  python scripts/verify-exe-icons.py assets/nocturne-notes-refined.ico $exe $uninstall
  if ($LASTEXITCODE -ne 0) { throw 'Installed executable icon check failed' }
  Write-Host 'PASS installed executable, Start Menu and desktop shortcut icons'
  $association = (Get-ItemProperty -LiteralPath 'Registry::HKEY_CURRENT_USER\Software\Classes\.ns' -ErrorAction Stop).'(default)'
  if (!$association) { throw 'Missing .ns file association' }
  $command = (Get-ItemProperty -LiteralPath "Registry::HKEY_CURRENT_USER\Software\Classes\$association\shell\open\command" -ErrorAction Stop).'(default)'
  if ($command -ne ('"{0}" "%1"' -f $exe)) { throw "Incorrect .ns open command: $command" }
  Write-Host 'PASS .ns association'
  # Verify the installed application is the exact audited payload.
  foreach ($relative in @('Nocturne Notes.exe','resources\app.asar','resources\nocturne_cipher.node')) {
    if ((Get-FileHash -LiteralPath (Join-Path $folder $relative)).Hash -ne (Get-FileHash -LiteralPath (Join-Path 'dist/win-unpacked' $relative)).Hash) { throw "Installed payload differs: $relative" }
  }
  Run-Checked $exe '--nocturne-verify-native'
  Write-Host 'PASS installed payload and native encryption'
  # Open a disposable named project using the actual installed executable.
  node -e "const {newProjectV3}=require('./storage-v3');newProjectV3(process.argv[1],[{title:'Synthetic installed project',html:'<p>Installer smoke test</p>'}]);" $project
  if ($LASTEXITCODE -ne 0 -or !(Test-Path -LiteralPath $project)) { throw 'Synthetic project creation failed' }
  $timing = Join-Path $userDataDirectory 'startup-timing.json'
  $env:NOCTURNE_CI_STARTUP_TRACE = '1'
  $before = Get-Date
  $app = Start-Process -FilePath $exe -ArgumentList ('"' + $project + '"') -PassThru
  try {
    $ready = $false
    for ($i=0; $i -lt 600; $i++) {
      if ((Test-Path $timing) -and (Get-Item $timing).LastWriteTime -ge $before) { $ready=$true; break }
      if ($app.HasExited) { throw 'Installed application exited before ready' }
      Start-Sleep -Milliseconds 100
    }
    if (!$ready) { throw 'Installed app did not report first frame' }
    $installerToVisibleMs = [int]((Get-Date) - $before).TotalMilliseconds
    $timingData = Get-Content -LiteralPath $timing -Raw | ConvertFrom-Json
    $preferences = Join-Path $userDataDirectory 'preferences.json'
    $prefs = Get-Content -LiteralPath $preferences -Raw | ConvertFrom-Json
    if ($prefs.lastProject -ne $project) { throw 'Installed application did not open the named project' }
    $app.Refresh()
    if ($app.MainWindowHandle -eq 0 -or !$app.CloseMainWindow() -or !$app.WaitForExit(15000)) { throw 'Installed application did not close normally' }
    Write-Host 'PASS installed application first frame and named project'
    $report = [ordered]@{
      installerToVisibleMs = $installerToVisibleMs
      internal = $timingData
      setupBytes = (Get-Item -LiteralPath $setup).Length
      result = 'passed'
      note = 'Per-user installation, first frame, named project, shortcuts, file association and uninstall data-preservation checks passed.'
    }
    $report | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath 'installer-launch.json' -Encoding utf8NoBOM
  } finally {
    Remove-Item Env:NOCTURNE_CI_STARTUP_TRACE -ErrorAction SilentlyContinue
    if (!$app.HasExited) { Stop-Process -Id $app.Id -Force }
  }
  $projectHash = (Get-FileHash -LiteralPath $project).Hash
  $prefsHash = (Get-FileHash -LiteralPath $preferences).Hash
  Run-Checked $uninstall '/S'
  for ($i=0; $i -lt 20 -and (Test-Path $exe); $i++) { Start-Sleep -Seconds 1 }
  foreach ($file in @($exe,$start,$desktop,$icon)) {
    if (Test-Path -LiteralPath $file) { throw "Uninstall left installed resource: $file" }
  }
  if (!(Test-Path (Join-Path $userDataDirectory 'preferences.json'))) { throw 'Uninstall removed user preferences' }
  if ((Get-FileHash -LiteralPath $preferences).Hash -ne $prefsHash -or (Get-FileHash -LiteralPath $project).Hash -ne $projectHash) { throw 'Uninstall changed user preferences or named project' }
  Write-Host 'PASS uninstall preserves user data byte for byte'
  if (Test-Path -LiteralPath $associationKey) { throw 'Uninstall left the .ns file association behind' }
  Write-Host 'PASS uninstall removes its file association'
} finally {
  if (Test-Path -LiteralPath $uninstall) { Start-Process -FilePath $uninstall -ArgumentList '/S' -Wait }
}
