@echo off
setlocal EnableExtensions DisableDelayedExpansion

rem ===========================================================================
rem Decor Vault RDP host preparation (single-RDP default profile)
rem   scripts\rdp-prepare.bat [--check-only] [--with-shkeeper] [--skip-memu]
rem                             [--allow-mock] [--allow-two-memu]
rem
rem Logs are mirrored to logs\rdp-prepare-<timestamp>.log.
rem Exit codes: 0 ready, 1 critical failure, 2 invalid usage.
rem ===========================================================================

set "SCRIPT_DIR=%~dp0"
for %%I in ("%SCRIPT_DIR%..") do set "ROOT=%%~fI"
set "SCRIPTS_DIR=%ROOT%\scripts"
set "WORKER_DIR=%ROOT%\worker"
set "LOG_DIR=%ROOT%\logs"
set "ENV_FILE=%ROOT%\.env"
set "ENV_EXAMPLE=%ROOT%\.env.example"
set "WORKER_ENV=%WORKER_DIR%\.env"

if defined RDP_PREPARE_ACTIVE goto :running

set "RDP_PREPARE_ACTIVE=1"
set "RDP_PREPARE_SELF=%~f0"
set "RDP_PREPARE_ARGS=%*"
if not exist "%LOG_DIR%" mkdir "%LOG_DIR%" >nul 2>&1
set "RDP_PREPARE_STAMP="
for /f "delims=" %%T in ('powershell -NoProfile -Command "Get-Date -Format yyyyMMdd-HHmmssfff" 2^>nul') do set "RDP_PREPARE_STAMP=%%T"
if not defined RDP_PREPARE_STAMP set "RDP_PREPARE_STAMP=manual"
set "RDP_PREPARE_LOG=%LOG_DIR%\rdp-prepare-%RDP_PREPARE_STAMP%.log"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$sw = New-Object System.IO.StreamWriter($env:RDP_PREPARE_LOG, $true, (New-Object System.Text.UTF8Encoding($false))); $sw.AutoFlush = $true; $a = @(); if ($env:RDP_PREPARE_ARGS) { $a = @($env:RDP_PREPARE_ARGS -split '\s+' | Where-Object { $_ }) }; & $env:RDP_PREPARE_SELF @a 2>&1 | ForEach-Object { $line = [string]$_; Write-Host $line; $sw.WriteLine($line) }; $rc = $LASTEXITCODE; $sw.Dispose(); exit $rc"
set "WRAPPER_RC=%ERRORLEVEL%"
exit /b %WRAPPER_RC%

:running
pushd "%ROOT%" >nul 2>&1
if errorlevel 1 (
  echo [FAIL] Could not enter repo root: %ROOT%
  exit /b 1
)

set "CHECK_ONLY=0"
set "WITH_SHKEEPER=0"
set "SKIP_MEMU=0"
set "ALLOW_MOCK=0"
set "ALLOW_TWO_MEMU=0"

:parse_args
if "%~1"=="" goto :args_done
if /i "%~1"=="--check-only" (
  set "CHECK_ONLY=1"
) else if /i "%~1"=="--with-shkeeper" (
  set "WITH_SHKEEPER=1"
) else if /i "%~1"=="--skip-memu" (
  set "SKIP_MEMU=1"
) else if /i "%~1"=="--allow-mock" (
  set "ALLOW_MOCK=1"
) else if /i "%~1"=="--allow-two-memu" (
  set "ALLOW_TWO_MEMU=1"
) else if /i "%~1"=="--help" (
  call :Usage
  popd >nul 2>&1
  exit /b 0
) else if /i "%~1"=="-h" (
  call :Usage
  popd >nul 2>&1
  exit /b 0
) else (
  echo [FAIL] Unknown option: %~1
  call :Usage
  popd >nul 2>&1
  exit /b 2
)
shift
goto :parse_args
:args_done

echo ============================================================
echo  Decor Vault RDP preparation
echo  Root:      %ROOT%
echo  Log:       %RDP_PREPARE_LOG%
if "%CHECK_ONLY%"=="1" echo  Mode:      CHECK ONLY - no changes will be made
if not "%CHECK_ONLY%"=="1" echo  Mode:      PREPARE - preflight, stack, verify, worker venv, MEmu 0
if "%WITH_SHKEEPER%"=="1" echo  SHKeeper:  enabled via compose profile shkeeper
if "%SKIP_MEMU%"=="1" echo  MEmu:      skipped by --skip-memu
echo ============================================================
set "FAILURES=0"

call :Section "Preflight"

