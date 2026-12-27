/**
 * End-to-end test for Gmail SMTP notifications configured through runtime
 * settings (/admin/settings): address + 16-character Google app password
 * validation, encrypted storage, provider selection, and the actual buyer
 * emails built for order creation, payment confirmation and delivery.
 *
 * Uses nodemailer's jsonTransport so no network or Gmail credentials are
 * needed. Creates and restores its own AppSetting rows.
 *
 *   npm run gmail:test
 */

import nextEnv from "@next/env";

nextEnv.loadEnvConfig(process.cwd(), false);
process.env.NOTIFICATION_PROVIDER = "console";
delete process.env.GMAIL_USER;
delete process.env.GMAIL_APP_PASSWORD;
delete process.env.SMTP_HOST;
delete process.env.SMTP_USER;
delete process.env.SMTP_PASSWORD;
delete process.env.SMTP_FROM;
process.env.EMBEDDED_WORKER = "false";

import nodemailer from "nodemailer";

const RUNTIME_SETTINGS_KEY = "shop.runtime_settings_v1";
const ACCOUNT = "shop.test@gmail.com";
const APP_PASSWORD = "abcd efgh ijkl mnop";
const NORMALIZED_PASSWORD = "abcdefghijklmnop";

let passed = 0;
let failed = 0;
let checks = 0;

