#requires -Version 5.1
<#
.SYNOPSIS
  Bootstrap the Decor Vault MEmu + uiautomator2 worker on a Windows RDP host.
.DESCRIPTION
  1. Ensures MEmu VM is running (memuc start) and ADB reaches 127.0.0.1:21503.
  2. Installs Python worker requirements and runs `python -m uiautomator2 init`.
  3. Verifies /api/health and admin API auth.
  4. Creates worker/.env if missing, then starts the worker (background or -Foreground).
  Optionally registers scheduled tasks for worker logon + memu watchdog.
.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts/bootstrap-rdp.ps1
  powershell -ExecutionPolicy Bypass -File scripts/bootstrap-rdp.ps1 -InstallScheduledTasks
#>
param(
  [string]$ApiBaseUrl = "http://127.0.0.1:3000",
  [string]$MemuAddr = "127.0.0.1:21503",
  [int]$MemuIndex = 0,
  [string]$AdbPath = "adb",
  [string]$Python = "python",
  [string]$MemucPath = "",
  [string]$WorkerId = "",
  [switch]$SkipWorker,
  [switch]$SkipPipInstall,
  [switch]$Foreground,
  [switch]$InstallScheduledTasks,
  [int]$BootTimeoutSec = 180
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$Root = Split-Path -Parent $PSScriptRoot
$WorkerDir = Join-Path $Root "worker"
$WorkerLogs = Join-Path $WorkerDir "logs"

function Log {
  param([string]$Message, [string]$Level = "INFO")
  $ts = (Get-Date).ToString("yyyy-MM-ddTHH:mm:ssK")
  $line = "[{0}] [{1}] {2}" -f $ts, $Level, $Message
  switch ($Level) {
    "ERROR" { Write-Host $line -ForegroundColor Red }
    "WARN"  { Write-Host $line -ForegroundColor Yellow }
    "OK"    { Write-Host $line -ForegroundColor Green }
    default { Write-Host $line }
  }
}

function Read-DotEnvValue {
  param([string]$Path, [string]$Key)
  if (-not (Test-Path -LiteralPath $Path)) { return "" }
  foreach ($line in Get-Content -LiteralPath $Path) {
    $trimmed = $line.Trim()
    if ($trimmed.StartsWith("#") -or -not $trimmed.Contains("=")) { continue }
    $idx = $trimmed.IndexOf("=")
    if ($trimmed.Substring(0, $idx).Trim() -ne $Key) { continue }
    $value = $trimmed.Substring($idx + 1).Trim()
    if (($value.StartsWith('"') -and $value.EndsWith('"')) -or ($value.StartsWith("'") -and $value.EndsWith("'"))) {
      $value = $value.Substring(1, $value.Length - 2)
    }
    return $value
  }
  return ""
}

function Set-DotEnvValue {
  param([string]$Path, [string]$Key, [string]$Value)
  if (-not (Test-Path -LiteralPath $Path)) { New-Item -ItemType File -Path $Path -Force | Out-Null }
  $lines = New-Object System.Collections.Generic.List[string]
  foreach ($line in Get-Content -LiteralPath $Path) { $lines.Add($line) }
  $pattern = "^\s*" + [regex]::Escape($Key) + "\s*="
  $replaced = $false
  for ($i = 0; $i -lt $lines.Count; $i++) {
    if ($lines[$i] -match $pattern) {
      $lines[$i] = "$Key=$Value"
      $replaced = $true
      break
    }
  }
  if (-not $replaced) { $lines.Add("$Key=$Value") }
  $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
  [System.IO.File]::WriteAllLines($Path, $lines, $utf8NoBom)
}

function Find-Memuc {
  param([string]$Explicit)
  if ($Explicit -and (Test-Path -LiteralPath $Explicit)) { return $Explicit }
  $candidates = @(
    "C:\Program Files\Microvirt\MEmu\memuc.exe",
    "C:\Program Files (x86)\Microvirt\MEmu\memuc.exe",
    "D:\Program Files\Microvirt\MEmu\memuc.exe",
    "D:\Program Files (x86)\Microvirt\MEmu\memuc.exe",
    "C:\MEmu\memuc.exe",
    "D:\MEmu\memuc.exe"
  )
  foreach ($c in $candidates) { if (Test-Path -LiteralPath $c) { return $c } }
  $cmd = Get-Command "memuc" -ErrorAction SilentlyContinue
  if ($cmd) { return $cmd.Source }
  return ""
}

function Test-AdbDevice {
  param([string]$Adb, [string]$Addr)
  try {
    $devices = & $Adb devices 2>$null
    foreach ($line in $devices) {
      if ($line -match ("^" + [regex]::Escape($Addr) + "\s+device")) { return $true }
    }
  } catch { }
  return $false
}

function Wait-AdbBoot {
  param([string]$Adb, [string]$Addr, [int]$TimeoutSeconds)
  $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
  while ((Get-Date) -lt $deadline) {
    try { & $Adb connect $Addr | Out-Null } catch { }
    if (Test-AdbDevice -Adb $Adb -Addr $Addr) {
      try {
        $boot = (& $Adb -s $Addr shell getprop sys.boot_completed 2>$null | Out-String).Trim()
        if ($boot -eq "1") { return $true }
      } catch { }
    }
    Start-Sleep -Seconds 3
  }
  return $false
}

function Invoke-Api {
  param([string]$Method, [string]$Url, [hashtable]$Headers = @{}, [object]$Body = $null)
  $params = @{ Uri = $Url; Method = $Method; Headers = $Headers; UseBasicParsing = $true; TimeoutSec = 15; ErrorAction = "Stop" }
  if ($null -ne $Body) {
    $params["Body"] = ($Body | ConvertTo-Json -Depth 6 -Compress)
    $params["ContentType"] = "application/json"
  }
  try {
    $resp = Invoke-WebRequest @params
    return [pscustomobject]@{ Ok = $true; Status = [int]$resp.StatusCode; Content = $resp.Content }
  } catch {
    $status = 0
    if ($null -ne $_.Exception.Response) { try { $status = [int]$_.Exception.Response.StatusCode } catch { } }
    return [pscustomobject]@{ Ok = $false; Status = $status; Content = $_.Exception.Message }
  }
}

Log "Decor Vault RDP bootstrap starting (root: $Root)"
New-Item -ItemType Directory -Path $WorkerLogs -Force | Out-Null

# Load .env values (never log secrets).
$envFile = Join-Path $Root ".env"
$adminApiKey = $env:ADMIN_API_KEY
if (-not $adminApiKey) { $adminApiKey = Read-DotEnvValue -Path $envFile -Key "ADMIN_API_KEY" }
$workerHmacSecret = $env:WORKER_HMAC_SECRET
if (-not $workerHmacSecret) { $workerHmacSecret = Read-DotEnvValue -Path $envFile -Key "WORKER_HMAC_SECRET" }
if (-not $PSBoundParameters.ContainsKey("ApiBaseUrl")) {
  # Prefer local health URL for bootstrap checks; APP_URL may be the public domain.
  $ApiBaseUrl = "http://127.0.0.1:3000"
}

# --- 1. MEmu VM + ADB ------------------------------------------------------
$memuc = Find-Memuc -Explicit $MemucPath
if (-not $memuc) {
  Log "memuc.exe not found in common paths; assuming MEmu is managed manually." "WARN"
} else {
  Log "Using memuc: $memuc"
  $running = $false
  try {
    $state = (& $memuc isvmrunning -i $MemuIndex 2>&1 | Out-String).ToLowerInvariant()
    $running = ($state -match "running" -and $state -notmatch "not")
  } catch { $running = $false }
  if (-not $running) {
    Log "MEmu VM index $MemuIndex is not running; starting it..."
    & $memuc start -i $MemuIndex | Out-Null
    Start-Sleep -Seconds 8
  } else {
    Log "MEmu VM index $MemuIndex is already running."
  }
}

if (-not (Get-Command $AdbPath -ErrorAction SilentlyContinue)) {
  $sdkAdb = Join-Path $env:LOCALAPPDATA "Android\Sdk\platform-tools\adb.exe"
  if (Test-Path -LiteralPath $sdkAdb) { $AdbPath = $sdkAdb }
  else {
    $memuAdb = if ($memuc) { Join-Path (Split-Path $memuc -Parent) "adb.exe" } else { "" }
    if ($memuAdb -and (Test-Path -LiteralPath $memuAdb)) { $AdbPath = $memuAdb }
  }
}
if (-not (Get-Command $AdbPath -ErrorAction SilentlyContinue) -and -not (Test-Path -LiteralPath $AdbPath)) {
  throw "adb not found. Add Android platform-tools (or MEmu's adb.exe) to PATH and retry."
}

Log "Connecting adb to $MemuAddr..."
& $AdbPath connect $MemuAddr | Out-Null
if (-not (Wait-AdbBoot -Adb $AdbPath -Addr $MemuAddr -TimeoutSeconds $BootTimeoutSec)) {
  throw "MEmu ADB device $MemuAddr did not reach sys.boot_completed=1 within ${BootTimeoutSec}s. Open MEmu Manager, ensure ADB/USB debugging is enabled, then retry."
}
Log "ADB device $MemuAddr is online and booted." "OK"

# --- 2. Python worker deps + uiautomator2 init -----------------------------
if (-not (Get-Command $Python -ErrorAction SilentlyContinue)) {
  throw "Python not found (expected '$Python' on PATH). Install Python 3.11+ and retry."
}
if (-not $SkipPipInstall) {
  $venvPython = Join-Path $WorkerDir ".venv\Scripts\python.exe"
  if (-not (Test-Path -LiteralPath $venvPython)) {
    Log "Creating worker virtualenv..."
    & $Python -m venv (Join-Path $WorkerDir ".venv")
  }
  if (Test-Path -LiteralPath $venvPython) { $Python = $venvPython }
  Log "Installing Python worker requirements..."
  & $Python -m pip install --disable-pip-version-check -q -r (Join-Path $WorkerDir "requirements.txt")
  if ($LASTEXITCODE -ne 0) { throw "pip install failed with exit code $LASTEXITCODE" }
} else {
  $venvPython = Join-Path $WorkerDir ".venv\Scripts\python.exe"
  if (Test-Path -LiteralPath $venvPython) { $Python = $venvPython }
}

Log "Running uiautomator2 init for $MemuAddr..."
& $Python -m uiautomator2 init --serial $MemuAddr
if ($LASTEXITCODE -ne 0) {
  Log "uiautomator2 init --serial failed; retrying plain 'python -m uiautomator2 init'..." "WARN"
  & $Python -m uiautomator2 init
  if ($LASTEXITCODE -ne 0) { throw "uiautomator2 init failed; check MEmu network/ATX agent connectivity." }
}
Log "uiautomator2 initialized on $MemuAddr." "OK"

# --- 3. API health + admin auth --------------------------------------------
Log "Checking $ApiBaseUrl/api/health..."
$healthOk = $false
for ($i = 0; $i -lt 15; $i++) {
  $h = Invoke-Api -Method "GET" -Url ($ApiBaseUrl.TrimEnd("/") + "/api/health")
  if ($h.Ok -and $h.Status -eq 200) { $healthOk = $true; break }
  Start-Sleep -Seconds 2
}
if (-not $healthOk) { throw "Health check failed at $ApiBaseUrl/api/health. Start the app (docker compose up -d / npm run start) first." }
Log "Health check OK: $($h.Content)" "OK"

if (-not $adminApiKey) {
  Log "ADMIN_API_KEY not found in environment or .env; worker API auth checks skipped." "WARN"
} else {
  $auth = @{ Authorization = "Bearer $adminApiKey" }
  $who = Invoke-Api -Method "GET" -Url ($ApiBaseUrl.TrimEnd("/") + "/api/admin/orders?limit=1") -Headers $auth
  if (-not $who.Ok -or $who.Status -ne 200) { throw "Admin API auth check failed (HTTP $($who.Status)). Verify ADMIN_API_KEY matches the server .env." }
  Log "Admin API auth check OK." "OK"
}

# --- 4. worker/.env ---------------------------------------------------------
$workerEnv = Join-Path $WorkerDir ".env"
if (-not (Test-Path -LiteralPath $workerEnv)) {
  Copy-Item -LiteralPath (Join-Path $WorkerDir ".env.example") -Destination $workerEnv
  Log "Created worker/.env from worker/.env.example." "WARN"
}
Set-DotEnvValue -Path $workerEnv -Key "API_BASE_URL" -Value $ApiBaseUrl
if ($adminApiKey) { Set-DotEnvValue -Path $workerEnv -Key "ADMIN_API_KEY" -Value $adminApiKey }
if ($workerHmacSecret) { Set-DotEnvValue -Path $workerEnv -Key "WORKER_HMAC_SECRET" -Value $workerHmacSecret }
Set-DotEnvValue -Path $workerEnv -Key "MEMU_ADDR" -Value $MemuAddr
Set-DotEnvValue -Path $workerEnv -Key "ADB_PATH" -Value $AdbPath
Set-DotEnvValue -Path $workerEnv -Key "MEMU_INSTANCE_INDEX" -Value "$MemuIndex"
if ($WorkerId) { Set-DotEnvValue -Path $workerEnv -Key "WORKER_ID" -Value $WorkerId }
$effectiveWorkerId = if ($WorkerId) { $WorkerId } else { Read-DotEnvValue -Path $workerEnv -Key "WORKER_ID" }
if (-not $effectiveWorkerId -or $effectiveWorkerId -match "rdp-memu-01") {
  # Keep the example id, acceptable; only warn if ADMIN_API_KEY is still placeholder.
}
if ((Read-DotEnvValue -Path $workerEnv -Key "ADMIN_API_KEY") -match "replace-with") {
  throw "worker/.env ADMIN_API_KEY is still the placeholder. Put the real ADMIN_API_KEY in .env or pass env:ADMIN_API_KEY."
}

if (-not $SkipWorker) {
  $workerScript = Join-Path $WorkerDir "main.py"
  if ($Foreground) {
    Log "Starting worker in foreground (Ctrl+C to stop)..."
    & $Python $workerScript
    exit $LASTEXITCODE
  }
  $stamp = (Get-Date).ToString("yyyyMMdd-HHmmss")
  $outLog = Join-Path $WorkerLogs "worker-stdout.log"
  $errLog = Join-Path $WorkerLogs "worker-stderr.log"
  Log "Starting worker in background..."
  $proc = Start-Process -FilePath $Python -ArgumentList @($workerScript) -WorkingDirectory $Root -WindowStyle Hidden -PassThru -RedirectStandardOutput $outLog -RedirectStandardError $errLog
  Set-Content -LiteralPath (Join-Path $WorkerLogs "worker.pid") -Value "$($proc.Id)" -Encoding ascii
  Start-Sleep -Seconds 6
  if ($proc.HasExited) {
    Log "Worker exited immediately (code $($proc.ExitCode)). stderr: $(Get-Content -LiteralPath $errLog -ErrorAction SilentlyContinue | Select-Object -Last 10 | Out-String)" "ERROR"
    throw "Worker failed to stay running. Check worker/.env and $errLog."
  }
  Log "Worker started (PID $($proc.Id)). Logs: worker/logs/worker.log" "OK"
  if ($adminApiKey) {
    $auth = @{ Authorization = "Bearer $adminApiKey" }
    $seen = $false
    for ($i = 0; $i -lt 8; $i++) {
      Start-Sleep -Seconds 2
      $st = Invoke-Api -Method "GET" -Url ($ApiBaseUrl.TrimEnd("/") + "/api/admin/worker/status") -Headers $auth
      if ($st.Ok -and $st.Status -eq 200) {
        try {
          $json = $st.Content | ConvertFrom-Json
          $match = @($json.workers | Where-Object { $_.workerId -eq $effectiveWorkerId -and $_.online -eq $true })
          if ($match.Count -gt 0) { $seen = $true; break }
        } catch { }
      }
    }
    if ($seen) { Log "Worker heartbeat online: $effectiveWorkerId" "OK" }
    else { Log "Worker heartbeat not seen yet for '$effectiveWorkerId'; check worker/logs/worker.log." "WARN" }
  }
}

# --- 5. Optional scheduled tasks -------------------------------------------
if ($InstallScheduledTasks) {
  $pwsh = "powershell.exe"
  $bootstrapTask = "DecorVault-BootstrapWorker"
  $watchdogTask = "DecorVault-MemuWatchdog"
  $action1 = New-ScheduledTaskAction -Execute $pwsh -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$PSCommandPath`" -SkipPipInstall" -WorkingDirectory $Root
  $trigger1 = New-ScheduledTaskTrigger -AtLogOn
  Register-ScheduledTask -TaskName $bootstrapTask -Action $action1 -Trigger $trigger1 -Description "Start Decor Vault MEmu worker at logon" -Force | Out-Null
  $watchdogScript = Join-Path $PSScriptRoot "memu-watchdog.ps1"
  if (Test-Path -LiteralPath $watchdogScript) {
    $wdArgs = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$watchdogScript`" -MemuAddr `"$MemuAddr`" -MemuIndex $MemuIndex -MemucPath `"$memuc`""
    $action2 = New-ScheduledTaskAction -Execute $pwsh -Argument $wdArgs -WorkingDirectory $Root
    $trigger2 = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(2) -RepetitionInterval (New-TimeSpan -Minutes 5)
    Register-ScheduledTask -TaskName $watchdogTask -Action $action2 -Trigger $trigger2 -Description "Check MEmu VM/ADB health and restart hung instances" -Force | Out-Null
  }
  Log "Scheduled tasks registered (logon: $bootstrapTask, watchdog: $watchdogTask)." "OK"
  Log "Note: MEmu rendering requires an active interactive desktop session; see DEPLOY.md." "WARN"
}

Log "Bootstrap complete." "OK"