rem --- Required tools --------------------------------------------------------
set "DOCKER_BIN="
for /f "delims=" %%P in ('where docker.exe 2^>nul') do if not defined DOCKER_BIN set "DOCKER_BIN=%%P"
if not defined DOCKER_BIN if exist "%ProgramFiles%\Docker\Docker\resources\bin\docker.exe" set "DOCKER_BIN=%ProgramFiles%\Docker\Docker\resources\bin\docker.exe"
if defined DOCKER_BIN goto :tool_docker_ok
call :Fail "Missing tool: docker. Checked PATH for docker.exe and %ProgramFiles%\Docker\Docker\resources\bin\docker.exe. Install Docker Desktop and reopen the terminal."
goto :tool_node
:tool_docker_ok
call :Ok "docker: %DOCKER_BIN%"

:tool_node
set "NODE_BIN="
for /f "delims=" %%P in ('where node.exe 2^>nul') do if not defined NODE_BIN set "NODE_BIN=%%P"
if defined NODE_BIN goto :tool_node_ok
call :Fail "Missing tool: node.exe. Checked PATH via where node.exe and default install dir %ProgramFiles%\nodejs. Install Node.js 20 LTS and reopen the terminal."
goto :tool_npm
:tool_node_ok
call :Ok "node: %NODE_BIN%"

:tool_npm
set "NPM_BIN="
for /f "delims=" %%P in ('where npm.cmd 2^>nul') do if not defined NPM_BIN set "NPM_BIN=%%P"
if not defined NPM_BIN for /f "delims=" %%P in ('where npm 2^>nul') do if not defined NPM_BIN set "NPM_BIN=%%P"
if defined NPM_BIN goto :tool_npm_ok
call :Fail "Missing tool: npm. Checked PATH via where npm.cmd and where npm. Reinstall Node.js 20 LTS so npm is on PATH."
goto :tool_python
:tool_npm_ok
call :Ok "npm: %NPM_BIN%"

:tool_python
set "PYTHON_BIN="
for /f "delims=" %%P in ('where python.exe 2^>nul') do if not defined PYTHON_BIN set "PYTHON_BIN=%%P"
if defined PYTHON_BIN goto :tool_python_ok
call :Fail "Missing tool: python.exe. Checked PATH via where python.exe. Install Python 3.11+ with the venv module and tick Add python.exe to PATH."
goto :tool_memuc
:tool_python_ok
call :Ok "python: %PYTHON_BIN%"

:tool_memuc
set "MEMUC="
if exist "C:\Program Files\Microvirt\MEmu\memuc.exe" set "MEMUC=C:\Program Files\Microvirt\MEmu\memuc.exe"
if not defined MEMUC if exist "C:\Program Files (x86)\Microvirt\MEmu\memuc.exe" set "MEMUC=C:\Program Files (x86)\Microvirt\MEmu\memuc.exe"
if not defined MEMUC if exist "D:\Program Files\Microvirt\MEmu\memuc.exe" set "MEMUC=D:\Program Files\Microvirt\MEmu\memuc.exe"
if not defined MEMUC if exist "D:\Program Files (x86)\Microvirt\MEmu\memuc.exe" set "MEMUC=D:\Program Files (x86)\Microvirt\MEmu\memuc.exe"
if not defined MEMUC if exist "C:\MEmu\memuc.exe" set "MEMUC=C:\MEmu\memuc.exe"
if not defined MEMUC if exist "D:\MEmu\memuc.exe" set "MEMUC=D:\MEmu\memuc.exe"
if not defined MEMUC for /f "delims=" %%P in ('where memuc.exe 2^>nul') do if not defined MEMUC set "MEMUC=%%P"
if defined MEMUC goto :tool_memuc_ok
if "%SKIP_MEMU%"=="1" call :Warn "Missing tool: memuc.exe. Checked PATH and C:\Program Files\Microvirt\MEmu, C:\Program Files (x86)\Microvirt\MEmu, D:\Program Files\Microvirt\MEmu, D:\Program Files (x86)\Microvirt\MEmu, C:\MEmu, D:\MEmu. Skipped by --skip-memu."
if not "%SKIP_MEMU%"=="1" call :Fail "Missing tool: memuc.exe. Checked PATH and C:\Program Files\Microvirt\MEmu, C:\Program Files (x86)\Microvirt\MEmu, D:\Program Files\Microvirt\MEmu, D:\Program Files (x86)\Microvirt\MEmu, C:\MEmu, D:\MEmu. Install MEmu Play and create VM index 0."
goto :tool_adb
:tool_memuc_ok
call :Ok "memuc.exe: %MEMUC%"

