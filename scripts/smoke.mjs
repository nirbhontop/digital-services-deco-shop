// End-to-end smoke test for the Decor Vault storefront: catalogue + pricing APIs,
// LTC checkout, the webhook processor, operator auth and fulfillment.
// Runs against a live server (npm run start / npm run dev) using the same .env.
//
//   npm run smoke
//   BASE_URL=https://… npm run smoke
//
// It creates real rows in the configured database and restores the Doctor Doom
// price override it temporarily changes. Use a dev database.

import nextEnv from "@next/env";
import { randomBytes } from "node:crypto";
import { PrismaClient } from "@prisma/client";

// Same env loader as Next.js so `\$` escapes in .env resolve identically.
nextEnv.loadEnvConfig(process.cwd(), false);
const base = (process.env.BASE_URL ?? "http://localhost:3000").replace(/\/+$/, "");
const webhookSecret = process.env.LTC_WEBHOOK_SECRET ?? "";
const adminUser = process.env.ADMIN_USERNAME ?? "";
const adminPass = process.env.SMOKE_ADMIN_PASSWORD ?? process.env.ADMIN_PASSWORD ?? "";
const adminApiKey = process.env.ADMIN_API_KEY ?? "";
const prisma = new PrismaClient();

const DOOM_SKU = "1579627916692693103"; // Doctor Doom — seeded override $4.25
const DOOM_OVERRIDE_CENTS = 425;
const ORB_ONLY_SKU = "1427463138634109025"; // Infinite Swirl Bundle — 8,900 Orbs
const ZERO_USD_SKU = "1440063059862487193"; // Aurora Winter Fox — $0.00
const HIDDEN_SKU = "1488244383466651909"; // Chococat — seeded hidden

let passed = 0;
let failed = 0;

