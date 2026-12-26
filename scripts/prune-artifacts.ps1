#requires -Version 5.1
<#
.SYNOPSIS
  Cap worker hold screenshots, worker/deploy logs, Docker cache and Postgres
  bloat on the 100 GB single-RDP disk.
.DESCRIPTION
  - Deletes screenshots / ui-*.xml older than -ScreenshotRetentionDays and
    enforces -ScreenshotMaxMB per screenshot folder (oldest removed first).
  - Rotates or trims worker + deployment logs above -LogMaxMB, keeping
    -LogArchiveCount archives.
  - Prunes Docker build cache older than -DockerBuildCacheHours and dangling
    images (compose already caps container json logs via logging options).
  - Runs VACUUM (ANALYZE) on the running compose Postgres service.
  - Use -DryRun to report actions without deleting anything.
.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts/prune-artifacts.ps1
  powershell -ExecutionPolicy Bypass -File scripts/prune-artifacts.ps1 -DryRun
  powershell -ExecutionPolicy Bypass -File scripts/prune-artifacts.ps1 -InstallScheduledTask
#>
param(
  [string]$Root = "",
  [string]$WorkerDir = "",
  [string]$ScreenshotDir = "",
  [int]$ScreenshotRetentionDays = 7,
  [int]$ScreenshotMaxMB = 512,
  [int]$LogMaxMB = 20,
  [int]$LogArchiveCount = 3,
  [int]$DockerBuildCacheHours = 168,
  [switch]$SkipDocker,
  [switch]$SkipPostgresVacuum,
  [switch]$DryRun,
  [switch]$InstallScheduledTask,
  [string]$TaskTime = "04:00"
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

if (-not $Root) { $Root = Split-Path -Parent $PSScriptRoot }
if (-not $WorkerDir) { $WorkerDir = Join-Path $Root "worker" }
$LogDir = Join-Path $Root "logs"
$SummaryLog = Join-Path $LogDir "prune-artifacts.log"
New-Item -ItemType Directory -Path $LogDir -Force | Out-Null

$script:RemovedFiles = 0
$script:FreedBytes = [int64]0
$script:TrimmedLogs = 0
$script:Warnings = New-Object System.Collections.Generic.List[string]

function Write-PruneLog {
  param([string]$Message, [string]$Level = "INFO")
  $ts = (Get-Date).ToString("yyyy-MM-ddTHH:mm:ssK")
  $line = "[{0}] [{1}] {2}" -f $ts, $Level, $Message
  $color = switch ($Level) {
    "WARN" { "Yellow" }
    "ERROR" { "Red" }
    "OK" { "Green" }
    default { "Gray" }
  }
  Write-Host $line -ForegroundColor $color
  if (-not $DryRun) {
    try { Add-Content -LiteralPath $SummaryLog -Value $line -Encoding utf8 } catch { }
  }
}

function Read-DotEnvValue {
  param([string]$Path, [string]$Key, [string]$Default = "")
  if (-not (Test-Path -LiteralPath $Path)) { return $Default }
  foreach ($line in Get-Content -LiteralPath $Path) {
    $trimmed = $line.Trim()
    if ($trimmed.StartsWith("#") -or -not $trimmed.Contains("=")) { continue }
    $idx = $trimmed.IndexOf("=")
    if ($trimmed.Substring(0, $idx).Trim() -ne $Key) { continue }
    $value = $trimmed.Substring($idx + 1).Trim()
    if (($value.StartsWith('"') -and $value.EndsWith('"')) -or ($value.StartsWith("'") -and $value.EndsWith("'"))) {
      $value = $value.Substring(1, $value.Length - 2)
    }
    if ($value) { return $value }
  }
  return $Default
}

function Remove-FileSafe {
  param([System.IO.FileInfo]$File, [string]$Reason)
  if (-not $File.Exists) { return }
  $size = $File.Length
  if ($DryRun) {
    Write-PruneLog ("DRY-RUN would delete {0} ({1:N1} KB) - {2}" -f $File.FullName, ($size / 1KB), $Reason)
  } else {
    try {
      $File.Attributes = [System.IO.FileAttributes]::Normal
      Remove-Item -LiteralPath $File.FullName -Force -ErrorAction Stop
    } catch {
      $script:Warnings.Add("Could not delete $($File.FullName): $($_.Exception.Message)")
      return
    }
  }
  $script:RemovedFiles++
  $script:FreedBytes += $size
}

function Invoke-ScreenshotPrune {
  $cutoff = (Get-Date).AddDays(-1 * [Math]::Max(0, $ScreenshotRetentionDays))
  $maxBytes = [int64]$ScreenshotMaxMB * 1MB
  $candidateDirs = New-Object System.Collections.Generic.List[string]
  if ($ScreenshotDir) {
    $candidateDirs.Add($ScreenshotDir)
  } else {
    $candidateDirs.Add((Join-Path $WorkerDir "logs\screenshots"))
    $candidateDirs.Add((Join-Path $WorkerDir "logs"))
    $candidateDirs.Add((Join-Path $LogDir "screenshots"))
  }
  $seen = @{}
  foreach ($dir in $candidateDirs) {
    if (-not (Test-Path -LiteralPath $dir)) { continue }
    $full = (Resolve-Path -LiteralPath $dir).Path
    if ($seen.ContainsKey($full)) { continue }
    $seen[$full] = $true

    $patterns = @("*.png", "*.jpg", "*.jpeg")
    if (-not ($full -match "\\screenshots$" -or $full -eq $ScreenshotDir)) {
      $patterns += "ui-*.xml"
    }
    $files = New-Object System.Collections.Generic.List[System.IO.FileInfo]
    foreach ($pattern in $patterns) {
      $matches = Get-ChildItem -LiteralPath $full -Filter $pattern -File -ErrorAction SilentlyContinue
      foreach ($m in $matches) { $files.Add($m) }
    }
    foreach ($file in @($files | Sort-Object LastWriteTimeUtc)) {
      if ($file.LastWriteTime -lt $cutoff) {
        Remove-FileSafe -File $file -Reason "older than $ScreenshotRetentionDays days"
      }
    }

    $remaining = New-Object System.Collections.Generic.List[System.IO.FileInfo]
    foreach ($f in (Get-ChildItem -LiteralPath $full -File -ErrorAction SilentlyContinue)) {
      if ($f.Extension -match '^\.(png|jpe?g)$') { $remaining.Add($f) }
    }
    $total = [int64]0
    foreach ($f in $remaining) { $total += $f.Length }
    if ($total -le $maxBytes) { continue }
    Write-PruneLog ("Screenshot dir {0} is {1:N1} MB (cap {2} MB); removing oldest." -f $full, ($total / 1MB), $ScreenshotMaxMB) "WARN"
    foreach ($f in @($remaining | Sort-Object LastWriteTimeUtc)) {
      if ($total -le $maxBytes) { break }
      $length = $f.Length
      Remove-FileSafe -File $f -Reason "screenshot size cap ($ScreenshotMaxMB MB)"
      $total -= $length
    }
  }
}

function Limit-FileSize {
  param([System.IO.FileInfo]$File, [int64]$MaxBytes, [int]$KeepArchives)
  if (-not $File.Exists -or $File.Length -le $MaxBytes) { return }
  $script:TrimmedLogs++
  if ($DryRun) {
    Write-PruneLog ("DRY-RUN would rotate {0} ({1:N1} MB > {2} MB)" -f $File.FullName, ($File.Length / 1MB), ($MaxBytes / 1MB))
    return
  }
  $rotated = $false
  try {
    for ($i = $KeepArchives - 1; $i -ge 1; $i--) {
      $src = "$($File.FullName).$i"
      $dst = "$($File.FullName).$($i + 1)"
      if (Test-Path -LiteralPath $src) { Move-Item -LiteralPath $src -Destination $dst -Force }
    }
    if ($KeepArchives -gt 0) {
      Move-Item -LiteralPath $File.FullName -Destination "$($File.FullName).1" -Force
    } else {
      Remove-Item -LiteralPath $File.FullName -Force
    }
    $rotated = $true
  } catch {
    $rotated = $false
  }
  if ($rotated) { return }

  # Active log is held open by a running process: trim the head in place.
  try {
    $stream = [System.IO.File]::Open($File.FullName, [System.IO.FileMode]::Open, [System.IO.FileAccess]::ReadWrite, [System.IO.FileShare]::ReadWrite)
    try {
      $tailLength = [int]($MaxBytes * 0.8)
      if ($tailLength -gt $stream.Length) { $tailLength = [int]$stream.Length }
      $buffer = New-Object byte[] $tailLength
      [void]$stream.Seek($stream.Length - $tailLength, [System.IO.SeekOrigin]::Begin)
      $read = 0
      while ($read -lt $tailLength) {
        $n = $stream.Read($buffer, $read, $tailLength - $read)
        if ($n -le 0) { break }
        $read += $n
      }
      [void]$stream.Seek(0, [System.IO.SeekOrigin]::Begin)
      $stream.Write($buffer, 0, $read)
      $stream.SetLength([int64]$read)
    } finally {
      $stream.Dispose()
    }
  } catch {
    $script:Warnings.Add("Could not trim $($File.FullName): $($_.Exception.Message)")
  }
}

function Invoke-LogPrune {
  $maxBytes = [int64]$LogMaxMB * 1MB
  $logDirs = @((Join-Path $WorkerDir "logs"), $LogDir)
  $seen = @{}
  foreach ($dir in $logDirs) {
    if (-not (Test-Path -LiteralPath $dir)) { continue }
    $full = (Resolve-Path -LiteralPath $dir).Path
    if ($seen.ContainsKey($full)) { continue }
    $seen[$full] = $true
    $logs = Get-ChildItem -LiteralPath $full -File -ErrorAction SilentlyContinue | Where-Object { $_.Name -match '\.(log|jsonl|ndjson)$' }
    foreach ($file in $logs) {
      Limit-FileSize -File $file -MaxBytes $maxBytes -KeepArchives $LogArchiveCount
    }
    $archives = Get-ChildItem -LiteralPath $full -File -ErrorAction SilentlyContinue | Where-Object { $_.Name -match '\.(log|jsonl|ndjson)\.\d+$' }
    foreach ($a in $archives) {
      if ($a.Name -match '\.(\d+)$') {
        $index = [int]$Matches[1]
        if ($index -gt $LogArchiveCount) {
          Remove-FileSafe -File $a -Reason "log archive older than $LogArchiveCount rotations"
        }
      }
    }
  }
}

function Invoke-DockerPrune {
  if ($SkipDocker) { Write-PruneLog "Docker prune skipped (-SkipDocker)."; return }
  if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
    Write-PruneLog "docker CLI not found; skipping Docker prune." "WARN"
    return
  }
  $previousEap = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  try {
    & docker info --format "{{.ServerVersion}}" 2>$null | Out-Null
    if ($LASTEXITCODE -ne 0) {
      Write-PruneLog "Docker engine is not running; skipping Docker prune." "WARN"
      return
    }
    $commandSets = @(
      @("builder", "prune", "-f", "--filter", "until=${DockerBuildCacheHours}h"),
      @("image", "prune", "-f")
    )
    foreach ($dockerArgs in $commandSets) {
      if ($DryRun) {
        Write-PruneLog ("DRY-RUN would run: docker {0}" -f ($dockerArgs -join " "))
        continue
      }
      Write-PruneLog ("Running: docker {0}" -f ($dockerArgs -join " "))
      $output = (& docker @dockerArgs 2>&1 | Out-String)
      if ($LASTEXITCODE -eq 0) {
        $lastLine = ($output.Trim() -split "\r?\n" | Where-Object { $_ } | Select-Object -Last 1)
        Write-PruneLog ("docker {0} -> {1}" -f $dockerArgs[0], $lastLine)
      } else {
        $script:Warnings.Add("docker $($dockerArgs[0]) prune failed: $($output.Trim())")
      }
    }
    if (-not $DryRun) {
      $df = (& docker system df 2>&1 | Out-String)
      Write-PruneLog ("docker system df: {0}" -f (($df.Trim() -split "\r?\n") -join " | "))
    }
  } finally {
    $ErrorActionPreference = $previousEap
  }
}