:tool_adb
set "ADB_BIN="
for /f "delims=" %%P in ('where adb.exe 2^>nul') do if not defined ADB_BIN set "ADB_BIN=%%P"
if not defined ADB_BIN if exist "%LOCALAPPDATA%\Android\Sdk\platform-tools\adb.exe" set "ADB_BIN=%LOCALAPPDATA%\Android\Sdk\platform-tools\adb.exe"
if not defined ADB_BIN if defined MEMUC for %%D in ("%MEMUC%") do if exist "%%~dpDadb.exe" set "ADB_BIN=%%~dpDadb.exe"
if defined ADB_BIN goto :tool_adb_ok
if "%SKIP_MEMU%"=="1" call :Warn "Missing tool: adb.exe. Checked PATH, %LOCALAPPDATA%\Android\Sdk\platform-tools\adb.exe and the MEmu install folder. Skipped by --skip-memu."
if not "%SKIP_MEMU%"=="1" call :Fail "Missing tool: adb.exe. Checked PATH, %LOCALAPPDATA%\Android\Sdk\platform-tools\adb.exe and the MEmu install folder. Install Android platform-tools or keep MEmu's bundled adb.exe."
goto :check_files
:tool_adb_ok
call :Ok "adb.exe: %ADB_BIN%"

rem --- Required repo files ---------------------------------------------------
:check_files
for %%F in (
  "%ROOT%\docker-compose.yml"
  "%SCRIPTS_DIR%\prune-artifacts.ps1"
  "%SCRIPTS_DIR%\verify-stack.ps1"
  "%SCRIPTS_DIR%\memu-watchdog.ps1"
  "%WORKER_DIR%\requirements.txt"
  "%WORKER_DIR%\main.py"
) do if not exist "%%~F" call :Fail "Required file missing: %%~F"

rem --- .env presence ---------------------------------------------------------
if exist "%ENV_FILE%" goto :env_present
call :Warn ".env is missing at %ENV_FILE%."
if exist "%ENV_EXAMPLE%" goto :env_copy_template
call :Fail ".env is missing and %ENV_EXAMPLE% was not found. Create .env with production secrets and rerun."
goto :summary
:env_copy_template
copy /y "%ENV_EXAMPLE%" "%ENV_FILE%" >nul
if errorlevel 1 (
  call :Fail "Could not copy %ENV_EXAMPLE% to %ENV_FILE%. Create .env manually and rerun."
) else (
  call :Fail "Copied template %ENV_EXAMPLE% to %ENV_FILE% without touching any existing secrets. Fill real secrets in .env and rerun."
)
goto :summary
:env_present
call :Ok ".env present: %ENV_FILE%"

rem --- Environment policy checks ---------------------------------------------
call :ReadEnv "%ENV_FILE%" PAYMENT_PROVIDER "live"
set "PAYMENT_PROVIDER=%ENV_VALUE%"
call :ReadEnv "%ENV_FILE%" SHKEEPER_API_KEY ""
set "SHKEEPER_API_KEY_SET=%ENV_VALUE%"
call :ReadEnv "%ENV_FILE%" SHKEEPER_WEBHOOK_SECRET ""
set "SHKEEPER_WEBHOOK_SET=%ENV_VALUE%"
call :ReadEnv "%ENV_FILE%" MAX_CONCURRENT_MEMU ""
set "ENV_MAX_MEMU=%ENV_VALUE%"
call :ReadEnv "%WORKER_ENV%" MAX_CONCURRENT_MEMU ""
set "WORKER_MAX_MEMU=%ENV_VALUE%"

echo [INFO] Payment guard: the Compose app runs with NODE_ENV=production.
if /i not "%PAYMENT_PROVIDER%"=="mock" goto :mock_ok
if "%ALLOW_MOCK%"=="1" goto :mock_allowed
call :Fail "PAYMENT_PROVIDER=mock is blocked on the production Compose stack. Set PAYMENT_PROVIDER=shkeeper or nowpayments in .env, or pass --allow-mock only for a local test stack."
goto :mock_done
:mock_allowed
call :Warn "PAYMENT_PROVIDER=mock allowed by --allow-mock. Never take real orders with mock payments."
goto :mock_done
:mock_ok
call :Ok "PAYMENT_PROVIDER=%PAYMENT_PROVIDER% is allowed on the production stack."
:mock_done

if not "%WITH_SHKEEPER%"=="1" goto :shkeeper_notes_done
if "%SHKEEPER_API_KEY_SET%"=="" call :Warn "--with-shkeeper: SHKEEPER_API_KEY is empty in .env. Set it before live checkout."
if "%SHKEEPER_WEBHOOK_SET%"=="" call :Warn "--with-shkeeper: SHKEEPER_WEBHOOK_SECRET is empty in .env. Webhook verification stays disabled until it is set."
if not "%SHKEEPER_WEBHOOK_SET%"=="" call :Info "SHKeeper secrets are present in .env and are not printed."
:shkeeper_notes_done