function check(name: string, condition: boolean, detail = ""): void {
  checks += 1;
  if (condition) {
    passed += 1;
    console.log(`  ok   ${name}`);
  } else {
    failed += 1;
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

interface CapturedMail {
  from: string;
  to: string;
  subject: string;
  text: string;
}

async function main(): Promise<void> {
  const { prisma } = await import("../src/lib/prisma");
  const gmail = await import("../src/lib/gmail");
  const settingsModule = await import("../src/lib/settings");
  const { decryptSecret } = await import("../src/lib/crypto");
  const { GmailNotificationProvider, describeGmailError } = await import(
    "../src/lib/notifications/gmail-provider"
  );
  const { getNotificationProvider } = await import("../src/lib/notifications");
  const {
    HOSTINGER_SMTP_HOST,
    HOSTINGER_SMTP_PRESETS,
    describeSmtpError,
    extractEmailAddress,
    normalizeSmtpFrom,
    normalizeSmtpHost,
    resolveSmtpFrom,
  } = await import("../src/lib/smtp");
  const { SmtpNotificationProvider, createSmtpTransport } = await import(
    "../src/lib/notifications/smtp-provider"
  );

  const savedSettings = await prisma.appSetting.findUnique({
    where: { key: RUNTIME_SETTINGS_KEY },
  });
  await prisma.appSetting.deleteMany({ where: { key: RUNTIME_SETTINGS_KEY } });

  const captured: CapturedMail[] = [];
  const jsonTransport = nodemailer.createTransport({ jsonTransport: true });
  const originalSendMail = jsonTransport.sendMail.bind(jsonTransport);
  jsonTransport.sendMail = (async (mail: unknown) => {
    const info = await originalSendMail(mail as never);
    const parsed = JSON.parse(String(info.message)) as {
      envelope?: { from?: string; to?: string[] | string };
      from?: unknown;
      to?: unknown;
      subject?: string;
      text?: string;
    };
    const flattenAddress = (value: unknown): string => {
      if (typeof value === "string") return value;
      if (Array.isArray(value)) return value.map(flattenAddress).join(", ");
      if (value && typeof value === "object") {
        const record = value as Record<string, unknown>;
        if (typeof record.text === "string") return record.text;
        if (typeof record.address === "string") {
          return record.name ? `${record.name} <${record.address}>` : record.address;
        }
      }
      return "";
    };
    const from =
      flattenAddress(parsed.from) || flattenAddress(parsed.envelope?.from);
    const to = flattenAddress(parsed.to) || flattenAddress(parsed.envelope?.to);
    captured.push({
      from,
      to,
      subject: parsed.subject ?? "",
      text: parsed.text ?? "",
    });
    return info;
  }) as typeof jsonTransport.sendMail;

  try {
    console.log("\n[1] Gmail credential helpers");
    check(
      "spaced app password strips whitespace to 16 chars",
      gmail.normalizeGmailAppPassword(APP_PASSWORD) === NORMALIZED_PASSWORD,
    );
    check(
      "valid 16-character app passwords accepted (spaced, compact, digits)",
      gmail.isValidGmailAppPassword(APP_PASSWORD) &&
        gmail.isValidGmailAppPassword(NORMALIZED_PASSWORD) &&
        gmail.isValidGmailAppPassword("1234 5678 9012 3456"),
    );
    check(
      "wrong-length or symbol app passwords rejected",
      !gmail.isValidGmailAppPassword("abcdefghijklmno") &&
        !gmail.isValidGmailAppPassword("abcdefghijklmnopq") &&
        !gmail.isValidGmailAppPassword("abcd-efgh-ijkl-mnop") &&
        !gmail.isValidGmailAppPassword(""),
    );
    check(
      "Gmail address normalized to lowercase",
      gmail.normalizeGmailAddress("  Shop.Test@GMail.com ") === ACCOUNT,
    );
    check(
      "invalid Gmail addresses rejected",
      gmail.normalizeGmailAddress("not-an-email") === null &&
        gmail.normalizeGmailAddress("a b@gmail.com") === null &&
        gmail.normalizeGmailAddress("") === null,
    );

    console.log("\n[2] Runtime settings defaults + validation");
    const before = await settingsModule.getAdminSettings();
    check(
      "default notification provider is console with no Gmail secret",
      before.settings.notificationProvider === "console" &&
        before.settings.gmailUser === "" &&
        before.gmail.configured === false &&
        before.gmail.source === "none",
      JSON.stringify({ provider: before.settings.notificationProvider, gmail: before.gmail }),
    );

    async function expectSettingsError(
      name: string,
      input: Parameters<typeof settingsModule.updateRuntimeSettings>[0],
      field: string,
    ): Promise<void> {
      try {
        await settingsModule.updateRuntimeSettings(input);
        check(name, false, "unexpectedly accepted");
      } catch (error) {
        const details =
          error instanceof settingsModule.SettingsValidationError ? error.details : {};
        check(name, Boolean(details[field]), JSON.stringify(details));
      }
    }

    await expectSettingsError(
      "Gmail mode without address or password is rejected",
      { notificationProvider: "gmail" },
      "gmailUser",
    );
    await expectSettingsError(
      "Gmail mode without password is rejected",
      { notificationProvider: "gmail", gmailUser: ACCOUNT },
      "gmailAppPassword",
    );
    await expectSettingsError(
      "invalid Gmail address rejected",
      { gmailUser: "not-an-email" },
      "gmailUser",
    );
    await expectSettingsError(
      "non-16-character app password rejected",
      { gmailAppPassword: "short pass" },
      "gmailAppPassword",
    );
    check(
      "rejected updates write nothing",
      (await prisma.appSetting.findUnique({ where: { key: RUNTIME_SETTINGS_KEY } })) === null,
    );

    console.log("\n[3] Save Gmail settings (encrypted, hidden from browser)");
    const saved = await settingsModule.updateRuntimeSettings({
      notificationProvider: "gmail",
      gmailUser: "  Shop.Test@GMail.com ",
      gmailAppPassword: APP_PASSWORD,
    });
    const savedJson = JSON.stringify(saved);
    check(
      "settings DTO shows gmail mode + normalized address",
      saved.settings.notificationProvider === "gmail" &&
        saved.settings.gmailUser === ACCOUNT &&
        saved.gmail.configured === true &&
        saved.gmail.source === "saved" &&
        saved.issues.length === 0,
      JSON.stringify({ settings: saved.settings, gmail: saved.gmail, issues: saved.issues }),
    );
    check(
      "app password never appears in API DTO (plain or compact)",
      !savedJson.includes(NORMALIZED_PASSWORD) &&
        !savedJson.includes(APP_PASSWORD) &&
        !savedJson.includes("gmailAppPassword"),
    );
    const row = await prisma.appSetting.findUnique({ where: { key: RUNTIME_SETTINGS_KEY } });
    check(
      "app password stored AES-256-GCM encrypted in AppSetting",
      Boolean(row?.value) &&
        !row!.value.includes(NORMALIZED_PASSWORD) &&
        row!.value.includes("gmailAppPasswordEnc") &&
        decryptSecret(JSON.parse(row!.value).gmailAppPasswordEnc) === NORMALIZED_PASSWORD,
    );

    const runtime = await settingsModule.getRuntimeSettings();
    check(
      "runtime settings decrypt app password server-side",
      runtime.notificationProvider === "gmail" &&
        runtime.gmailUser === ACCOUNT &&
        runtime.gmailAppPassword === NORMALIZED_PASSWORD,
    );
    const provider = await getNotificationProvider();
    check("notification provider resolves to Gmail", provider.name === "gmail");

    console.log("\n[4] Buyer emails through the Gmail provider (json transport)");
    const context = {
      orderId: "0123456789abcdef0123456789abcdef0123",
      orderNumber: "DC-20261226-ABCDEF",
      buyerEmail: "buyer@example.com",
      productName: "Doctor Doom (Base)",
      itemSku: "1579627916692693103",
      expectedLtcAmount: "0.03541667",
      receivedLtcAmount: "0.03541667",
      ltcAddress: "ltc1qexampledepositaddress",
      ltcUsdRate: "120.00",
      quoteUsdCents: 425,
      expiresAt: "2026-12-26T10:00:00.000Z",
      createdAt: "2026-12-26T09:45:00.000Z",
      trackingUrl: "https://shop.example/order/0123456789abcdef0123456789abcdef0123",
      appUrl: "https://shop.example",
    };
    const gmailProvider = new GmailNotificationProvider(
      ACCOUNT,
      NORMALIZED_PASSWORD,
      { transport: jsonTransport },
    );
    await gmailProvider.sendOrderCreated(context);
    await gmailProvider.sendPaymentConfirmed(context);
    await gmailProvider.sendDelivery(context, "https://discord.com/gifts/TESTGIFTCODE123");
    check("three buyer emails sent", captured.length === 3, JSON.stringify(captured.length));
    check(
      "emails addressed to buyer from the configured Gmail address",
      captured.every(
        (mail) =>
          mail.to.includes("buyer@example.com") &&
          mail.from.includes(ACCOUNT) &&
          mail.from.includes("Decor Vault"),
      ),
      JSON.stringify(captured.map((mail) => ({ from: mail.from, to: mail.to }))),
    );
    const [createdMail, confirmedMail, deliveredMail] = captured;
    check(
      "order email: LTC amount, address, expiry and tracking link",
      createdMail !== undefined &&
        createdMail.subject.includes("complete your LTC payment") &&
        createdMail.text.includes("0.03541667 LTC") &&
        createdMail.text.includes("ltc1qexampledepositaddress") &&
        createdMail.text.includes("2026-12-26T10:00:00.000Z") &&
        createdMail.text.includes(context.trackingUrl),
      createdMail?.text,
    );
    check(
      "payment-confirmed email: received amount + tracking link",
      confirmedMail !== undefined &&
        confirmedMail.subject.includes("Payment confirmed") &&
        confirmedMail.text.includes("0.03541667 LTC") &&
        confirmedMail.text.includes(context.trackingUrl),
      confirmedMail?.text,
    );
    check(
      "delivery email carries the Discord gift link + order number",
      deliveredMail !== undefined &&
        deliveredMail.subject.includes("Your delivery") &&
        deliveredMail.text.includes("https://discord.com/gifts/TESTGIFTCODE123") &&
        deliveredMail.text.includes("DC-20261226-ABCDEF") &&
        deliveredMail.text.includes(context.trackingUrl),
      deliveredMail?.text,
    );

    captured.length = 0;
    await gmailProvider.sendTest(ACCOUNT);
    check(
      "test email goes to the Gmail address with a clear subject",
      captured.length === 1 &&
        captured[0]!.to.includes(ACCOUNT) &&
        captured[0]!.subject.includes("Gmail test") &&
        captured[0]!.text.includes("test email"),
      JSON.stringify(captured[0]),
    );
    check(
      "535 auth errors map to an actionable app-password hint",
      describeGmailError(new Error("Invalid login: 535 Username and Password not accepted")).includes(
        "App Password",
      ),
    );

    console.log("\n[5] Clear app password");
    await expectSettingsError(
      "cannot clear app password while Gmail mode stays on",
      { clearGmailAppPassword: true },
      "gmailAppPassword",
    );
    const cleared = await settingsModule.updateRuntimeSettings({
      notificationProvider: "console",
      clearGmailAppPassword: true,
    });
    check(
      "password cleared once mode returns to console",
      cleared.settings.notificationProvider === "console" &&
        cleared.gmail.configured === false &&
        cleared.gmail.source === "none" &&
        (await getNotificationProvider()).name === "console",
    );

    console.log("\n[6] Hostinger SMTP helpers + settings");
    check(
      "Hostinger presets cover 465 SSL/TLS and 587 STARTTLS",
      HOSTINGER_SMTP_PRESETS.length === 2 &&
        HOSTINGER_SMTP_PRESETS[0]?.host === HOSTINGER_SMTP_HOST &&
        HOSTINGER_SMTP_PRESETS[0]?.port === 465 &&
        HOSTINGER_SMTP_PRESETS[0]?.secure === true &&
        HOSTINGER_SMTP_PRESETS[1]?.host === HOSTINGER_SMTP_HOST &&
        HOSTINGER_SMTP_PRESETS[1]?.port === 587 &&
        HOSTINGER_SMTP_PRESETS[1]?.secure === false,
    );
    check(
      "host normalization lowercases and rejects schemes/spaces",
      normalizeSmtpHost("  SMTP.Hostinger.COM ") === "smtp.hostinger.com" &&
        normalizeSmtpHost("smtp://smtp.hostinger.com") === null &&
        normalizeSmtpHost("bad host") === null,
    );
    check(
      "From header parser resolves default sender from mailbox",
      extractEmailAddress('"Decor Vault" <no-reply@deco.example>') ===
        "no-reply@deco.example" &&
        normalizeSmtpFrom("") === "" &&
        normalizeSmtpFrom("not-an-email") === null &&
        resolveSmtpFrom("", "no-reply@deco.example") ===
          '"Decor Vault" <no-reply@deco.example>' &&
        resolveSmtpFrom('"Shop" <shop@deco.example>', "no-reply@deco.example") ===
          '"Shop" <shop@deco.example>',
    );
    const tls465 = createSmtpTransport({
      host: "smtp.hostinger.com",
      port: 465,
      secure: true,
      user: "no-reply@deco.example",
      password: "1234567890123456",
    }).options as unknown as { host: string; port: number; secure: boolean; requireTLS: boolean };
    const tls587 = createSmtpTransport({
      host: "smtp.hostinger.com",
      port: 587,
      secure: false,
      user: "no-reply@deco.example",
      password: "1234567890123456",
    }).options as unknown as { secure: boolean; requireTLS: boolean };
    check(
      "Hostinger transport: 465 implicit TLS, 587 STARTTLS required",
      tls465.host === "smtp.hostinger.com" &&
        tls465.port === 465 &&
        tls465.secure === true &&
        tls465.requireTLS === false &&
        tls587.secure === false &&
        tls587.requireTLS === true,
      JSON.stringify({ tls465, tls587 }),
    );
    check(
      "Hostinger auth/TLS errors map to actionable hints",
      describeSmtpError(new Error("535 Invalid login"), "smtp.hostinger.com").includes(
        "Hostinger",
      ) &&
        describeSmtpError(
          new Error("wrong version number"),
          "smtp.hostinger.com",
        ).includes("465"),
    );

    await expectSettingsError(
      "SMTP mode requires host, user and password",
      { notificationProvider: "smtp" },
      "smtpHost",
    );
    await expectSettingsError(
      "invalid SMTP port rejected",
      { smtpPort: 70000 },
      "smtpPort",
    );
    await expectSettingsError(
      "invalid SMTP From header rejected",
      { smtpFrom: "bad <" },
      "smtpFrom",
    );

    const smtpPassword = "1234 5678 9012 3456";
    const smtpSaved = await settingsModule.updateRuntimeSettings({
      notificationProvider: "smtp",
      smtpHost: "SMTP.Hostinger.COM",
      smtpPort: 465,
      smtpSecure: true,
      smtpUser: "no-reply@deco.example",
      smtpPassword,
      smtpFrom: '"Decor Vault" <no-reply@deco.example>',
    });
    const smtpJson = JSON.stringify(smtpSaved);
    check(
      "Hostinger SMTP settings saved with normalized host + hidden password",
      smtpSaved.settings.notificationProvider === "smtp" &&
        smtpSaved.settings.smtpHost === "smtp.hostinger.com" &&
        smtpSaved.settings.smtpPort === 465 &&
        smtpSaved.settings.smtpSecure === true &&
        smtpSaved.settings.smtpUser === "no-reply@deco.example" &&
        smtpSaved.smtp.configured === true &&
        smtpSaved.smtp.source === "saved" &&
        smtpSaved.issues.length === 0 &&
        !smtpJson.includes("1234567890123456") &&
        !smtpJson.includes("1234 5678 9012 3456") &&
        !smtpJson.includes("smtpPassword"),
      JSON.stringify({ settings: smtpSaved.settings, smtp: smtpSaved.smtp, issues: smtpSaved.issues }),
    );
    const smtpRow = await prisma.appSetting.findUnique({ where: { key: RUNTIME_SETTINGS_KEY } });
    const storedSmtpPassword = decryptSecret(JSON.parse(smtpRow!.value).smtpPasswordEnc);
    check(
      "SMTP password stored encrypted and decrypted server-side",
      !smtpRow!.value.includes("1234567890123456") &&
        storedSmtpPassword === "1234 5678 9012 3456",
    );
    const smtpRuntime = await settingsModule.getRuntimeSettings();
    const smtpProvider = await getNotificationProvider();
    check(
      "notification provider resolves to SMTP with saved Hostinger config",
      smtpRuntime.notificationProvider === "smtp" &&
        smtpRuntime.smtpHost === "smtp.hostinger.com" &&
        smtpRuntime.smtpPassword === "1234 5678 9012 3456" &&
        smtpProvider.name === "smtp",
    );

    captured.length = 0;
    const smtpWithTransport = new SmtpNotificationProvider(
      {
        host: "smtp.hostinger.com",
        port: 465,
        secure: true,
        user: "no-reply@deco.example",
        password: "1234567890123456",
        from: "",
      },
      { transport: jsonTransport },
    );
    await smtpWithTransport.sendOrderCreated(context);
    await smtpWithTransport.sendPaymentConfirmed(context);
    await smtpWithTransport.sendDelivery(context, "https://discord.com/gifts/SMTPGIFTCODE1");
    await smtpWithTransport.sendTest("no-reply@deco.example");
    check(
      "SMTP provider sends 4 buyer/test emails from the mailbox default sender",
      captured.length === 4 &&
        captured.every(
          (mail) =>
            mail.from.includes('"Decor Vault" <no-reply@deco.example>') ||
            (mail.from.includes("Decor Vault") &&
              mail.from.includes("no-reply@deco.example")),
        ) &&
        captured[2]!.text.includes("https://discord.com/gifts/SMTPGIFTCODE1") &&
        captured[3]!.subject.includes("SMTP test") &&
        captured[3]!.to.includes("no-reply@deco.example"),
      JSON.stringify(captured.map((mail) => ({ from: mail.from, to: mail.to, subject: mail.subject }))),
    );

    await expectSettingsError(
      "cannot clear SMTP password while SMTP mode stays on",
      { clearSmtpPassword: true },
      "smtpPassword",
    );
    const smtpCleared = await settingsModule.updateRuntimeSettings({
      notificationProvider: "console",
      clearSmtpPassword: true,
    });
    check(
      "SMTP password cleared once mode returns to console",
      smtpCleared.smtp.configured === false &&
        smtpCleared.smtp.source === "none" &&
        (await getNotificationProvider()).name === "console",
    );

    console.log(`\nResult: ${passed}/${checks} passed, ${failed} failed`);
    if (failed > 0) process.exitCode = 1;
  } finally {
    await prisma.appSetting.deleteMany({ where: { key: RUNTIME_SETTINGS_KEY } });
    if (savedSettings) {
      await prisma.appSetting.create({
        data: { key: savedSettings.key, value: savedSettings.value },
      });
    }
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error("Gmail flow test crashed:", error);
  process.exitCode = 1;
});