function Invoke-PostgresVacuum {
  if ($SkipPostgresVacuum) { Write-PruneLog "Postgres VACUUM skipped (-SkipPostgresVacuum)."; return }
  if (-not (Get-Command docker -ErrorAction SilentlyContinue)) { return }
  if (-not (Test-Path -LiteralPath (Join-Path $Root "docker-compose.yml"))) { return }
  if ($DryRun) {
    Write-PruneLog "DRY-RUN would run VACUUM (ANALYZE) on the compose Postgres service."
    return
  }
  $envFile = Join-Path $Root ".env"
  $pgUser = Read-DotEnvValue -Path $envFile -Key "POSTGRES_USER" -Default "decorvault"
  $pgDb = Read-DotEnvValue -Path $envFile -Key "POSTGRES_DB" -Default "decorvault"
  Push-Location $Root
  $previousEap = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  try {
    & docker compose exec -T postgres pg_isready -U $pgUser -d $pgDb 2>&1 | Out-Null
    if ($LASTEXITCODE -ne 0) {
      Write-PruneLog "Compose Postgres service is not running; skipping VACUUM." "WARN"
      return
    }
    $output = (& docker compose exec -T postgres psql -U $pgUser -d $pgDb -v ON_ERROR_STOP=1 -c "VACUUM (ANALYZE);" 2>&1 | Out-String)
    if ($LASTEXITCODE -eq 0) {
      Write-PruneLog "Postgres VACUUM (ANALYZE) completed." "OK"
    } else {
      $script:Warnings.Add("Postgres VACUUM failed: $($output.Trim())")
    }
  } finally {
    $ErrorActionPreference = $previousEap
    Pop-Location
  }
}

if ($InstallScheduledTask) {
  $taskName = "DecorVault-PruneArtifacts"
  $action = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$PSCommandPath`"" -WorkingDirectory $Root
  $trigger = New-ScheduledTaskTrigger -Daily -At $TaskTime
  Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Description "Decor Vault disk cleanup (worker screenshots/logs, Docker cache, Postgres vacuum)" -Force | Out-Null
  Write-PruneLog "Scheduled task '$taskName' registered daily at $TaskTime." "OK"
  exit 0
}

Write-PruneLog "Decor Vault prune-artifacts starting (root: $Root, dryRun: $DryRun)"
Invoke-ScreenshotPrune
Invoke-LogPrune
Invoke-DockerPrune
Invoke-PostgresVacuum

$summary = "Removed {0} files, freed {1:N1} MB, trimmed {2} logs, warnings {3}" -f $script:RemovedFiles, ($script:FreedBytes / 1MB), $script:TrimmedLogs, $script:Warnings.Count
Write-PruneLog $summary "OK"
foreach ($w in $script:Warnings) { Write-Host "  WARN: $w" -ForegroundColor Yellow }
if ($script:Warnings.Count -gt 0) { exit 1 }
exit 0