set "MEMU_CONCURRENCY=%ENV_MAX_MEMU%"
if defined WORKER_MAX_MEMU set "MEMU_CONCURRENCY=%WORKER_MAX_MEMU%"
if not defined MEMU_CONCURRENCY set "MEMU_CONCURRENCY=1"
if "%MEMU_CONCURRENCY%"=="" set "MEMU_CONCURRENCY=1"
echo(%MEMU_CONCURRENCY%| findstr /r /c:"^[0-9][0-9]*$" >nul
if errorlevel 1 goto :memu_count_invalid
if %MEMU_CONCURRENCY% LSS 1 goto :memu_count_invalid
if %MEMU_CONCURRENCY% GTR 1 goto :memu_count_gt1
call :Ok "MAX_CONCURRENT_MEMU=1 matches the single-RDP budget of 1 MEmu VM."
goto :memu_count_done
:memu_count_invalid
call :Fail "MAX_CONCURRENT_MEMU must be a positive integer. Got '%MEMU_CONCURRENCY%' in worker/.env or .env."
goto :memu_count_done
:memu_count_gt1
if "%ALLOW_TWO_MEMU%"=="1" goto :memu_count_allowed
call :Fail "MAX_CONCURRENT_MEMU=%MEMU_CONCURRENCY% exceeds the single-RDP limit of 1 on 4 vCore / 12 GB. Set MAX_CONCURRENT_MEMU=1 in worker/.env and .env, or pass --allow-two-memu only with split-host SHKeeper."
goto :memu_count_done
:memu_count_allowed
call :Warn "MAX_CONCURRENT_MEMU=%MEMU_CONCURRENCY% allowed by --allow-two-memu. This is safe only with split-host SHKeeper, not the 12 GB single-RDP budget."
:memu_count_done

if not "%FAILURES%"=="0" goto :summary
if "%CHECK_ONLY%"=="1" goto :check_only

rem ===========================================================================
rem PREPARE MODE
rem ===========================================================================

call :Section "Docker daemon"
"%DOCKER_BIN%" info >nul 2>&1
set "DOCKER_RC=%ERRORLEVEL%"
if "%DOCKER_RC%"=="0" goto :docker_up
call :Warn "Docker daemon is not responding. Attempting to start Docker Desktop..."
set "DOCKER_DESKTOP=%ProgramFiles%\Docker\Docker\Docker Desktop.exe"
if exist "%DOCKER_DESKTOP%" goto :launch_docker_desktop
call :Warn "Docker Desktop executable not found at %DOCKER_DESKTOP%. Start the Docker engine manually."
goto :wait_docker
:launch_docker_desktop
set "RDP_DOCKER_DESKTOP=%DOCKER_DESKTOP%"
powershell -NoProfile -Command "Start-Process -FilePath $env:RDP_DOCKER_DESKTOP"
:wait_docker
set "DOCKER_WAIT_TIMEOUT=120"
if defined RDP_PREPARE_DOCKER_TIMEOUT set "DOCKER_WAIT_TIMEOUT=%RDP_PREPARE_DOCKER_TIMEOUT%"
call :WaitDocker %DOCKER_WAIT_TIMEOUT%
set "DOCKER_WAIT_RC=%ERRORLEVEL%"
if not "%DOCKER_WAIT_RC%"=="0" goto :docker_failed
:docker_up
call :Ok "Docker daemon is running."
goto :docker_done
:docker_failed
call :Fail "Docker daemon is not running after %DOCKER_WAIT_TIMEOUT%s. Start Docker Desktop or the Docker service, then rerun rdp-prepare.bat."
goto :summary
:docker_done

call :Section "Prune artifacts - bounded cleanup"
powershell -NoProfile -ExecutionPolicy Bypass -File "%SCRIPTS_DIR%\prune-artifacts.ps1" -SkipPostgresVacuum
set "PRUNE_RC=%ERRORLEVEL%"
if "%PRUNE_RC%"=="0" call :Ok "Bounded artifact prune completed."
if not "%PRUNE_RC%"=="0" call :Warn "prune-artifacts.ps1 returned exit code %PRUNE_RC%. Review warnings above and continue."

call :Section "Start Docker Compose stack"
set "COMPOSE_PROFILE="
if "%WITH_SHKEEPER%"=="1" set "COMPOSE_PROFILE=--profile shkeeper"
if "%WITH_SHKEEPER%"=="1" call :Info "Compose profile shkeeper enabled."
"%DOCKER_BIN%" compose --env-file "%ENV_FILE%" -f "%ROOT%\docker-compose.yml" %COMPOSE_PROFILE% up -d --build
set "COMPOSE_RC=%ERRORLEVEL%"
if not "%COMPOSE_RC%"=="0" goto :compose_failed
call :Ok "Docker Compose stack is up."
goto :compose_done
:compose_failed
call :Fail "docker compose up -d --build failed with exit code %COMPOSE_RC%. Review the build output above, fix it, and rerun."
goto :summary
:compose_done

call :Section "Wait for /api/health"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$deadline=(Get-Date).AddSeconds(150); while ((Get-Date) -lt $deadline) { try { $r = Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:3000/api/health' -TimeoutSec 5; if ($r.StatusCode -eq 200) { Write-Output ('health: ' + $r.Content); exit 0 } } catch { }; Start-Sleep -Seconds 2 }; exit 1"
set "HEALTH_RC=%ERRORLEVEL%"
if not "%HEALTH_RC%"=="0" goto :health_failed
call :Ok "/api/health returned HTTP 200."
goto :health_done
:health_failed
call :Fail "/api/health did not return HTTP 200 within 150s. Inspect with docker compose logs app and rerun."
goto :summary
:health_done

call :Section "Verify stack"
powershell -NoProfile -ExecutionPolicy Bypass -File "%SCRIPTS_DIR%\verify-stack.ps1" -BaseUrl "http://127.0.0.1:3000"
set "VERIFY_RC=%ERRORLEVEL%"
if not "%VERIFY_RC%"=="0" call :Fail "verify-stack.ps1 failed with exit code %VERIFY_RC%. Review the failed checks above."
if "%VERIFY_RC%"=="0" call :Ok "verify-stack.ps1 passed."

call :Section "Python worker virtualenv"
set "VENV_DIR=%WORKER_DIR%\.venv"
set "VENV_PY=%VENV_DIR%\Scripts\python.exe"
set "REQ_FILE=%WORKER_DIR%\requirements.txt"
set "REQ_STAMP=%VENV_DIR%\.requirements.sha256"
if exist "%VENV_PY%" goto :venv_exists
call :Info "Creating worker virtualenv at %VENV_DIR%..."
"%PYTHON_BIN%" -m venv "%VENV_DIR%"
set "VENV_RC=%ERRORLEVEL%"
if not "%VENV_RC%"=="0" goto :venv_create_failed
if not exist "%VENV_PY%" goto :venv_create_failed
call :Ok "Worker virtualenv created."
goto :venv_ready
:venv_create_failed
call :Fail "Could not create worker virtualenv with %PYTHON_BIN% -m venv. Exit code %VENV_RC%. Ensure Python includes the venv module."
goto :venv_done
:venv_exists
call :Ok "Worker virtualenv exists: %VENV_PY%"
:venv_ready
call :HashRequirements
if not defined REQ_HASH call :Fail "Could not hash %REQ_FILE%. Reinstall worker requirements manually."
if not defined REQ_HASH goto :venv_done
set "STAMPED_HASH="
if exist "%REQ_STAMP%" set /p STAMPED_HASH=<"%REQ_STAMP%"
if /i "%STAMPED_HASH%"=="%REQ_HASH%" goto :venv_reqs_current
call :Info "Installing worker requirements into virtualenv..."
"%VENV_PY%" -m pip install --disable-pip-version-check -q -r "%REQ_FILE%"
set "PIP_RC=%ERRORLEVEL%"
if not "%PIP_RC%"=="0" goto :venv_pip_failed
> "%REQ_STAMP%" echo %REQ_HASH%
call :Ok "Worker requirements installed and stamp updated."
goto :venv_imports
:venv_pip_failed
call :Fail "pip install failed with exit code %PIP_RC% for %REQ_FILE%."
goto :venv_done
:venv_reqs_current
call :Ok "Worker requirements already up to date."
:venv_imports
"%VENV_PY%" -c "import uiautomator2, psutil, requests, dotenv, PIL" >nul 2>&1
set "IMPORT_RC=%ERRORLEVEL%"
if not "%IMPORT_RC%"=="0" call :Fail "Worker virtualenv imports failed for uiautomator2, psutil, requests, dotenv, PIL. Run: %VENV_PY% -m pip install -r %REQ_FILE%"
if "%IMPORT_RC%"=="0" call :Ok "Worker Python imports verified: uiautomator2, psutil, requests, dotenv, PIL."
:venv_done

if "%SKIP_MEMU%"=="1" goto :memu_skipped
call :Section "MEmu single-instance and ADB readiness"
echo [INFO] memuc.exe: %MEMUC%
echo [INFO] adb.exe:   %ADB_BIN%
echo [INFO] Target VM 0 profile: 2 vCPU, 2-3 GB RAM, 720x1280. Only instance 0 is managed.
echo [INFO] Listing MEmu VMs...
"%MEMUC%" listvms
set "VM_STATE_FILE=%LOG_DIR%\.rdp-prepare-vmstate.tmp"
"%MEMUC%" isvmrunning -i 0 > "%VM_STATE_FILE%" 2>&1
set "VM_STATE="
set /p VM_STATE=<"%VM_STATE_FILE%"
del "%VM_STATE_FILE%" >nul 2>&1
set "VM_RUNNING=0"
echo(%VM_STATE%| findstr /i /r /c:"^[^n]*running" >nul
if not errorlevel 1 set "VM_RUNNING=1"
if "%VM_RUNNING%"=="1" goto :memu_already_running
call :Info "MEmu VM index 0 is not running. Starting only instance 0..."
"%MEMUC%" start -i 0
set "MEMU_START_RC=%ERRORLEVEL%"
if not "%MEMU_START_RC%"=="0" call :Warn "memuc start -i 0 returned exit code %MEMU_START_RC%. Waiting for ADB anyway."
goto :memu_wait_adb
:memu_already_running
call :Ok "MEmu VM index 0 is already running."
:memu_wait_adb
set "ADB_BOOT_TIMEOUT=180"
if defined RDP_PREPARE_ADB_TIMEOUT set "ADB_BOOT_TIMEOUT=%RDP_PREPARE_ADB_TIMEOUT%"
call :Info "Waiting up to %ADB_BOOT_TIMEOUT%s for ADB boot_completed=1 at 127.0.0.1:21503..."
call :WaitAdbBoot %ADB_BOOT_TIMEOUT%
set "ADB_WAIT_RC=%ERRORLEVEL%"
if not "%ADB_WAIT_RC%"=="0" goto :memu_adb_failed
call :Ok "ADB device 127.0.0.1:21503 is online and booted."
goto :memu_watchdog
:memu_adb_failed
call :Fail "MEmu VM index 0 did not reach ADB boot_completed=1 at 127.0.0.1:21503 within %ADB_BOOT_TIMEOUT%s. Check MEmu Manager and logs."
goto :summary
:memu_watchdog
call :Section "MEmu watchdog - once"
echo [INFO] Running scripts/memu-watchdog.ps1 -Once...
powershell -NoProfile -ExecutionPolicy Bypass -File "%SCRIPTS_DIR%\memu-watchdog.ps1" -Once -MemucPath "%MEMUC%" -MemuIndex 0 -MemuAddr "127.0.0.1:21503" -AdbPath "%ADB_BIN%"
set "WATCHDOG_RC=%ERRORLEVEL%"
if not "%WATCHDOG_RC%"=="0" call :Fail "memu-watchdog.ps1 -Once failed with exit code %WATCHDOG_RC%. Check logs/memu-watchdog.log."
if "%WATCHDOG_RC%"=="0" call :Ok "MEmu watchdog check completed."
call :AdbReadyReadOnly
set "ADB_READY_RC=%ERRORLEVEL%"
if not "%ADB_READY_RC%"=="0" goto :memu_adb_failed_after
call :Ok "ADB device 127.0.0.1:21503 is ready after the watchdog check."
goto :memu_done
:memu_adb_failed_after
call :Fail "ADB device 127.0.0.1:21503 is not booted after the watchdog check. Check logs/memu-watchdog.log and MEmu Manager."
goto :memu_done
:memu_skipped
call :Section "MEmu and ADB"
call :Warn "MEmu/ADB readiness skipped by --skip-memu."
:memu_done

echo.
call :Info "worker/main.py was NOT started in live fulfillment mode."
if not exist "%WORKER_DIR%\.env" call :Warn "worker/.env is missing. Create it with scripts\bootstrap-rdp.ps1 -SkipWorker or copy worker\.env.example and set API_BASE_URL plus ADMIN_API_KEY or WORKER_HMAC_SECRET before the dry-run."
echo [INFO] Dry-run first - drives to the final Buy button, stops before tapping it, records a hold with screenshot:
echo        "%VENV_PY%" "%WORKER_DIR%\main.py" --dry-run
echo [INFO] After the dry-run hold is verified in /admin/orders, start live fulfillment with:
echo        powershell -ExecutionPolicy Bypass -File "%SCRIPTS_DIR%\bootstrap-rdp.ps1"
goto :summary

rem ===========================================================================
rem CHECK-ONLY MODE - read-only readiness checks
rem ===========================================================================
:check_only
call :Section "Check-only readiness checks"

"%DOCKER_BIN%" info >nul 2>&1
set "DOCKER_RC=%ERRORLEVEL%"
if not "%DOCKER_RC%"=="0" call :Fail "Docker daemon is not running. Start Docker Desktop, then rerun rdp-prepare.bat."
if "%DOCKER_RC%"=="0" call :Ok "Docker daemon is running."

call :Info "Running prune-artifacts.ps1 -DryRun..."
powershell -NoProfile -ExecutionPolicy Bypass -File "%SCRIPTS_DIR%\prune-artifacts.ps1" -DryRun -SkipPostgresVacuum
set "PRUNE_RC=%ERRORLEVEL%"
if not "%PRUNE_RC%"=="0" call :Warn "Prune dry-run returned exit code %PRUNE_RC%. Review the output above."
if "%PRUNE_RC%"=="0" call :Ok "Prune dry-run completed without changes."

call :Info "Probing http://127.0.0.1:3000/api/health..."
powershell -NoProfile -Command "try { $r = Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:3000/api/health' -TimeoutSec 8; if ($r.StatusCode -eq 200) { Write-Output ('health: ' + $r.Content); exit 0 } else { Write-Output ('unexpected status: ' + $r.StatusCode); exit 1 } } catch { Write-Output ('health error: ' + $_.Exception.Message); exit 1 }"
set "HEALTH_RC=%ERRORLEVEL%"
if not "%HEALTH_RC%"=="0" call :Fail "/api/health is not returning HTTP 200 at http://127.0.0.1:3000. Start the stack and rerun."
if "%HEALTH_RC%"=="0" call :Ok "/api/health returned HTTP 200."

set "VENV_DIR=%WORKER_DIR%\.venv"
set "VENV_PY=%VENV_DIR%\Scripts\python.exe"
set "REQ_FILE=%WORKER_DIR%\requirements.txt"
set "REQ_STAMP=%VENV_DIR%\.requirements.sha256"
if not exist "%VENV_PY%" goto :co_venv_missing
call :Ok "Worker virtualenv exists: %VENV_PY%"
call :HashRequirements
if not defined REQ_HASH goto :co_venv_stale
set "STAMPED_HASH="
if exist "%REQ_STAMP%" set /p STAMPED_HASH=<"%REQ_STAMP%"
if /i not "%STAMPED_HASH%"=="%REQ_HASH%" goto :co_venv_stale
call :Ok "Worker requirements stamp matches worker/requirements.txt."
"%VENV_PY%" -c "import uiautomator2, psutil, requests, dotenv, PIL" >nul 2>&1
set "IMPORT_RC=%ERRORLEVEL%"
if not "%IMPORT_RC%"=="0" call :Fail "Worker virtualenv imports are incomplete. Run rdp-prepare.bat without --check-only to reinstall."
if "%IMPORT_RC%"=="0" call :Ok "Worker Python imports are present."
goto :co_venv_done
:co_venv_missing
call :Fail "Worker virtualenv missing at %VENV_PY%. Run rdp-prepare.bat without --check-only."
goto :co_venv_done
:co_venv_stale
call :Fail "Worker virtualenv is missing its requirements stamp or is out of date with worker/requirements.txt. Run rdp-prepare.bat without --check-only."
:co_venv_done

if "%SKIP_MEMU%"=="1" goto :co_memu_skipped
call :Section "MEmu and ADB readiness - read only"
echo [INFO] memuc.exe: %MEMUC%
echo [INFO] adb.exe:   %ADB_BIN%
echo [INFO] Listing MEmu VMs...
"%MEMUC%" listvms
set "VM_STATE_FILE=%LOG_DIR%\.rdp-prepare-vmstate.tmp"
"%MEMUC%" isvmrunning -i 0 > "%VM_STATE_FILE%" 2>&1
set "VM_STATE="
set /p VM_STATE=<"%VM_STATE_FILE%"
del "%VM_STATE_FILE%" >nul 2>&1
set "VM_RUNNING=0"
echo(%VM_STATE%| findstr /i /r /c:"^[^n]*running" >nul
if not errorlevel 1 set "VM_RUNNING=1"
echo [INFO] isvmrunning -i 0: %VM_STATE%
if "%VM_RUNNING%"=="0" call :Fail "MEmu VM index 0 is not running. Run rdp-prepare.bat without --check-only to boot it."
if "%VM_RUNNING%"=="1" call :Ok "MEmu VM index 0 is running."
call :AdbReadyReadOnly
set "ADB_READY_RC=%ERRORLEVEL%"
if not "%ADB_READY_RC%"=="0" call :Fail "ADB device 127.0.0.1:21503 is offline or not booted to sys.boot_completed=1."
if "%ADB_READY_RC%"=="0" call :Ok "ADB device 127.0.0.1:21503 is online and booted."
goto :co_memu_done
:co_memu_skipped
call :Warn "MEmu/ADB readiness skipped by --skip-memu."
:co_memu_done
if not exist "%WORKER_DIR%\.env" call :Warn "worker/.env is missing. The dry-run needs API_BASE_URL plus ADMIN_API_KEY or WORKER_HMAC_SECRET."
call :Info "Skipped in check-only mode: prune cleanup, compose up, verify-stack, venv install, MEmu boot, watchdog."
goto :summary

rem ===========================================================================
rem Summary
rem ===========================================================================
:summary
echo.
echo ============================================================
if "%FAILURES%"=="0" echo RESULT: READY - all critical checks passed.
if not "%FAILURES%"=="0" echo RESULT: FAILED - critical failures: %FAILURES%
echo LOG:    %RDP_PREPARE_LOG%
if "%CHECK_ONLY%"=="1" echo NOTE:   check-only mode made no changes.
echo ============================================================
popd >nul 2>&1
if "%FAILURES%"=="0" exit /b 0
exit /b 1

rem ===========================================================================
rem Helpers
rem ===========================================================================
:Usage
echo Usage: scripts\rdp-prepare.bat [flags]
echo.
echo Prepares a Windows RDP host for Decor Vault: preflight tools and .env,
echo bounded artifact prune, Docker Compose stack plus health and verify-stack,
echo worker virtualenv, single-instance MEmu VM 0 plus ADB wait and watchdog once.
echo Never starts worker/main.py in live mode.
echo.
echo Flags:
echo   --check-only      Read-only readiness check. Changes nothing, exits non-zero if not ready.
echo   --with-shkeeper   Start the self-hosted SHKeeper Compose profile too.
echo   --skip-memu       Skip MEmu and ADB tool checks, boot and watchdog.
echo   --allow-mock      Allow PAYMENT_PROVIDER=mock on the production Compose stack.
echo   --allow-two-memu  Allow MAX_CONCURRENT_MEMU above 1. Split-host SHKeeper only.
echo   --help            Show this help.
echo.
echo Logs:     logs\rdp-prepare-YYYYMMDD-HHMMSS.log
echo Exit:     0 ready, 1 critical failure, 2 invalid usage
echo Dry-run:  python worker\main.py --dry-run  after prep prepares worker\.venv
goto :eof

:Section
echo.
echo --- %~1 ---
goto :eof

:Info
echo [INFO] %~1
goto :eof

:Ok
echo [OK]   %~1
goto :eof

:Warn
echo [WARN] %~1
goto :eof

:Fail
echo [FAIL] %~1
set /a FAILURES+=1
goto :eof

:ReadEnv
rem Reads key from a dotenv file. Caller uses ENV_VALUE after the call.
set "ENV_VALUE="
if not exist "%~1" goto :readenv_defaults
for /f "usebackq eol=# tokens=1,* delims==" %%A in ("%~1") do (
  if /i "%%~A"=="%~2" set "ENV_VALUE=%%B"
)
:readenv_defaults
if not defined ENV_VALUE if not "%~3"=="" set "ENV_VALUE=%~3"
if defined ENV_VALUE set "ENV_VALUE=%ENV_VALUE:"=%"
if defined ENV_VALUE set "ENV_VALUE=%ENV_VALUE:'=%"
goto :eof

:HashRequirements
set "REQ_HASH="
set "RDP_HASH_FILE=%REQ_FILE%"
for /f "usebackq delims=" %%H in (`powershell -NoProfile -Command "(Get-FileHash -Algorithm SHA256 -LiteralPath $env:RDP_HASH_FILE).Hash" 2^>nul`) do set "REQ_HASH=%%H"
goto :eof

:WaitDocker
set /a WAIT_TRIES=%~1/2
if %WAIT_TRIES% LSS 1 set "WAIT_TRIES=1"
for /l %%I in (1,1,%WAIT_TRIES%) do (
  "%DOCKER_BIN%" info >nul 2>&1
  if not errorlevel 1 exit /b 0
  ping -n 3 127.0.0.1 >nul 2>&1
)
exit /b 1

:WaitAdbBoot
set "RDP_ADB=%ADB_BIN%"
set "RDP_BOOT_TIMEOUT=%~1"
powershell -NoProfile -Command "$a=$env:RDP_ADB; $addr='127.0.0.1:21503'; $deadline=(Get-Date).AddSeconds([int]$env:RDP_BOOT_TIMEOUT); do { & $a connect $addr *> $null; $dev = (& $a devices 2>$null | Out-String); if ($dev -match ([regex]::Escape($addr) + '\s+device')) { $boot = (& $a -s $addr shell getprop sys.boot_completed 2>$null | Out-String).Trim(); if ($boot -eq '1') { exit 0 } }; Start-Sleep -Seconds 3 } while ((Get-Date) -lt $deadline); exit 1"
if errorlevel 1 exit /b 1
exit /b 0

:AdbReadyReadOnly
set "RDP_ADB=%ADB_BIN%"
powershell -NoProfile -Command "$a=$env:RDP_ADB; $addr='127.0.0.1:21503'; $dev = (& $a devices 2>$null | Out-String); if ($dev -notmatch ([regex]::Escape($addr) + '\s+device')) { exit 1 }; $boot = (& $a -s $addr shell getprop sys.boot_completed 2>$null | Out-String).Trim(); if ($boot -eq '1') { exit 0 } else { exit 1 }"
if errorlevel 1 exit /b 1
exit /b 0
