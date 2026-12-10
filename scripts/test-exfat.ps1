$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
if (!$IsWindows -or $env:GITHUB_ACTIONS -ne 'true' -or !$env:RUNNER_TEMP) {
  throw 'The exFAT probe requires a disposable GitHub Windows runner.'
}

$root = (Resolve-Path -LiteralPath $env:RUNNER_TEMP).Path
$base = Join-Path $root ('nocturne-exfat-' + [Guid]::NewGuid().ToString('N'))
$imagePath = $base + '.vhd'
$diskpartScript = $base + '.txt'
$size = 96MB
function Save-ProbeResult([string]$status, [string]$detail) {
  @{ status = $status; detail = $detail } | ConvertTo-Json | Set-Content -LiteralPath 'exfat-test.json' -Encoding utf8
}

try {
  try {
    $existingDisks = @((Get-Disk).Number)
    # DiskPart only creates the new image file. All subsequent mutations use
    # the disk and partition associated with that exact image.
    "create vdisk file=`"$imagePath`" maximum=96 type=expandable" | Set-Content -LiteralPath $diskpartScript -Encoding ascii
    & diskpart.exe /s $diskpartScript
    if ($LASTEXITCODE -ne 0 -or !(Test-Path -LiteralPath $imagePath -PathType Leaf)) { throw 'Could not create the test image.' }
    $image = Mount-DiskImage -ImagePath $imagePath -StorageType VHD -Access ReadWrite -PassThru
    if (!$image.Attached -or $image.ImagePath -ne $imagePath) { throw 'Mounted image did not match the test image.' }
    $disks = @($image | Get-Disk)
    if ($disks.Count -ne 1) { throw 'The test image did not resolve to exactly one disk.' }
    $disk = $disks[0]
    if ($disk.Number -in $existingDisks -or $disk.IsBoot -or $disk.IsSystem -or $disk.PartitionStyle -ne 'RAW' -or $disk.Size -ne $size) {
      throw 'The disk associated with the test image did not match a new empty VHD.'
    }
    $partition = $disk | Initialize-Disk -PartitionStyle MBR -PassThru | New-Partition -UseMaximumSize -AssignDriveLetter
    if ($partition.DiskNumber -ne $disk.Number -or $partition.DriveLetter -notmatch '^[A-Z]$') {
      throw 'The assigned partition did not match the test image.'
    }
    $volume = Format-Volume -Partition $partition -FileSystem exFAT -NewFileSystemLabel 'Nocturne CI' -Confirm:$false
    if ($volume.FileSystem -ne 'exFAT' -or $volume.DriveLetter -ne $partition.DriveLetter) {
      throw 'The test volume did not report exFAT.'
    }
  } catch {
    Save-ProbeResult 'SKIPPED' $_.Exception.Message
    Write-Warning "exFAT VHD unavailable: $($_.Exception.Message). The simulated no-link checks still run."
    return
  }
  node scripts/test-exfat.js ('{0}:\' -f $partition.DriveLetter)
  if ($LASTEXITCODE -ne 0) {
    Save-ProbeResult 'FAIL' 'The app did not preserve the original and refuse publication cleanly on exFAT.'
    throw 'exFAT project publication check failed.'
  }
  Save-ProbeResult 'PASS' 'An existing project opened, and unsupported publication left no output or temporary files.'
} finally {
  if (Test-Path -LiteralPath $imagePath -PathType Leaf) {
    $mounted = Get-DiskImage -ImagePath $imagePath -ErrorAction SilentlyContinue
    if ($mounted.Attached) { Dismount-DiskImage -ImagePath $imagePath | Out-Null }
    Remove-Item -LiteralPath $imagePath
  }
  if (Test-Path -LiteralPath $diskpartScript -PathType Leaf) { Remove-Item -LiteralPath $diskpartScript }
}
