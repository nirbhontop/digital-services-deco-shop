#requires -Version 5.1
<#
.SYNOPSIS
  Decor Vault end-to-end stack smoke test for a running shop (local or public URL).
.DESCRIPTION
  Checks /api/health, catalogue API, admin auth enforcement, Bearer admin access,
  worker fleet endpoints (heartbeat + status) and the storefront/help routes.
  Read-only except for one probe heartbeat (workerId "verify-stack-probe").
.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts/verify-stack.ps1
  powershell -ExecutionPolicy Bypass -File scripts/verify-stack.ps1 -BaseUrl https://shop.example.com -AdminApiKey $env:ADMIN_API_KEY -RequireWorkerOnline
#>
param(
  [string]$BaseUrl = "http://127.0.0.1:3000",
  [string]$AdminApiKey = "",
  [string]$WorkerId = "",
  [switch]$RequireWorkerOnline,
  [int]$TimeoutSec = 20
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$script:Passed = 0
$script:Failed = 0
$script:Rows = New-Object System.Collections.Generic.List[object]

$Root = Split-Path -Parent $PSScriptRoot

function Read-DotEnvValue {
  param([string]$Path, [string]$Key)
  if (-not (Test-Path -LiteralPath $Path)) { return "" }
  foreach ($line in Get-Content -LiteralPath $Path) {
    $trimmed = $line.Trim()
    if ($trimmed.StartsWith("#") -or -not $trimmed.Contains("=")) { continue }
    $idx = $trimmed.IndexOf("=")
    $name = $trimmed.Substring(0, $idx).Trim()
    if ($name -ne $Key) { continue }
    $value = $trimmed.Substring($idx + 1).Trim()
    if (($value.StartsWith('"') -and $value.EndsWith('"')) -or ($value.StartsWith("'") -and $value.EndsWith("'"))) {
      $value = $value.Substring(1, $value.Length - 2)
    }
    return $value
  }
  return ""
}

if (-not $AdminApiKey) {
  $AdminApiKey = $env:ADMIN_API_KEY
  if (-not $AdminApiKey) { $AdminApiKey = Read-DotEnvValue -Path (Join-Path $Root ".env") -Key "ADMIN_API_KEY" }
}

function Check {
  param([string]$Name, [bool]$Condition, [string]$Detail = "")
  if ($Condition) {
    $script:Passed++
    $script:Rows.Add([pscustomobject]@{ Result = "PASS"; Check = $Name; Detail = $Detail })
    Write-Host ("  [PASS] {0} {1}" -f $Name, $Detail) -ForegroundColor Green
  } else {
    $script:Failed++
    $script:Rows.Add([pscustomobject]@{ Result = "FAIL"; Check = $Name; Detail = $Detail })
    Write-Host ("  [FAIL] {0} {1}" -f $Name, $Detail) -ForegroundColor Red
  }
}

function Invoke-Http {
  param(
    [string]$Method = "GET",
    [string]$Path,
    [hashtable]$Headers = @{},
    [object]$Body = $null
  )
  $url = $BaseUrl.TrimEnd("/") + $Path
  $params = @{
    Uri = $url
    Method = $Method
    Headers = $Headers
    UseBasicParsing = $true
    TimeoutSec = $TimeoutSec
    ErrorAction = "Stop"
  }
  if ($null -ne $Body) {
    $params["Body"] = ($Body | ConvertTo-Json -Depth 10 -Compress)
    $params["ContentType"] = "application/json"
  }
  try {
    $resp = Invoke-WebRequest @params
    $content = $resp.Content
    if ($content -is [byte[]]) { $content = [System.Text.Encoding]::UTF8.GetString($content) }
    $json = $null
    try { $json = $content | ConvertFrom-Json } catch { }
    return [pscustomobject]@{ Status = [int]$resp.StatusCode; Json = $json; Raw = $content; Error = $null }
  } catch {
    $response = $_.Exception.Response
    if ($null -eq $response) {
      return [pscustomobject]@{ Status = 0; Json = $null; Raw = ""; Error = $_.Exception.Message }
    }
    $status = 0
    try { $status = [int]$response.StatusCode } catch { }
    $raw = ""
    try {
      $stream = $response.GetResponseStream()
      if ($null -ne $stream) {
        $reader = New-Object System.IO.StreamReader($stream)
        $raw = $reader.ReadToEnd()
        $reader.Dispose()
      }
    } catch { }
    $json = $null
    try { $json = $raw | ConvertFrom-Json } catch { }
    return [pscustomobject]@{ Status = $status; Json = $json; Raw = $raw; Error = $_.Exception.Message }
  }
}

$authHeaders = @{}
if ($AdminApiKey) { $authHeaders["Authorization"] = "Bearer $AdminApiKey" }

Write-Host ""
Write-Host "Decor Vault stack verification -> $BaseUrl" -ForegroundColor Cyan
Write-Host ""

Write-Host "[1] Health & database"
$health = Invoke-Http -Path "/api/health"
Check "GET /api/health returns 200" ($health.Status -eq 200) "(status=$($health.Status))"
Check "health payload status=ok and database=ok" ($null -ne $health.Json -and $health.Json.status -eq "ok" -and $health.Json.database -eq "ok") "$($health.Raw)"
$healthStatus = [int]$health.Status

Write-Host ""
Write-Host "[2] Storefront & catalogue"
$homePage = Invoke-Http -Path "/"
Check "GET / returns 200" ($homePage.Status -eq 200) "(status=$($homePage.Status))"
Check "storefront carries Decor Vault brand" ($homePage.Raw -match "Decor Vault")
$help = Invoke-Http -Path "/help"
Check "GET /help returns 200" ($help.Status -eq 200) "(status=$($help.Status))"
$items = Invoke-Http -Path "/api/items?limit=5"
$itemCount = 0
if ($null -ne $items.Json -and $null -ne $items.Json.items) { $itemCount = @($items.Json.items).Count }
Check "GET /api/items returns seeded catalogue" ($items.Status -eq 200 -and $itemCount -gt 0) "(status=$($items.Status), items=$itemCount)"

Write-Host ""
Write-Host "[2b] Payment provider & asset/network options"
$pay = Invoke-Http -Path "/api/payment-options"
$pairs = @()
if ($null -ne $pay.Json -and $null -ne $pay.Json.assets) { $pairs = @($pay.Json.assets) }
$pairsValid = $pairs.Count -gt 0
foreach ($pair in $pairs) {
  if (-not $pair.asset -or -not $pair.network) { $pairsValid = $false }
}
Check "GET /api/payment-options returns provider + explicit (asset, network) pairs" ($pay.Status -eq 200 -and $null -ne $pay.Json.provider -and $pairsValid) "(status=$($pay.Status), provider=$($pay.Json.provider), mode=$($pay.Json.mode), fallback=$($pay.Json.fallback), pairs=$($pairs.Count))"
$probeSku = ""
$catalogItems = @()
if ($null -ne $items.Json -and $null -ne $items.Json.items) { $catalogItems = @($items.Json.items) }
foreach ($ci in $catalogItems) {
  if ($null -ne $ci.price -and $ci.price.currency -eq "USD" -and [int]$ci.price.amountCents -gt 0) { $probeSku = [string]$ci.skuId; break }
}
if (-not $probeSku -and $catalogItems.Count -gt 0) { $probeSku = [string]$catalogItems[0].skuId }
if (-not $probeSku) {
  Check "payable catalogue SKU available for pair validation probe" $false "no items returned"
} else {
  $badPair = Invoke-Http -Method "POST" -Path "/api/orders" -Body @{ skuId = $probeSku; buyerEmail = "pair-probe@example.com"; asset = "USDT"; network = "BTC" }
  $badPairCode = if ($null -ne $badPair.Json -and $null -ne $badPair.Json.code) { [string]$badPair.Json.code } else { "" }
  $badPairExpected = ($badPair.Status -eq 400 -or $badPair.Status -eq 409) -and ($badPairCode -match 'INVALID_ASSET|INVALID_NETWORK|UNSUPPORTED_ASSET_NETWORK')
  Check "invalid (asset, network) order is rejected with 400/409" $badPairExpected "(status=$($badPair.Status), code=$badPairCode, sku=$probeSku)"
  $badAsset = Invoke-Http -Method "POST" -Path "/api/orders" -Body @{ skuId = $probeSku; buyerEmail = "pair-probe@example.com"; asset = "DOGE"; network = "DOGE" }
  $badAssetCode = if ($null -ne $badAsset.Json -and $null -ne $badAsset.Json.code) { [string]$badAsset.Json.code } else { "" }
  $badAssetExpected = ($badAsset.Status -eq 400 -or $badAsset.Status -eq 409) -and ($badAssetCode -match 'INVALID_ASSET|UNSUPPORTED_ASSET_NETWORK')
  Check "unsupported asset order is rejected with 400/409" $badAssetExpected "(status=$($badAsset.Status), code=$badAssetCode)"
}

Write-Host ""
Write-Host "[2c] External webhook signature enforcement"
$shSecret = $env:SHKEEPER_WEBHOOK_SECRET
if (-not $shSecret) { $shSecret = Read-DotEnvValue -Path (Join-Path $Root ".env") -Key "SHKEEPER_WEBHOOK_SECRET" }
$shExpected = if ($shSecret) { 401 } else { 503 }
$shProbe = Invoke-Http -Method "POST" -Path "/api/webhooks/shkeeper" -Headers @{
  "x-shkeeper-timestamp" = [string][DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
  "x-shkeeper-signature" = ("0" * 64)
} -Body @{ external_id = "verify-stack-probe"; crypto = "LTC"; status = "PAID"; paid = $true; transactions = @() }
Check "POST /api/webhooks/shkeeper rejects bad signature (401/503)" ($shProbe.Status -eq $shExpected) "(status=$($shProbe.Status), expected=$shExpected)"
$npSecret = $env:NOWPAYMENTS_IPN_SECRET
if (-not $npSecret) { $npSecret = Read-DotEnvValue -Path (Join-Path $Root ".env") -Key "NOWPAYMENTS_IPN_SECRET" }
$npExpected = if ($npSecret) { 401 } else { 503 }
$npProbe = Invoke-Http -Method "POST" -Path "/api/webhooks/nowpayments" -Headers @{
  "x-nowpayments-sig" = ("0" * 128)
} -Body @{ payment_status = "finished"; payment_id = "verify-stack-probe"; pay_currency = "ltc"; order_id = "verify-stack-probe"; actually_paid = "1" }
Check "POST /api/webhooks/nowpayments rejects bad signature (401/503)" ($npProbe.Status -eq $npExpected) "(status=$($npProbe.Status), expected=$npExpected)"

Write-Host ""
Write-Host "[3] Admin API auth"
$anon = Invoke-Http -Path "/api/admin/orders"
Check "anonymous GET /api/admin/orders is rejected (401/503)" ($anon.Status -eq 401 -or $anon.Status -eq 503) "(status=$($anon.Status))"
$badKey = Invoke-Http -Path "/api/admin/orders" -Headers @{ Authorization = "Bearer definitely-wrong-key" }
Check "wrong bearer key rejected (401)" ($badKey.Status -eq 401) "(status=$($badKey.Status))"
if (-not $AdminApiKey) {
  Check "ADMIN_API_KEY available for authenticated checks" $false "pass -AdminApiKey or set ADMIN_API_KEY"
} else {
  $orders = Invoke-Http -Path "/api/admin/orders?limit=1" -Headers $authHeaders
  Check "Bearer ADMIN_API_KEY can read /api/admin/orders" ($orders.Status -eq 200 -and $null -ne $orders.Json.orders) "(status=$($orders.Status))"
  $tel = Invoke-Http -Path "/api/admin/settings" -Headers $authHeaders
  Check "Bearer ADMIN_API_KEY can read /api/admin/settings" ($tel.Status -eq 200) "(status=$($tel.Status))"
}

Write-Host ""
Write-Host "[4] Worker fleet endpoints"
if (-not $AdminApiKey) {
  Check "worker endpoint checks skipped without ADMIN_API_KEY" $false "set ADMIN_API_KEY"
} else {
  $probeId = "verify-stack-probe"
  $hb = Invoke-Http -Method "POST" -Path "/api/admin/worker/heartbeat" -Headers $authHeaders -Body @{
    workerId = $probeId
    instanceName = "verify-stack"
    status = "paused"
    claim = $false
    adbConnected = $false
    memuVmState = "starting"
    meta = @{ probe = $true; source = "verify-stack.ps1"; backpressure = "memu_starting"; cpuPercent = 0; freeRamMb = 0 }
  }
  $hbPaused = ($hb.Status -eq 200 -and $null -ne $hb.Json.heartbeat -and $hb.Json.heartbeat.status -eq "paused" -and $hb.Json.heartbeat.memuVmState -eq "starting" -and $hb.Json.heartbeat.meta.backpressure -eq "memu_starting")
  Check "POST /api/admin/worker/heartbeat accepts backpressure fields (paused/memuVmState/meta)" $hbPaused "(status=$($hb.Status))"
  $statusRes = Invoke-Http -Path "/api/admin/worker/status" -Headers $authHeaders
  $workers = @()
  if ($null -ne $statusRes.Json -and $null -ne $statusRes.Json.workers) { $workers = @($statusRes.Json.workers) }
  $probeRow = @($workers | Where-Object { $_.workerId -eq $probeId }) | Select-Object -First 1
  $probeSeen = ($null -ne $probeRow -and $probeRow.memuVmState -eq "starting" -and $probeRow.meta.probe -eq $true)
  Check "GET /api/admin/worker/status lists workers, leaseSeconds + backpressure meta" ($statusRes.Status -eq 200 -and $probeSeen -and $null -ne $statusRes.Json.leaseSeconds -and $null -ne $statusRes.Json.leases) "(status=$($statusRes.Status), workers=$($workers.Count))"
  $badHb = Invoke-Http -Method "POST" -Path "/api/admin/worker/heartbeat" -Body @{ workerId = $probeId; status = "idle" }
  Check "heartbeat without auth rejected (401)" ($badHb.Status -eq 401) "(status=$($badHb.Status))"
  $deliverAnon = Invoke-Http -Method "POST" -Path "/api/admin/worker/deliver" -Body @{ workerId = "x"; orderId = "x"; deliveryPayload = "x" }
  Check "deliver without auth rejected (401)" ($deliverAnon.Status -eq 401) "(status=$($deliverAnon.Status))"
  $holdAnon = Invoke-Http -Method "POST" -Path "/api/admin/worker/hold" -Body @{ workerId = "x"; orderId = "x"; reason = "x" }
  Check "hold without auth rejected (401)" ($holdAnon.Status -eq 401) "(status=$($holdAnon.Status))"

  $onlineWorkers = @($workers | Where-Object { $_.online -eq $true -and $_.meta -ne $null -and $_.meta.probe -ne $true })
  if ($RequireWorkerOnline -or $WorkerId) {
    $target = $onlineWorkers
    if ($WorkerId) { $target = @($workers | Where-Object { $_.workerId -eq $WorkerId -and $_.online -eq $true }) }
    Check "a live MEmu worker heartbeat is online" (@($target).Count -gt 0) "(online=$($onlineWorkers.Count))"
  } elseif (@($onlineWorkers).Count -gt 0) {
    Write-Host ("  [INFO] online workers: {0}" -f (($onlineWorkers | ForEach-Object { $_.workerId }) -join ", ")) -ForegroundColor DarkGray
  } else {
    Write-Host "  [INFO] no live MEmu worker heartbeat yet (run scripts/bootstrap-rdp.ps1)" -ForegroundColor DarkGray
  }
}

Write-Host ""
if ($script:Failed -eq 0) {
  Write-Host ("RESULT: {0} passed, 0 failed" -f $script:Passed) -ForegroundColor Green
  exit 0
} else {
  Write-Host ("RESULT: {0} passed, {1} failed" -f $script:Passed, $script:Failed) -ForegroundColor Red
  exit 1
}
