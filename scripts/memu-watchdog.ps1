#requires -Version 5.1
<#
.SYNOPSIS
  MEmu Play health watchdog: checks VM state + ADB boot status, restarts hung instances.
.DESCRIPTION
  Runs a single check with -Once (for Task Scheduler) or loops with -IntervalSeconds.
  A VM that is stopped is started. A VM that reports running but fails ADB checks
  MaxFailures times in a row is stopped, restarted and reconnected via adb.
.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts/memu-watchdog.ps1 -Once
  powershell -ExecutionPolicy Bypass -File scripts/memu-watchdog.ps1 -IntervalSeconds 60
#>
param(
  [string]$MemucPath = "",
  [int]$MemuIndex = 0,
  [string]$MemuAddr = "127.0.0.1:21503",
  [string]$AdbPath = "adb",
  [int]$IntervalSeconds = 60,
  [int]$MaxFailures = 3,
  [int]$RestartBootTimeoutSec = 180,
  [switch]$Once,
  [switch]$InstallScheduledTask
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$Root = Split-Path -Parent $PSScriptRoot
$LogDir = Join-Path $Root "logs"
$LogFile = Join-Path $LogDir "memu-watchdog.log"
New-Item -ItemType Directory -Path $LogDir -Force | Out-Null

function Write-WatchdogLog {
  param([string]$Event, [string]$Message, [string]$Level = "INFO", [hashtable]$Extra = @{})
  $record = [ordered]@{
    ts = (Get-Date).ToString("o")
    level = $Level
    event = $Event
    message = $Message
    memuIndex = $MemuIndex
    memuAddr = $MemuAddr
  }
  foreach ($k in $Extra.Keys) { $record[$k] = $Extra[$k] }
  $line = $record | ConvertTo-Json -Compress -Depth 4
  try { Add-Content -LiteralPath $LogFile -Value $line -Encoding utf8 } catch { }
  $color = switch ($Level) { "ERROR" { "Red" } "WARN" { "Yellow" } "OK" { "Green" } default { "Gray" } }
  Write-Host $line -ForegroundColor $color
}

function Find-Memuc {
  param([string]$Explicit)
  if ($Explicit -and (Test-Path -LiteralPath $Explicit)) { return $Explicit }
  foreach ($c in @(
    "C:\Program Files\Microvirt\MEmu\memuc.exe",
    "C:\Program Files (x86)\Microvirt\MEmu\memuc.exe",
    "D:\Program Files\Microvirt\MEmu\memuc.exe",
    "D:\Program Files (x86)\Microvirt\MEmu\memuc.exe",
    "C:\MEmu\memuc.exe",
    "D:\MEmu\memuc.exe"
  )) { if (Test-Path -LiteralPath $c) { return $c } }
  $cmd = Get-Command "memuc" -ErrorAction SilentlyContinue
  if ($cmd) { return $cmd.Source }
  return ""
}

$memuc = Find-Memuc -Explicit $MemucPath
if (-not $memuc) {
  Write-WatchdogLog -Event "memuc_missing" -Message "memuc.exe not found; pass -MemucPath." -Level "ERROR"
} else {
  if (-not (Get-Command $AdbPath -ErrorAction SilentlyContinue)) {
    $candidate = Join-Path (Split-Path $memuc -Parent) "adb.exe"
    if (Test-Path -LiteralPath $candidate) { $AdbPath = $candidate }
  }
}

$script:Failures = 0

function Test-VmRunning {
  param([string]$Memuc, [int]$Index)
  try {
    $out = (& $Memuc isvmrunning -i $Index 2>&1 | Out-String).ToLowerInvariant()
    return ($out -match "running" -and $out -notmatch "not")
  } catch { return $false }
}

function Test-AdbReady {
  param([string]$Adb, [string]$Addr)
  try {
    & $Adb connect $Addr 2>$null | Out-Null
    $devices = & $Adb devices 2>$null
    $found = $false
    foreach ($line in $devices) {
      if ($line -match ("^" + [regex]::Escape($Addr) + "\s+device")) { $found = $true; break }
    }
    if (-not $found) { return $false }
    $boot = (& $Adb -s $Addr shell getprop sys.boot_completed 2>$null | Out-String).Trim()
    return ($boot -eq "1")
  } catch { return $false }
}

function Restart-Memu {
  param([string]$Memuc, [int]$Index, [string]$Addr, [string]$Adb, [int]$BootTimeout)
  Write-WatchdogLog -Event "memu_restart" -Message "Restarting MEmu VM index $Index" -Level "WARN"
  try { & $Memuc stop -i $Index | Out-Null } catch { }
  Start-Sleep -Seconds 5
  try { & $Memuc start -i $Index | Out-Null } catch {
    Write-WatchdogLog -Event "memu_start_failed" -Message $_.Exception.Message -Level "ERROR"
    return $false
  }
  $deadline = (Get-Date).AddSeconds($BootTimeout)
  while ((Get-Date) -lt $deadline) {
    Start-Sleep -Seconds 5
    if (Test-AdbReady -Adb $Adb -Addr $Addr) {
      Write-WatchdogLog -Event "memu_recovered" -Message "MEmu VM is back online" -Level "OK"
      return $true
    }
  }
  Write-WatchdogLog -Event "memu_restart_timeout" -Message "MEmu did not become ADB-ready within ${BootTimeout}s" -Level "ERROR"
  return $false
}

function Step-Watchdog {
  if (-not $memuc) { return }
  if (-not (Test-Path -LiteralPath $AdbPath) -and -not (Get-Command $AdbPath -ErrorAction SilentlyContinue)) {
    Write-WatchdogLog -Event "adb_missing" -Message "adb not found at '$AdbPath'" -Level "ERROR"
    return
  }
  $running = Test-VmRunning -Memuc $memuc -Index $MemuIndex
  if (-not $running) {
    Write-WatchdogLog -Event "vm_stopped" -Message "MEmu VM index $MemuIndex is stopped; starting" -Level "WARN"
    try { & $memuc start -i $MemuIndex | Out-Null } catch {
      Write-WatchdogLog -Event "vm_start_error" -Message $_.Exception.Message -Level "ERROR"
    }
    $script:Failures = 0
    return
  }
  if (Test-AdbReady -Adb $AdbPath -Addr $MemuAddr) {
    if ($script:Failures -gt 0) {
      Write-WatchdogLog -Event "adb_recovered" -Message "ADB is healthy again" -Level "OK"
    }
    $script:Failures = 0
    Write-WatchdogLog -Event "healthy" -Message "VM running and ADB ready" -Level "OK"
    return
  }
  $script:Failures++
  Write-WatchdogLog -Event "unhealthy" -Message "ADB check failed ($($script:Failures)/$MaxFailures)" -Level "WARN" -Extra @{ failures = $script:Failures }
  if ($script:Failures -ge $MaxFailures) {
    $script:Failures = 0
    [void](Restart-Memu -Memuc $memuc -Index $MemuIndex -Addr $MemuAddr -Adb $AdbPath -BootTimeout $RestartBootTimeoutSec)
  }
}

if ($InstallScheduledTask) {
  $taskName = "DecorVault-MemuWatchdog"
  $action = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$PSCommandPath`" -MemucPath `"$memuc`" -MemuIndex $MemuIndex -MemuAddr `"$MemuAddr`" -Once" -WorkingDirectory $Root
  $trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 5)
  Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Description "Decor Vault MEmu VM/ADB watchdog" -Force | Out-Null
  Write-WatchdogLog -Event "task_registered" -Message "Scheduled task '$taskName' registered (every 5 minutes)" -Level "OK"
  exit 0
}

if ($Once) {
  Step-Watchdog
  exit 0
}

Write-WatchdogLog -Event "watchdog_started" -Message "Watching MEmu every ${IntervalSeconds}s (Ctrl+C to stop)"
while ($true) {
  try { Step-Watchdog } catch {
    Write-WatchdogLog -Event "watchdog_error" -Message $_.Exception.Message -Level "ERROR"
  }
  Start-Sleep -Seconds $IntervalSeconds
}