function check(name, condition, detail = "") {
  if (condition) {
    passed += 1;
    console.log(`  ok   ${name}`);
  } else {
    failed += 1;
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

async function waitForServer() {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      const response = await fetch(base, { redirect: "manual" });
      if (response.status < 500) return;
    } catch {
      // not up yet
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`Server did not respond at ${base}`);
}

async function jsonRequest(path, { method = "GET", body, headers = {} } = {}) {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: {
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  let json = null;
  try {
    json = await response.json();
  } catch {
    json = null;
  }
  return { status: response.status, json, headers: response.headers };
}

const tx = () => "a1" + randomBytes(31).toString("hex");

async function main() {
  if (!webhookSecret || !adminUser || !adminPass) {
    throw new Error("LTC_WEBHOOK_SECRET, ADMIN_USERNAME and ADMIN_PASSWORD must be set.");
  }
  await waitForServer();

  console.log("\n[1] Storefront & catalogue");
  const home = await fetch(base);
  const homeHtml = await home.text();
  check("GET / returns 200", home.status === 200);
  check("home renders the Discord collectibles UI", homeHtml.includes("Search collectibles") && homeHtml.includes("Compare official"));
  check("home embeds the seeded catalogue", homeHtml.includes("Doctor Doom") && homeHtml.includes("Avatar Decorations"));
  check(
    "home carries the Decor Vault brand + Help Center link",
    homeHtml.includes("Decor Vault") &&
      homeHtml.includes("Collectibles") &&
      homeHtml.includes("/help"),
  );

  console.log("\n[1b] Help Center");
  const help = await fetch(`${base}/help`);
  const helpHtml = await help.text();
  check("GET /help returns 200", help.status === 200);
  check(
    "help page shows Decor Vault self-service support with no Discord invite link",
    helpHtml.includes("Help Center") &&
      helpHtml.includes("Decor Vault") &&
      helpHtml.includes("Vault support") &&
      helpHtml.includes("Live support") &&
      helpHtml.includes("Litecoin") &&
      !helpHtml.includes("discord.gg") &&
      !helpHtml.includes("supportServerUrl"),
  );
  check(
    "help page links back to the storefront",
    helpHtml.includes("Back to the shop") && helpHtml.includes("href=\"/\""),
  );

  const catalogue = await jsonRequest("/api/items?q=doctor%20doom");
  const doom = catalogue.json?.items?.find((row) => row.skuId === DOOM_SKU);
  check("GET /api/items finds Doctor Doom", catalogue.status === 200 && Boolean(doom));
  check("seeded override resolves to $4.25", doom?.price?.source === "override" && doom?.price?.amountCents === 425 && doom?.price?.display === "$4.25");
  const tiered = await jsonRequest("/api/items?category=PROFILE_FRAME");
  const rulePriced = tiered.json?.items?.find((row) => row.price?.source === "rule");
  check("tier rules still price the catalogue", tiered.status === 200 && Boolean(rulePriced));
  check("catalogue count matches seeded rows", (tiered.json?.count ?? 0) > 50);

  console.log("\n[2] Per-item price change drives checkout");
  const apiHeaders = { "x-admin-api-key": adminApiKey };
  const rulesRes = await jsonRequest("/api/admin/price-rules", { headers: apiHeaders });
  check("existing admin API key auth still works", rulesRes.status === 200 && Array.isArray(rulesRes.json?.rules) && rulesRes.json.rules.length >= 20);
  const patchPrice = await jsonRequest(`/api/admin/items/${DOOM_SKU}`, {
    method: "PATCH",
    headers: apiHeaders,
    body: { customPriceOverrideCents: 399 },
  });
  check("PATCH item override to $3.99", patchPrice.status === 200 && patchPrice.json?.item?.price?.amountCents === 399, JSON.stringify(patchPrice.json).slice(0, 200));

  console.log("\n[3] Order creation");
  const badOrder = await jsonRequest("/api/orders", {
    method: "POST",
    body: { skuId: DOOM_SKU, buyerEmail: "not-an-email" },
  });
  check("invalid email rejected with 400", badOrder.status === 400 && badOrder.json?.code === "VALIDATION_ERROR");
  check("validation details name the field", Boolean(badOrder.json?.details?.buyerEmail));

  const unknown = await jsonRequest("/api/orders", {
    method: "POST",
    body: { skuId: "999999999999999999", buyerEmail: "buyer@example.com" },
  });
  check("unknown SKU rejected with 404", unknown.status === 404 && unknown.json?.code === "ITEM_NOT_FOUND");
  const hidden = await jsonRequest("/api/orders", {
    method: "POST",
    body: { skuId: HIDDEN_SKU, buyerEmail: "buyer@example.com" },
  });
  check("hidden collectible cannot be bought", hidden.status === 404 && hidden.json?.code === "ITEM_NOT_FOUND");
  const orbOnly = await jsonRequest("/api/orders", {
    method: "POST",
    body: { skuId: ORB_ONLY_SKU, buyerEmail: "buyer@example.com" },
  });
  check("Orbs-only collectible rejected for LTC", orbOnly.status === 409 && orbOnly.json?.code === "NOT_PURCHASABLE_WITH_LTC");
  const zeroUsd = await jsonRequest("/api/orders", {
    method: "POST",
    body: { skuId: ZERO_USD_SKU, buyerEmail: "buyer@example.com" },
  });
  check("$0.00 collectible rejected for LTC", zeroUsd.status === 409 && zeroUsd.json?.code === "NOT_PURCHASABLE_WITH_LTC");

  const created = await jsonRequest("/api/orders", {
    method: "POST",
    body: { skuId: DOOM_SKU, buyerEmail: "Buyer+Smoke@Example.com" },
  });
  const order = created.json?.order;
  check("POST /api/orders returns 201", created.status === 201, JSON.stringify(created.json));
  if (!order) throw new Error("cannot continue without an order");
  check("order starts pending_payment", order.status === "pending_payment");
  check("order id is 36 hex chars", /^[a-f0-9]{36}$/.test(order.id));
  check("order embeds the collectible snapshot", order.item?.skuId === DOOM_SKU && order.item?.name?.includes("Doctor Doom") && Boolean(order.item?.assetUrl));
  check("quote locks the custom price ($3.99)", order.quoteUsdCents === 399);
  check("locked LTC amount = ceil(399 cents / $120 rate) at 8 dp", order.expectedLtcAmount === "0.03325000", order.expectedLtcAmount);
  check("deposit address looks like sandbox tltc1…", order.ltcAddress.startsWith("tltc1"));
  const ttlMs = new Date(order.expiresAt).getTime() - new Date(order.createdAt).getTime();
  check("quote expiry is 15 minutes", Math.abs(ttlMs - 15 * 60_000) < 1500, `${ttlMs}ms`);

  const storedEmail = await prisma.order.findUnique({ where: { id: order.id }, select: { buyerEmail: true, itemSku: true } });
  check("buyer email normalized + order linked by SKU", storedEmail?.buyerEmail === "buyer+smoke@example.com" && storedEmail?.itemSku === DOOM_SKU);

  // Restore the seeded override and confirm a new quote uses it again.
  const restore = await jsonRequest(`/api/admin/items/${DOOM_SKU}`, {
    method: "PATCH",
    headers: apiHeaders,
    body: { customPriceOverrideCents: DOOM_OVERRIDE_CENTS },
  });
  check("override restored to $4.25", restore.status === 200 && restore.json?.item?.price?.amountCents === DOOM_OVERRIDE_CENTS);

  const bundleQuery = await jsonRequest("/api/items?category=BUNDLE");
  const secondItem = bundleQuery.json?.items?.find(
    (row) => row.price?.currency === "USD" && row.price?.amountCents > 0 && row.skuId !== DOOM_SKU,
  );
  check("found a second LTC-purchasable collectible", Boolean(secondItem), JSON.stringify(bundleQuery.json).slice(0, 160));
  const second = await jsonRequest("/api/orders", {
    method: "POST",
    body: { skuId: secondItem.skuId, buyerEmail: "second@example.com" },
  });
  const order2 = second.json?.order;
  check("second order created at the tier price", second.status === 201 && order2?.quoteUsdCents === secondItem.price.amountCents && order2?.item?.skuId === secondItem.skuId);
  check("second order gets a distinct address", Boolean(order2) && order2.ltcAddress !== order.ltcAddress);

  const afterRestore = await jsonRequest("/api/orders", {
    method: "POST",
    body: { skuId: DOOM_SKU, buyerEmail: "fresh-quote@example.com" },
  });
  check("new quote reflects restored price ($4.25)", afterRestore.status === 201 && afterRestore.json?.order?.quoteUsdCents === DOOM_OVERRIDE_CENTS);
  check("earlier order keeps its locked $3.99 quote", (await jsonRequest(`/api/orders/${order.id}`)).json?.order?.quoteUsdCents === 399);

  console.log("\n[4] Public order tracking");
  const publicOrder = await jsonRequest(`/api/orders/${order.id}`);
  check("GET /api/orders/[id] returns the order", publicOrder.status === 200 && publicOrder.json?.order?.id === order.id);
  check("sandbox order reports paymentMode sandbox", publicOrder.json?.order?.paymentMode === "sandbox");
  check("public DTO masks the buyer email", publicOrder.json?.order?.buyerEmailMasked?.includes("•"));
  const trackingPage = await fetch(`${base}/order/${order.id}`);
  const trackingHtml = await trackingPage.text();
  check("GET /order/[id] renders HTML", trackingPage.status === 200 && trackingHtml.includes(order.orderNumber) && trackingHtml.includes("Send Litecoin"));
  const missing = await jsonRequest("/api/orders/000000000000000000000000000000000000");
  check("unknown order returns 404", missing.status === 404);

  console.log("\n[5] LTC webhook: auth, credits, idempotency");
  const required = order.requiredConfirmations;
  const txUnder = tx();
  const noSecret = await jsonRequest("/api/webhooks/ltc", {
    method: "POST",
    body: { txid: txUnder, toAddress: order.ltcAddress, amountLtc: order.expectedLtcAmount, confirmations: required },
  });
  check("webhook without secret is 401", noSecret.status === 401);
  const wrongSecret = await jsonRequest("/api/webhooks/ltc", {
    method: "POST",
    headers: { "x-webhook-secret": "wrong-secret" },
    body: { txid: txUnder, toAddress: order.ltcAddress, amountLtc: order.expectedLtcAmount, confirmations: required },
  });
  check("webhook with wrong secret is 401", wrongSecret.status === 401);

  const authHeaders = { "x-webhook-secret": webhookSecret };
  const underpay = await jsonRequest("/api/webhooks/ltc", {
    method: "POST",
    headers: authHeaders,
    body: { txid: txUnder, toAddress: order.ltcAddress, amountLtc: "0.00000001", confirmations: required },
  });
  check("underpayment is matched but not credited", underpay.status === 200 && underpay.json?.underpaid === true && underpay.json?.credited === false && underpay.json?.status === "pending_payment");

  const txMain = tx();
  const detect = await jsonRequest("/api/webhooks/ltc", {
    method: "POST",
    headers: authHeaders,
    body: { txid: txMain, toAddress: order.ltcAddress, amountLtc: order.expectedLtcAmount, confirmations: required - 1 },
  });
  check("first detection credits once and enters confirming", detect.status === 200 && detect.json?.credited === true && detect.json?.status === "confirming", JSON.stringify(detect.json));
  check("confirmations recorded below threshold", detect.json?.confirmations === required - 1);
  const credited = await prisma.order.findUnique({ where: { id: order.id }, select: { receivedLtcAmount: true, txid: true } });
  check("received amount in DB equals quote", credited?.receivedLtcAmount.toFixed(8) === order.expectedLtcAmount && credited?.txid === txMain);

  const detectAgain = await jsonRequest("/api/webhooks/ltc", {
    method: "POST",
    headers: authHeaders,
    body: { txid: txMain, toAddress: order.ltcAddress, amountLtc: order.expectedLtcAmount, confirmations: required - 1 },
  });
  check("duplicate event does not re-credit", detectAgain.status === 200 && detectAgain.json?.duplicate === true && detectAgain.json?.credited === false);

  const conflictTx = await jsonRequest("/api/webhooks/ltc", {
    method: "POST",
    headers: authHeaders,
    body: { txid: tx(), toAddress: order.ltcAddress, amountLtc: order.expectedLtcAmount, confirmations: required },
  });
  check("second txid on same live order is rejected (409)", conflictTx.status === 409 && conflictTx.json?.code === "ORDER_TXID_CONFLICT");

  const confirm = await jsonRequest("/api/webhooks/ltc", {
    method: "POST",
    headers: authHeaders,
    body: { txid: txMain, toAddress: order.ltcAddress, amountLtc: order.expectedLtcAmount, confirmations: required },
  });
  check("confirmations at threshold pay + queue fulfillment", confirm.status === 200 && confirm.json?.status === "pending_fulfillment" && confirm.json?.orderId === order.id, JSON.stringify(confirm.json));

  const confirmAgain = await jsonRequest("/api/webhooks/ltc", {
    method: "POST",
    headers: authHeaders,
    body: { txid: txMain, toAddress: order.ltcAddress, amountLtc: order.expectedLtcAmount, confirmations: required },
  });
  check("replayed confirmation is a no-op", confirmAgain.status === 200 && confirmAgain.json?.duplicate === true && confirmAgain.json?.status === "pending_fulfillment");

  const afterPaid = await jsonRequest("/api/webhooks/ltc", {
    method: "POST",
    headers: authHeaders,
    body: { txid: tx(), toAddress: order.ltcAddress, amountLtc: order.expectedLtcAmount, confirmations: required },
  });
  check("extra transaction on a fulfilled order is recorded but not credited", afterPaid.status === 200 && afterPaid.json?.credited === false && afterPaid.json?.status === "pending_fulfillment");

  const reuse = await jsonRequest("/api/webhooks/ltc", {
    method: "POST",
    headers: authHeaders,
    body: { txid: txMain, toAddress: order2.ltcAddress, amountLtc: order2.expectedLtcAmount, confirmations: required },
  });
  check("same txid cannot credit another order (409)", reuse.status === 409 && reuse.json?.code === "TXID_ALREADY_USED", JSON.stringify(reuse.json));

  const paidOrder = await prisma.order.findUnique({ where: { id: order.id } });
  check("DB: order credited exactly once", paidOrder?.txid === txMain && paidOrder?.receivedLtcAmount.toFixed(8) === order.expectedLtcAmount);
  const ledgerCount = await prisma.paymentTransaction.count({ where: { orderId: order.id } });
  const creditedCount = await prisma.paymentTransaction.count({ where: { orderId: order.id, credited: true } });
  check("DB: ledger records 3 observations, exactly 1 credited", ledgerCount === 3 && creditedCount === 1, `total=${ledgerCount} credited=${creditedCount}`);

  console.log("\n[6] Sandbox simulation helper");
  const simDetect = await jsonRequest("/api/dev/simulate", { method: "POST", body: { orderId: order2.id, mode: "detect" } });
  check("simulate detect moves order to confirming", simDetect.status === 200 && simDetect.json?.status === "confirming", JSON.stringify(simDetect.json));
  const simConfirm = await jsonRequest("/api/dev/simulate", { method: "POST", body: { orderId: order2.id, mode: "confirm" } });
  check("simulate confirm moves order to pending_fulfillment", simConfirm.status === 200 && simConfirm.json?.status === "pending_fulfillment", JSON.stringify(simConfirm.json));
  const simAfter = await jsonRequest("/api/dev/simulate", { method: "POST", body: { orderId: order2.id, mode: "confirm" } });
  check("simulate on paid order is rejected (409)", simAfter.status === 409);

  console.log("\n[7] Admin auth");
  const badLogin = await jsonRequest("/api/admin/login", {
    method: "POST",
    body: { username: adminUser, password: `${adminPass}-nope` },
  });
  check("wrong password is 401", badLogin.status === 401 && badLogin.json?.code === "INVALID_CREDENTIALS");
  const login = await jsonRequest("/api/admin/login", {
    method: "POST",
    body: { username: adminUser, password: adminPass },
  });
  check("correct credentials return 200", login.status === 200 && login.json?.ok === true);
  const setCookies = login.headers.getSetCookie();
  const cookie = setCookies.find((value) => value.startsWith("deco_admin_session="));
  check("session cookie issued httpOnly", Boolean(cookie) && /HttpOnly/i.test(cookie) && /SameSite=lax/i.test(cookie));
  const cookieHeader = cookie ? cookie.split(";")[0] : "";

  const noAuth = await jsonRequest("/api/admin/orders");
  check("admin orders without cookie is 401", noAuth.status === 401);
  const forged = await jsonRequest("/api/admin/orders", { headers: { cookie: "deco_admin_session=v1.eyJzdWIiOiJ4In0.bad" } });
  check("forged session cookie is 401", forged.status === 401);
  const adminPage = await fetch(`${base}/admin/orders`, { redirect: "manual" });
  check("admin page without cookie redirects to login", adminPage.status >= 300 && adminPage.status < 400);
  const loginPage = await fetch(`${base}/admin/login`);
  check("login page renders", loginPage.status === 200);

  console.log("\n[7b] Operator pricing console API");
  const adminCookie = { cookie: cookieHeader };
  const itemsNoAuth = await jsonRequest("/api/admin/items?q=doctor");
  check("admin items list requires auth", itemsNoAuth.status === 401);
  const itemsList = await jsonRequest("/api/admin/items?q=doctor%20doom", { headers: adminCookie });
  const listedDoom = itemsList.json?.items?.find((row) => row.skuId === DOOM_SKU);
  check("admin items list works with session cookie", itemsList.status === 200 && Boolean(listedDoom) && itemsList.json?.total >= 1);
  check("listed item carries official + resolved price", listedDoom?.officialPriceCents === 899 && listedDoom?.customPriceOverrideCents === DOOM_OVERRIDE_CENTS && listedDoom?.price?.source === "override");
  const hiddenList = await jsonRequest("/api/admin/items?filter=hidden&limit=100", { headers: adminCookie });
  check("admin items list can filter hidden items", hiddenList.status === 200 && hiddenList.json?.items?.every((row) => row.isHidden === true) && hiddenList.json.items.some((row) => row.skuId === HIDDEN_SKU));
  const overridesList = await jsonRequest("/api/admin/items?filter=overrides&limit=100", { headers: adminCookie });
  check("admin items list can filter custom-priced items", overridesList.status === 200 && overridesList.json?.items?.every((row) => row.customPriceOverrideCents !== null) && overridesList.json.items.some((row) => row.skuId === DOOM_SKU));
  const sessionPatch = await jsonRequest(`/api/admin/items/${DOOM_SKU}`, {
    method: "PATCH",
    headers: adminCookie,
    body: { customPriceOverrideCents: 450 },
  });
  check("session cookie can edit an item price", sessionPatch.status === 200 && sessionPatch.json?.item?.price?.amountCents === 450 && sessionPatch.json?.item?.price?.source === "override");
  const sessionRestore = await jsonRequest(`/api/admin/items/${DOOM_SKU}`, {
    method: "PATCH",
    headers: adminCookie,
    body: { customPriceOverrideCents: DOOM_OVERRIDE_CENTS },
  });
  check("session cookie restores the override", sessionRestore.status === 200 && sessionRestore.json?.item?.price?.amountCents === DOOM_OVERRIDE_CENTS);
  const pricingPage = await fetch(`${base}/admin/pricing`, { headers: { cookie: cookieHeader } });
  const pricingHtml = await pricingPage.text();
  check("pricing console renders for signed-in operator", pricingPage.status === 200 && pricingHtml.includes("Collectible pricing"));
  const pricingAnon = await fetch(`${base}/admin/pricing`, { redirect: "manual" });
  check("pricing console redirects anonymous visitors", pricingAnon.status >= 300 && pricingAnon.status < 400);
  const rulesWithSession = await jsonRequest("/api/admin/price-rules", { headers: adminCookie });
  check("price rules readable with session cookie", rulesWithSession.status === 200 && rulesWithSession.json?.rules?.length >= 20);

  console.log("\n[7c] Runtime settings console API");
  const settingsKey = "shop.runtime_settings_v1";
  const priorSettings = await prisma.appSetting.findUnique({ where: { key: settingsKey } });
  const settingsAnon = await jsonRequest("/api/admin/settings");
  check("settings API requires auth (401)", settingsAnon.status === 401);
  const settingsGet = await jsonRequest("/api/admin/settings", { headers: adminCookie });
  check(
    "settings snapshot readable with session cookie",
    settingsGet.status === 200 &&
      settingsGet.json?.settings?.paymentMode === "sandbox" &&
      settingsGet.json?.settings?.fulfillmentAdapter === "manual_queue" &&
      typeof settingsGet.json?.settings?.ltcEsploraUrl === "string",
    JSON.stringify(settingsGet.json).slice(0, 240),
  );
  check(
    "settings never expose legacy Discord token/card fields",
    settingsGet.json?.settings?.discordAccountToken === undefined &&
      settingsGet.json?.discordToken === undefined &&
      settingsGet.json?.settings?.discordPaymentSourceId === undefined,
  );
  check(
    "settings include Hostinger SMTP status (no secret)",
    settingsGet.json?.settings?.smtpHost !== undefined &&
      settingsGet.json?.smtp?.configured === false &&
      settingsGet.json?.smtp?.source === "none",
    JSON.stringify(settingsGet.json?.smtp),
  );
  check(
    "settings include notification provider + Gmail status (no secret)",
    settingsGet.json?.settings?.notificationProvider === "console" &&
      settingsGet.json?.settings?.gmailUser === "" &&
      settingsGet.json?.gmail?.configured === false &&
      settingsGet.json?.gmail?.source === "none" &&
      settingsGet.json?.settings?.gmailAppPassword === undefined,
    JSON.stringify(settingsGet.json?.gmail),
  );
  check(
    "settings include catalogue auto-fetch status",
    typeof settingsGet.json?.catalogSync?.enabled === "boolean" &&
      typeof settingsGet.json?.catalogSync?.sourceUrl === "string" &&
      settingsGet.json.catalogSync.sourceUrl.startsWith("http") &&
      typeof settingsGet.json?.catalogSync?.intervalMinutes === "number" &&
      settingsGet.json.catalogSync.intervalMinutes >= 1,
    JSON.stringify(settingsGet.json?.catalogSync),
  );
  const syncAnon = await jsonRequest("/api/admin/sync", { method: "POST" });
  check("admin sync trigger requires auth (401)", syncAnon.status === 401);
  const syncForged = await jsonRequest("/api/admin/sync", {
    method: "POST",
    headers: { cookie: "deco_admin_session=forged" },
  });
  check("admin sync trigger rejects a forged session (401)", syncForged.status === 401);
  const settingsByKey = await jsonRequest("/api/admin/settings", { headers: apiHeaders });
  check("settings API still accepts x-admin-api-key", settingsByKey.status === 200 && Boolean(settingsByKey.json?.settings));
  const badSettings = await jsonRequest("/api/admin/settings", {
    method: "PATCH",
    headers: adminCookie,
    body: { paymentMode: "live", ltcWalletAddress: "not-an-ltc-address" },
  });
  check(
    "PATCH invalid live wallet rejected with field error",
    badSettings.status === 400 && badSettings.json?.code === "VALIDATION_ERROR" && Boolean(badSettings.json?.details?.ltcWalletAddress),
    JSON.stringify(badSettings.json),
  );
  const patchSettings = await jsonRequest("/api/admin/settings", {
    method: "PATCH",
    headers: adminCookie,
    body: { ltcRateMarginPercent: "1.5" },
  });
  check(
    "PATCH settings persists margin override",
    patchSettings.status === 200 && patchSettings.json?.settings?.ltcRateMarginPercent === "1.5" && patchSettings.json?.settings?.paymentMode === "sandbox",
    JSON.stringify(patchSettings.json?.settings),
  );
  const restoreSettings = await jsonRequest("/api/admin/settings", {
    method: "PATCH",
    headers: adminCookie,
    body: { ltcRateMarginPercent: "0" },
  });
  check("settings restored to 0% margin", restoreSettings.status === 200 && restoreSettings.json?.settings?.ltcRateMarginPercent === "0");
  if (priorSettings) {
    await prisma.appSetting.update({ where: { key: settingsKey }, data: { value: priorSettings.value } });
  } else {
    await prisma.appSetting.deleteMany({ where: { key: settingsKey } });
  }
  const gmailTestAnon = await jsonRequest("/api/admin/settings/gmail/test", { method: "POST", body: {} });
  check("Gmail test requires auth (401)", gmailTestAnon.status === 401);
  const gmailTestBad = await jsonRequest("/api/admin/settings/gmail/test", {
    method: "POST",
    headers: adminCookie,
    body: { gmailUser: "shop.test@gmail.com", gmailAppPassword: "too-short" },
  });
  check(
    "Gmail test rejects a non-16-character app password without network",
    gmailTestBad.status === 400 && Boolean(gmailTestBad.json?.details?.gmailAppPassword),
    JSON.stringify(gmailTestBad.json),
  );
  const gmailBadSave = await jsonRequest("/api/admin/settings", {
    method: "PATCH",
    headers: adminCookie,
    body: { notificationProvider: "gmail", gmailUser: "shop.test@gmail.com", gmailAppPassword: "nope" },
  });
  check(
    "PATCH Gmail mode with invalid app password rejected",
    gmailBadSave.status === 400 && gmailBadSave.json?.code === "VALIDATION_ERROR" && Boolean(gmailBadSave.json?.details?.gmailAppPassword),
    JSON.stringify(gmailBadSave.json),
  );
  const gmailSave = await jsonRequest("/api/admin/settings", {
    method: "PATCH",
    headers: adminCookie,
    body: { notificationProvider: "gmail", gmailUser: " Shop.Test@Gmail.com ", gmailAppPassword: "abcd efgh ijkl mnop" },
  });
  check(
    "PATCH Gmail address + 16-char app password saved and encrypted",
    gmailSave.status === 200 &&
      gmailSave.json?.settings?.notificationProvider === "gmail" &&
      gmailSave.json?.settings?.gmailUser === "shop.test@gmail.com" &&
      gmailSave.json?.gmail?.configured === true &&
      gmailSave.json?.gmail?.source === "saved" &&
      !JSON.stringify(gmailSave.json).includes("abcdefghijklmnop") &&
      !JSON.stringify(gmailSave.json).includes("gmailAppPassword"),
    JSON.stringify(gmailSave.json?.gmail),
  );
  const gmailRow = await prisma.appSetting.findUnique({ where: { key: settingsKey } });
  check(
    "Gmail app password is not stored in plaintext",
    Boolean(gmailRow?.value) && !gmailRow.value.includes("abcdefghijklmnop") && gmailRow.value.includes("gmailAppPasswordEnc"),
  );
  const gmailRestore = await jsonRequest("/api/admin/settings", {
    method: "PATCH",
    headers: adminCookie,
    body: { notificationProvider: "console", clearGmailAppPassword: true },
  });
  check(
    "Gmail settings cleared back to console",
    gmailRestore.status === 200 &&
      gmailRestore.json?.settings?.notificationProvider === "console" &&
      gmailRestore.json?.gmail?.configured === false,
    JSON.stringify(gmailRestore.json?.gmail),
  );
  if (priorSettings) {
    await prisma.appSetting.update({ where: { key: settingsKey }, data: { value: priorSettings.value } });
  } else {
    await prisma.appSetting.deleteMany({ where: { key: settingsKey } });
  }
  const walletTestBad = await jsonRequest("/api/admin/settings/wallet/test", {
    method: "POST",
    headers: adminCookie,
    body: { ltcWalletAddress: "still-not-valid" },
  });
  check(
    "wallet test reports invalid address without network",
    walletTestBad.status === 200 && walletTestBad.json?.ok === false && walletTestBad.json?.wallet?.valid === false && Boolean(walletTestBad.json?.wallet?.error),
    JSON.stringify(walletTestBad.json),
  );
  const walletTestAnon = await jsonRequest("/api/admin/settings/wallet/test", { method: "POST", body: {} });
  check("wallet test requires auth (401)", walletTestAnon.status === 401);
  const smtpTestAnon = await jsonRequest("/api/admin/settings/smtp/test", { method: "POST", body: {} });
  check("SMTP test requires auth (401)", smtpTestAnon.status === 401);
  const smtpTestMissing = await jsonRequest("/api/admin/settings/smtp/test", {
    method: "POST",
    headers: adminCookie,
    body: { smtpHost: "smtp.hostinger.com", smtpPort: 465, smtpSecure: true, smtpUser: "", smtpPassword: "" },
  });
  check(
    "SMTP test rejects missing mailbox credentials without network",
    smtpTestMissing.status === 400 &&
      Boolean(smtpTestMissing.json?.details?.smtpUser),
    JSON.stringify(smtpTestMissing.json),
  );
  const settingsPage = await fetch(`${base}/admin/settings`, { headers: { cookie: cookieHeader } });
  const settingsHtml = await settingsPage.text();
  check(
    "settings console renders for signed-in operator",
    settingsPage.status === 200 &&
      settingsHtml.includes("Shop settings") &&
      settingsHtml.includes("Discord gift automation") &&
      settingsHtml.includes("Email receipts (Hostinger SMTP)") &&
      settingsHtml.includes("Catalogue auto-fetch") &&
      settingsHtml.includes("Check for new decos now"),
  );
  const settingsPageAnon = await fetch(`${base}/admin/settings`, { redirect: "manual" });
  check("settings console redirects anonymous visitors", settingsPageAnon.status >= 300 && settingsPageAnon.status < 400);

  console.log("\n[8] Admin console API + fulfillment");
  const list = await jsonRequest("/api/admin/orders?status=pending_fulfillment&q=doctor", { headers: adminCookie });
  check("filter by status + query works", list.status === 200 && list.json?.orders?.length >= 1 && list.json.orders.every((row) => row.status === "pending_fulfillment") && list.json.orders.some((row) => row.id === order.id), JSON.stringify(list.json).slice(0, 200));
  check("status counts returned", typeof list.json?.counts?.total === "number" && list.json.counts.pending_fulfillment >= 1);
  check("list reports the configured fulfillment adapter", list.json?.fulfillment?.adapter === "manual_queue");
  const detail = await jsonRequest(`/api/admin/orders/${order.orderNumber}`, { headers: adminCookie });
  check("admin detail lookup by order number", detail.status === 200 && detail.json?.order?.id === order.id && detail.json.order.logs.length >= 2);
  check("admin detail exposes full buyer email + item", detail.json?.order?.buyerEmail === "buyer+smoke@example.com" && detail.json?.order?.item?.skuId === DOOM_SKU);
  check("admin detail omits legacy purchase attempts list", detail.json?.order?.purchaseAttempts === undefined);
  const retryManual = await jsonRequest(`/api/admin/orders/${order.id}/retry`, {
    method: "POST",
    headers: adminCookie,
    body: {},
  });
  check("automated retry rejected when adapter is manual_queue (409)", retryManual.status === 409 && retryManual.json?.code === "AUTOMATED_FULFILLMENT_DISABLED", JSON.stringify(retryManual.json));
  const retryNoAuth = await jsonRequest(`/api/admin/orders/${order.id}/retry`, { method: "POST", body: {} });
  check("automated retry without auth is 401", retryNoAuth.status === 401);

  const forbiddenFulfill = await jsonRequest(`/api/admin/orders/${order2.id}/fulfill`, {
    method: "POST",
    body: { deliveryPayload: "nope" },
  });
  check("fulfill with no auth is 401", forbiddenFulfill.status === 401);

  const deliverUrl = `https://example.com/download/${randomBytes(6).toString("hex")}`;
  const fulfill = await jsonRequest(`/api/admin/orders/${order.id}/fulfill`, {
    method: "POST",
    headers: adminCookie,
    body: { deliveryPayload: deliverUrl, operatorNote: "Smoke test delivery" },
  });
  check("fulfill marks order delivered", fulfill.status === 200 && fulfill.json?.order?.status === "delivered", JSON.stringify(fulfill.json).slice(0, 250));
  check("admin sees decrypted payload + operator note", fulfill.json?.order?.deliveryPayload === deliverUrl && fulfill.json?.order?.operatorNote === "Smoke test delivery");
  check("fulfillment log appended", fulfill.json?.order?.logs?.some((log) => log.action === "manual_delivery"));

  const stored = await prisma.order.findUnique({ where: { id: order.id } });
  check("DB stores payload encrypted, not plaintext", Boolean(stored?.deliveryPayload) && !stored.deliveryPayload.includes(deliverUrl) && stored.deliveryPayload.startsWith("v1."));

  const publicDelivered = await jsonRequest(`/api/orders/${order.id}`);
  check("public order reveals payload after delivery", publicDelivered.json?.order?.status === "delivered" && publicDelivered.json?.order?.deliveryPayload === deliverUrl && publicDelivered.json?.order?.item?.skuId === DOOM_SKU);

  const fulfillAgain = await jsonRequest(`/api/admin/orders/${order.id}/fulfill`, {
    method: "POST",
    headers: adminCookie,
    body: { deliveryPayload: "https://example.com/other" },
  });
  check("second fulfill is rejected (409)", fulfillAgain.status === 409 && fulfillAgain.json?.code === "ORDER_ALREADY_DELIVERED");

  const noteUpdate = await jsonRequest(`/api/admin/orders/${order2.id}`, {
    method: "PATCH",
    headers: adminCookie,
    body: { operatorNote: "Customer asked for a manual review" },
  });
  check("PATCH operatorNote persists", noteUpdate.status === 200 && noteUpdate.json?.order?.operatorNote === "Customer asked for a manual review");

  const refundNoNote = await jsonRequest(`/api/admin/orders/${order2.id}`, {
    method: "PATCH",
    headers: adminCookie,
    body: { status: "refunded" },
  });
  check("PATCH status refunded works", refundNoNote.status === 200 && refundNoNote.json?.order?.status === "refunded");
  const refundAgain = await jsonRequest(`/api/admin/orders/${order2.id}`, {
    method: "PATCH",
    headers: adminCookie,
    body: { status: "refunded" },
  });
  check("double refund is rejected (409)", refundAgain.status === 409 && refundAgain.json?.code === "ORDER_ALREADY_REFUNDED");

  const logout = await jsonRequest("/api/admin/logout", { method: "POST" });
  check("logout clears cookie", logout.status === 200 && logout.headers.getSetCookie().some((value) => value.startsWith("deco_admin_session=;")));

  console.log("\n[9] Expiry sweep + late payment");
  const thirdItem = bundleQuery.json?.items?.find(
    (row) => row.price?.currency === "USD" && row.price?.amountCents > 0 && row.skuId !== secondItem.skuId && row.skuId !== DOOM_SKU,
  ) ?? secondItem;
  const third = await jsonRequest("/api/orders", {
    method: "POST",
    body: { skuId: thirdItem.skuId, buyerEmail: "expired+buyer@example.com" },
  });
  const order3 = third.json?.order;
  if (order3) {
    await prisma.order.update({ where: { id: order3.id }, data: { expiresAt: new Date(Date.now() - 60_000) } });
    const afterExpiry = await jsonRequest(`/api/orders/${order3.id}`);
    check("polling an elapsed quote marks it expired", afterExpiry.json?.order?.status === "expired", JSON.stringify(afterExpiry.json?.order?.status));
    const record = await prisma.order.findUnique({ where: { id: order3.id }, include: { logs: true } });
    check("expiry is logged", Boolean(record?.logs.some((log) => log.action === "expired")));
    const deliverExpired = await jsonRequest(`/api/admin/orders/${order3.id}/fulfill`, {
      method: "POST",
      headers: adminCookie,
      body: {},
    });
    check("delivering an expired order is rejected (409)", deliverExpired.status === 409 && deliverExpired.json?.code === "ORDER_NOT_FULFILLABLE");

    const lateTx = tx();
    const late = await jsonRequest("/api/webhooks/ltc", {
      method: "POST",
      headers: authHeaders,
      body: { txid: lateTx, toAddress: order3.ltcAddress, amountLtc: order3.expectedLtcAmount, confirmations: order3.requiredConfirmations },
    });
    check("late payment still credits an expired quote", late.status === 200 && late.json?.credited === true && late.json?.status === "pending_fulfillment", JSON.stringify(late.json));
  } else {
    check("third order created", false, JSON.stringify(third.json).slice(0, 200));
  }

  console.log("\n[10] Webhook validation");
  const badTxid = await jsonRequest("/api/webhooks/ltc", {
    method: "POST",
    headers: authHeaders,
    body: { txid: "xyz", toAddress: order.ltcAddress, amountLtc: "1", confirmations: 1 },
  });
  check("malformed txid rejected (400)", badTxid.status === 400 && badTxid.json?.code === "VALIDATION_ERROR");
  const badBody = await fetch(`${base}/api/webhooks/ltc`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-webhook-secret": webhookSecret },
    body: "{not json",
  });
  check("invalid JSON rejected (400)", badBody.status === 400);

  console.log(`\nResult: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exitCode = 1;
}

main()
  .catch((error) => {
    console.error("Smoke run crashed:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
