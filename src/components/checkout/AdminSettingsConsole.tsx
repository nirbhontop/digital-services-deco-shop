"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import clsx from "clsx";
import type {
  AdminSettingsDTO,
  AdminSettingsValues,
  GmailTestDTO,
  SmtpTestDTO,
  SyncResult,
  WalletTestDTO,
} from "@/lib/types";
import { HOSTINGER_SMTP_PRESETS } from "@/lib/smtp";
import { CheckIcon } from "../icons";
import { RefreshIcon } from "./CheckoutUi";

const INPUT_CLASS =
  "h-10 w-full rounded-lg border border-white/[0.08] bg-[#14101d] px-3 text-[13px] text-white outline-none transition placeholder:text-subtle focus:border-blurple/70 focus:ring-2 focus:ring-blurple/20";
const INPUT_ERROR_CLASS = "border-discord-red/60";
const PRIMARY_BUTTON =
  "inline-flex items-center justify-center gap-2 rounded-lg bg-blurple font-semibold text-white transition hover:bg-blurple-hover active:translate-y-px disabled:cursor-not-allowed disabled:opacity-55";
const SECONDARY_BUTTON =
  "inline-flex items-center justify-center gap-2 rounded-lg border border-white/[0.08] bg-white/[0.03] font-semibold text-ink transition hover:border-white/[0.16] hover:bg-white/[0.06] disabled:cursor-not-allowed disabled:opacity-55";
const LABEL_CLASS = "block text-[12px] font-semibold text-[#dbdee1]";

interface ParsedError {
  message: string;
  details?: Record<string, string>;
}

async function readError(response: Response, fallback: string): Promise<ParsedError> {
  try {
    const body = (await response.json()) as {
      error?: string;
      details?: Record<string, string>;
    };
    return { message: body.error ?? fallback, details: body.details };
  } catch {
    return { message: fallback };
  }
}

function formatRate(rate: string): string {
  const numeric = Number(rate);
  return Number.isFinite(numeric) ? `$${numeric.toFixed(2)}` : rate;
}

/** Deterministic UTC label (no locale/timezone differences between server and client). */
function formatUtcTimestamp(iso: string | null): string {
  if (!iso) return "Never";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "Never";
  return `${date.toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

function feedHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

export function AdminSettingsConsole({
  username,
  initial = null,
}: {
  username: string;
  initial?: AdminSettingsDTO | null;
}) {
  const router = useRouter();
  const [dto, setDto] = useState<AdminSettingsDTO | null>(initial);
  const [form, setForm] = useState<AdminSettingsValues | null>(
    initial?.settings ?? null,
  );
  const [loadError, setLoadError] = useState<string | null>(null);

  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedMessage, setSavedMessage] = useState<string | null>(null);

  const [walletTesting, setWalletTesting] = useState(false);
  const [walletTest, setWalletTest] = useState<WalletTestDTO | null>(null);
  const [walletTestError, setWalletTestError] = useState<string | null>(null);

  const [gmailPasswordInput, setGmailPasswordInput] = useState("");
  const [clearingGmail, setClearingGmail] = useState(false);
  const [gmailTesting, setGmailTesting] = useState(false);
  const [gmailTest, setGmailTest] = useState<GmailTestDTO | null>(null);
  const [gmailTestError, setGmailTestError] = useState<string | null>(null);

  const [smtpPasswordInput, setSmtpPasswordInput] = useState("");
  const [clearingSmtp, setClearingSmtp] = useState(false);
  const [smtpTesting, setSmtpTesting] = useState(false);
  const [smtpTest, setSmtpTest] = useState<SmtpTestDTO | null>(null);
  const [smtpTestError, setSmtpTestError] = useState<string | null>(null);

  const [catalogSyncing, setCatalogSyncing] = useState(false);
  const [catalogSyncMessage, setCatalogSyncMessage] = useState<string | null>(null);
  const [catalogSyncError, setCatalogSyncError] = useState<string | null>(null);

  const handleUnauthorized = useCallback(() => {
    router.replace("/admin/login");
    router.refresh();
  }, [router]);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const response = await fetch("/api/admin/settings", { cache: "no-store" });
      if (response.status === 401) {
        handleUnauthorized();
        return;
      }
      if (!response.ok) {
        setLoadError((await readError(response, "Could not load settings.")).message);
        return;
      }
      const data = (await response.json()) as AdminSettingsDTO;
      setDto(data);
      setForm((previous) => {
        if (!previous) return data.settings;
        // Keep anything the operator already typed while refreshing status.
        return previous;
      });
    } catch {
      setLoadError("Network error while loading settings.");
    }
  }, [handleUnauthorized]);

  useEffect(() => {
    void load();
  }, [load]);

  const clearFieldError = useCallback((...keys: string[]) => {
    setFieldErrors((previous) => {
      if (!keys.some((key) => key in previous)) return previous;
      const next = { ...previous };
      for (const key of keys) delete next[key];
      return next;
    });
  }, []);

  const updateField = useCallback(
    <K extends keyof AdminSettingsValues>(key: K, value: AdminSettingsValues[K]) => {
      setForm((previous) => (previous ? { ...previous, [key]: value } : previous));
      clearFieldError(key);
      setSavedMessage(null);
    },
    [clearFieldError],
  );

  if (!dto || !form) {
    return (
      <div className="mx-auto w-full max-w-[1120px] px-4 pb-24 pt-6 sm:px-6">
        {loadError ? (
          <div
            role="alert"
            className="rounded-2xl border border-discord-red/40 bg-discord-red/10 px-5 py-4"
          >
            <p className="text-[13px] font-semibold text-[#fda4a6]">{loadError}</p>
            <button
              type="button"
              onClick={() => void load()}
              className={clsx(SECONDARY_BUTTON, "mt-3 h-9 px-3 text-[12px]")}
            >
              Try again
            </button>
          </div>
        ) : (
          <p className="text-[13px] text-muted">Loading settings…</p>
        )}
      </div>
    );
  }

  const f = form;
  const meta = dto;
  const isLive = f.paymentMode === "live";
  const isAutoRate = f.ltcRateMode === "auto";
  const autoWorker = f.fulfillmentAdapter === "memu_worker";
  const gmailMode = f.notificationProvider === "gmail";
  const smtpMode = f.notificationProvider === "smtp";
  const gmailStatusLabel =
    meta.gmail.source === "saved"
      ? "App password saved"
      : meta.gmail.source === "environment"
        ? "Using .env app password"
        : "No app password yet";
  const smtpStatusLabel =
    meta.smtp.source === "saved"
      ? "Hostinger password saved"
      : meta.smtp.source === "environment"
        ? "Using .env SMTP password"
        : "No SMTP password yet";

  async function handleSave(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setSaveError(null);
    setSavedMessage(null);
    setFieldErrors({});

    const payload: Record<string, unknown> = {
      paymentMode: f.paymentMode,
      ltcWalletAddress: f.ltcWalletAddress,
      ltcRateMode: f.ltcRateMode,
      ltcManualRate: f.ltcManualRate,
      ltcRateMarginPercent: f.ltcRateMarginPercent,
      ltcRateUrl: f.ltcRateUrl,
      ltcEsploraUrl: f.ltcEsploraUrl,
      fulfillmentAdapter: f.fulfillmentAdapter,
      notificationProvider: f.notificationProvider,
      gmailUser: f.gmailUser,
      smtpHost: f.smtpHost,
      smtpPort: f.smtpPort,
      smtpSecure: f.smtpSecure,
      smtpUser: f.smtpUser,
      smtpFrom: f.smtpFrom,
    };
    const newGmailPassword = gmailPasswordInput.trim();
    if (newGmailPassword !== "") payload.gmailAppPassword = newGmailPassword;
    const newSmtpPassword = smtpPasswordInput.trim();
    if (newSmtpPassword !== "") payload.smtpPassword = newSmtpPassword;

    try {
      const response = await fetch("/api/admin/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (response.status === 401) {
        handleUnauthorized();
        return;
      }
      if (!response.ok) {
        const error = await readError(response, "Could not save settings.");
        setSaveError(error.message);
        if (error.details) setFieldErrors(error.details);
        return;
      }
      const data = (await response.json()) as AdminSettingsDTO;
      setDto(data);
      setForm(data.settings);
      setGmailPasswordInput("");
      setSmtpPasswordInput("");
      if (newGmailPassword !== "") setGmailTest(null);
      if (newSmtpPassword !== "") setSmtpTest(null);
      setSavedMessage(
        "Settings saved. New orders, checkout, and the background watcher use them immediately.",
      );
    } catch {
      setSaveError("Network error while saving settings.");
    } finally {
      setSaving(false);
    }
  }

  async function handleTestWallet() {
    if (walletTesting) return;
    setWalletTesting(true);
    setWalletTest(null);
    setWalletTestError(null);
    try {
      const response = await fetch("/api/admin/settings/wallet/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          paymentMode: f.paymentMode,
          ltcWalletAddress: f.ltcWalletAddress,
          ltcRateMode: f.ltcRateMode,
          ltcManualRate: f.ltcManualRate,
          ltcRateMarginPercent: f.ltcRateMarginPercent,
          ltcRateUrl: f.ltcRateUrl,
          ltcEsploraUrl: f.ltcEsploraUrl,
        }),
      });
      if (response.status === 401) {
        handleUnauthorized();
        return;
      }
      if (!response.ok) {
        setWalletTestError(
          (await readError(response, "Could not test the wallet.")).message,
        );
        return;
      }
      setWalletTest((await response.json()) as WalletTestDTO);
    } catch {
      setWalletTestError("Network error while testing the wallet.");
    } finally {
      setWalletTesting(false);
    }
  }

  async function handleClearGmailPassword() {
    if (clearingGmail) return;
    setClearingGmail(true);
    setSaveError(null);
    setSavedMessage(null);
    try {
      const response = await fetch("/api/admin/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clearGmailAppPassword: true }),
      });
      if (response.status === 401) {
        handleUnauthorized();
        return;
      }
      if (!response.ok) {
        setSaveError(
          (
            await readError(response, "Could not remove the saved app password.")
          ).message,
        );
        return;
      }
      const data = (await response.json()) as AdminSettingsDTO;
      setDto(data);
      setForm(data.settings);
      setGmailPasswordInput("");
      setGmailTest(null);
      setGmailTestError(null);
      clearFieldError("gmailAppPassword");
      setSavedMessage("Saved Gmail app password removed.");
    } catch {
      setSaveError("Network error while removing the app password.");
    } finally {
      setClearingGmail(false);
    }
  }

  async function handleTestGmail() {
    if (gmailTesting) return;
    setGmailTesting(true);
    setGmailTest(null);
    setGmailTestError(null);
    const payload: Record<string, unknown> = { gmailUser: f.gmailUser };
    const password = gmailPasswordInput.trim();
    if (password !== "") payload.gmailAppPassword = password;
    try {
      const response = await fetch("/api/admin/settings/gmail/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (response.status === 401) {
        handleUnauthorized();
        return;
      }
      if (!response.ok) {
        const error = await readError(response, "Could not send the test email.");
        setGmailTestError(error.message);
        if (error.details) setFieldErrors((previous) => ({ ...previous, ...error.details }));
        return;
      }
      setGmailTest((await response.json()) as GmailTestDTO);
    } catch {
      setGmailTestError("Network error while sending the test email.");
    } finally {
      setGmailTesting(false);
    }
  }

  async function handleClearSmtpPassword() {
    if (clearingSmtp) return;
    setClearingSmtp(true);
    setSaveError(null);
    setSavedMessage(null);
    try {
      const response = await fetch("/api/admin/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clearSmtpPassword: true }),
      });
      if (response.status === 401) {
        handleUnauthorized();
        return;
      }
      if (!response.ok) {
        setSaveError(
          (await readError(response, "Could not remove the saved SMTP password."))
            .message,
        );
        return;
      }
      const data = (await response.json()) as AdminSettingsDTO;
      setDto(data);
      setForm(data.settings);
      setSmtpPasswordInput("");
      setSmtpTest(null);
      setSmtpTestError(null);
      clearFieldError("smtpPassword");
      setSavedMessage("Saved Hostinger SMTP password removed.");
    } catch {
      setSaveError("Network error while removing the SMTP password.");
    } finally {
      setClearingSmtp(false);
    }
  }

  async function handleTestSmtp() {
    if (smtpTesting) return;
    setSmtpTesting(true);
    setSmtpTest(null);
    setSmtpTestError(null);
    const payload: Record<string, unknown> = {
      smtpHost: f.smtpHost,
      smtpPort: f.smtpPort,
      smtpSecure: f.smtpSecure,
      smtpUser: f.smtpUser,
      smtpFrom: f.smtpFrom,
    };
    const password = smtpPasswordInput.trim();
    if (password !== "") payload.smtpPassword = password;
    try {
      const response = await fetch("/api/admin/settings/smtp/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (response.status === 401) {
        handleUnauthorized();
        return;
      }
      if (!response.ok) {
        const error = await readError(response, "Could not send the test email.");
        setSmtpTestError(error.message);
        if (error.details) setFieldErrors((previous) => ({ ...previous, ...error.details }));
        return;
      }
      setSmtpTest((await response.json()) as SmtpTestDTO);
    } catch {
      setSmtpTestError("Network error while sending the test email.");
    } finally {
      setSmtpTesting(false);
    }
  }

  async function handleCatalogSync() {
    if (catalogSyncing) return;
    setCatalogSyncing(true);
    setCatalogSyncMessage(null);
    setCatalogSyncError(null);
    try {
      const response = await fetch("/api/admin/sync", { method: "POST" });
      if (response.status === 401) {
        handleUnauthorized();
        return;
      }
      if (!response.ok) {
        const error = await readError(response, "Could not check the collectibles feed.");
        setCatalogSyncError(error.message);
        await load();
        return;
      }
      const result = (await response.json()) as SyncResult;
      setCatalogSyncMessage(
        result.added > 0
          ? `Added ${result.added} new collectible${result.added === 1 ? "" : "s"} — ${result.matched} already stocked.`
          : `Up to date — no new collectibles among ${result.total} upstream entries.`,
      );
      await load();
    } catch {
      setCatalogSyncError("Network error while checking the collectibles feed.");
    } finally {
      setCatalogSyncing(false);
    }
  }

  return (
    <div className="mx-auto w-full max-w-[1120px] px-4 pb-24 pt-6 sm:px-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">
            Operator console · {username}
          </p>
          <h1 className="mt-1.5 text-[26px] font-bold leading-tight tracking-[-0.02em] text-white sm:text-[30px]">
            Shop settings
          </h1>
          <p className="mt-2 max-w-[700px] text-[13px] leading-relaxed text-muted">
            Connect payments, the MEmu + Google Play gift worker queue, and the
            Hostinger SMTP mailbox that emails buyer receipts and gift links.
            Saved values live server-side and override{" "}
            <code className="font-mono text-[11.5px]">.env</code> defaults.
          </p>
        </div>
        <button
          type="submit"
          form="settings-form"
          disabled={saving}
          className={clsx(PRIMARY_BUTTON, "h-10 px-4 text-[13px]")}
        >
          {saving ? "Saving…" : "Save settings"}
        </button>
      </div>

      <div className="mt-5">
        {meta.issues.length === 0 ? (
          <div className="flex items-start gap-3 rounded-2xl border border-discord-green/30 bg-discord-green/[0.06] px-4 py-3.5">
            <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-discord-green text-[#0c1a10]">
              <CheckIcon className="h-3 w-3" />
            </span>
            <div>
              <p className="text-[13px] font-semibold text-white">
                Everything required for the selected modes is configured
              </p>
              <p className="mt-0.5 text-[12px] leading-relaxed text-muted">
                {isLive
                  ? "Live LTC checkout and the wallet watcher are ready."
                  : "Sandbox mode is active — buyers get mock testnet addresses, no real LTC is accepted."}{" "}
                {autoWorker
                  ? "Paid orders queue for the MEmu worker, which buys the gift with Google Play and delivers the link."
                  : "Paid orders wait in the Orders queue for manual delivery."}
              </p>
            </div>
          </div>
        ) : (
          <div className="rounded-2xl border border-discord-yellow/30 bg-discord-yellow/[0.06] px-4 py-3.5">
            <p className="text-[11.5px] font-semibold uppercase tracking-[0.09em] text-[#f0d391]">
              Setup needs attention
            </p>
            <ul className="mt-1.5 list-disc space-y-1 pl-5 text-[12.5px] leading-relaxed text-[#f0d391]">
              {meta.issues.map((issue) => (
                <li key={issue}>{issue}</li>
              ))}
            </ul>
          </div>
        )}
      </div>

      <form
        id="settings-form"
        onSubmit={handleSave}
        className="mt-5 grid grid-cols-1 items-start gap-5 lg:grid-cols-2"
      >
        {/* ── Litecoin wallet ─────────────────────────────────────────── */}
        <section className="rounded-2xl border border-white/[0.07] bg-surface p-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-[16px] font-bold text-white">Litecoin payments</h2>
              <p className="mt-1 text-[12.5px] leading-relaxed text-muted">
                Where buyers send LTC and how quotes are priced.
              </p>
            </div>
            <span
              className={clsx(
                "shrink-0 rounded-full border px-2.5 py-1 text-[10.5px] font-semibold uppercase tracking-[0.05em]",
                isLive
                  ? "border-discord-green/40 bg-discord-green/10 text-[#57F287]"
                  : "border-white/[0.1] bg-white/[0.04] text-muted",
              )}
            >
              {isLive ? "Live · real LTC" : "Sandbox · mock"}
            </span>
          </div>

          <div className="mt-4" role="group" aria-label="Payment mode">
            <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted">
              Payment rail
            </p>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <button
                type="button"
                aria-pressed={!isLive}
                onClick={() => updateField("paymentMode", "sandbox")}
                className={clsx(
                  "rounded-xl border px-3 py-2.5 text-left transition",
                  !isLive
                    ? "border-blurple/60 bg-blurple/[0.12]"
                    : "border-white/[0.08] bg-white/[0.02] hover:border-white/[0.16]",
                )}
              >
                <span className="block text-[12.5px] font-semibold text-white">
                  Sandbox
                </span>
                <span className="mt-0.5 block text-[11px] leading-snug text-muted">
                  Mock testnet addresses. No real LTC.
                </span>
              </button>
              <button
                type="button"
                aria-pressed={isLive}
                onClick={() => updateField("paymentMode", "live")}
                className={clsx(
                  "rounded-xl border px-3 py-2.5 text-left transition",
                  isLive
                    ? "border-blurple/60 bg-blurple/[0.12]"
                    : "border-white/[0.08] bg-white/[0.02] hover:border-white/[0.16]",
                )}
              >
                <span className="block text-[12.5px] font-semibold text-white">
                  Live LTC
                </span>
                <span className="mt-0.5 block text-[11px] leading-snug text-muted">
                  Your real wallet + built-in chain watcher.
                </span>
              </button>
            </div>
          </div>

          <div className="mt-4">
            <label htmlFor="ltc-wallet-address" className={LABEL_CLASS}>
              Litecoin wallet address{" "}
              {isLive ? <span className="text-discord-red">*</span> : null}
            </label>
            <input
              id="ltc-wallet-address"
              name="ltcWalletAddress"
              type="text"
              autoComplete="off"
              spellCheck={false}
              value={f.ltcWalletAddress}
              onChange={(event) =>
                updateField("ltcWalletAddress", event.target.value)
              }
              placeholder="ltc1q… or L…"
              aria-invalid={fieldErrors.ltcWalletAddress ? true : undefined}
              aria-describedby="ltc-wallet-hint"
              className={clsx(
                INPUT_CLASS,
                "mt-1.5 font-mono text-[12px]",
                fieldErrors.ltcWalletAddress && INPUT_ERROR_CLASS,
              )}
            />
            {fieldErrors.ltcWalletAddress ? (
              <p
                id="ltc-wallet-hint"
                role="alert"
                className="mt-1.5 text-[11.5px] text-[#fda4a6]"
              >
                {fieldErrors.ltcWalletAddress}
              </p>
            ) : (
              <p id="ltc-wallet-hint" className="mt-1.5 text-[11.5px] leading-relaxed text-subtle">
                Mainnet only (<code className="font-mono">ltc1…</code>,{" "}
                <code className="font-mono">L…</code>,{" "}
                <code className="font-mono">M…</code> or{" "}
                <code className="font-mono">3…</code>). Each live order pays
                this wallet a unique exact LTC amount the watcher matches
                automatically.
              </p>
            )}
          </div>

          <div className="mt-4">
            <label htmlFor="ltc-rate-mode" className={LABEL_CLASS}>
              Rate source
            </label>
            <select
              id="ltc-rate-mode"
              name="ltcRateMode"
              value={f.ltcRateMode}
              onChange={(event) =>
                updateField(
                  "ltcRateMode",
                  event.target.value as AdminSettingsValues["ltcRateMode"],
                )
              }
              className={clsx(INPUT_CLASS, "mt-1.5")}
            >
              <option value="auto">Live market rate (auto)</option>
              <option value="fixed">Fixed manual rate</option>
            </select>
          </div>

          <div className="mt-3 grid grid-cols-2 gap-3">
            {isAutoRate ? (
              <div>
                <label htmlFor="ltc-rate-margin" className={LABEL_CLASS}>
                  Margin %
                </label>
                <input
                  id="ltc-rate-margin"
                  name="ltcRateMarginPercent"
                  type="text"
                  inputMode="decimal"
                  value={f.ltcRateMarginPercent}
                  onChange={(event) =>
                    updateField("ltcRateMarginPercent", event.target.value)
                  }
                  placeholder="0"
                  className={clsx(
                    INPUT_CLASS,
                    "mt-1.5",
                    fieldErrors.ltcRateMarginPercent && INPUT_ERROR_CLASS,
                  )}
                />
              </div>
            ) : null}
            <div className={isAutoRate ? "" : "col-span-2"}>
              <label htmlFor="ltc-manual-rate" className={LABEL_CLASS}>
                {isAutoRate
                  ? "Fallback price (USD/LTC)"
                  : "LTC price (USD per LTC)"}
              </label>
              <input
                id="ltc-manual-rate"
                name="ltcManualRate"
                type="text"
                inputMode="decimal"
                value={f.ltcManualRate}
                onChange={(event) =>
                  updateField("ltcManualRate", event.target.value)
                }
                placeholder={isAutoRate ? "optional, e.g. 120.00" : "e.g. 120.00"}
                className={clsx(
                  INPUT_CLASS,
                  "mt-1.5",
                  fieldErrors.ltcManualRate && INPUT_ERROR_CLASS,
                )}
              />
            </div>
          </div>
          {fieldErrors.ltcRateMarginPercent ? (
            <p role="alert" className="mt-1.5 text-[11.5px] text-[#fda4a6]">
              {fieldErrors.ltcRateMarginPercent}
            </p>
          ) : null}
          {fieldErrors.ltcManualRate ? (
            <p role="alert" className="mt-1.5 text-[11.5px] text-[#fda4a6]">
              {fieldErrors.ltcManualRate}
            </p>
          ) : (
            <p className="mt-1.5 text-[11.5px] leading-relaxed text-subtle">
              {isAutoRate
                ? "Quotes fetch the live LTC/USD price from exchange APIs, add the margin, and use the fallback price only if every rate source is unreachable."
                : "Every quote uses this fixed USD per LTC price. Update it yourself as the market moves."}
            </p>
          )}

          <div className="mt-4 flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => void handleTestWallet()}
              disabled={walletTesting}
              className={clsx(SECONDARY_BUTTON, "h-9 px-3 text-[12px]")}
            >
              {walletTesting ? (
                <RefreshIcon className="h-3.5 w-3.5 animate-spin" />
              ) : null}
              {walletTesting ? "Testing wallet & rate…" : "Test wallet & rate"}
            </button>
            {walletTest ? (
              <span
                className={clsx(
                  "rounded-full border px-2.5 py-1 text-[11px] font-semibold",
                  walletTest.ok
                    ? "border-discord-green/40 bg-discord-green/10 text-[#57F287]"
                    : "border-discord-yellow/35 bg-discord-yellow/10 text-[#f0d391]",
                )}
              >
                {walletTest.ok ? "Connection OK" : "See results"}
              </span>
            ) : null}
          </div>
          {walletTestError ? (
            <p role="alert" className="mt-2 text-[12px] text-[#fda4a6]">
              {walletTestError}
            </p>
          ) : null}
          {walletTest ? (
            <div
              data-testid="wallet-test-result"
              className="mt-3 rounded-xl border border-white/[0.07] bg-[#14101d] px-3.5 py-3 text-[12px] leading-relaxed"
            >
              <p
                className={
                  walletTest.wallet.valid ? "text-[#57F287]" : "text-[#fda4a6]"
                }
              >
                Wallet:{" "}
                {walletTest.wallet.valid
                  ? `valid · ${walletTest.wallet.kind}`
                  : walletTest.wallet.error}
              </p>
              {walletTest.wallet.valid ? (
                <>
                  {walletTest.rate ? (
                    <p className="mt-1 text-[#dbdee1]">
                      Rate: {formatRate(walletTest.rate.rateUsdPerLtc)} USD/LTC{" "}
                      <span className="text-subtle">
                        (source: {walletTest.rate.source})
                      </span>
                    </p>
                  ) : (
                    <p className="mt-1 text-[#fda4a6]">
                      Rate: {walletTest.rateError ?? "unavailable"}
                    </p>
                  )}
                  {walletTest.esplora.ok ? (
                    <p className="mt-1 text-[#57F287]">
                      Chain watcher: connected · tip height{" "}
                      {walletTest.esplora.tipHeight}
                    </p>
                  ) : (
                    <p className="mt-1 text-[#fda4a6]">
                      Chain watcher:{" "}
                      {walletTest.esplora.error ?? "unreachable"}
                    </p>
                  )}
                </>
              ) : null}
            </div>
          ) : null}

          <details className="mt-4 rounded-xl border border-white/[0.07] bg-white/[0.02] px-3.5 py-3">
            <summary className="cursor-pointer text-[12px] font-semibold text-muted">
              Advanced endpoints
            </summary>
            <div className="mt-3 flex flex-col gap-3">
              <div>
                <label htmlFor="ltc-esplora-url" className={LABEL_CLASS}>
                  Esplora API URL
                </label>
                <input
                  id="ltc-esplora-url"
                  name="ltcEsploraUrl"
                  type="text"
                  autoComplete="off"
                  spellCheck={false}
                  value={f.ltcEsploraUrl}
                  onChange={(event) =>
                    updateField("ltcEsploraUrl", event.target.value)
                  }
                  placeholder="https://litecoinspace.org/api"
                  className={clsx(
                    INPUT_CLASS,
                    "mt-1.5 font-mono text-[11.5px]",
                    fieldErrors.ltcEsploraUrl && INPUT_ERROR_CLASS,
                  )}
                />
                {fieldErrors.ltcEsploraUrl ? (
                  <p role="alert" className="mt-1.5 text-[11.5px] text-[#fda4a6]">
                    {fieldErrors.ltcEsploraUrl}
                  </p>
                ) : (
                  <p className="mt-1.5 text-[11px] leading-relaxed text-subtle">
                    Esplora-compatible Litecoin mainnet API used by the wallet
                    watcher. Leave empty for the default.
                  </p>
                )}
              </div>
              <div>
                <label htmlFor="ltc-rate-url" className={LABEL_CLASS}>
                  Custom rate API URL (optional)
                </label>
                <input
                  id="ltc-rate-url"
                  name="ltcRateUrl"
                  type="text"
                  autoComplete="off"
                  spellCheck={false}
                  value={f.ltcRateUrl}
                  onChange={(event) => updateField("ltcRateUrl", event.target.value)}
                  placeholder="https://… returning JSON with price / rate / amount"
                  className={clsx(
                    INPUT_CLASS,
                    "mt-1.5 font-mono text-[11.5px]",
                    fieldErrors.ltcRateUrl && INPUT_ERROR_CLASS,
                  )}
                />
                {fieldErrors.ltcRateUrl ? (
                  <p role="alert" className="mt-1.5 text-[11.5px] text-[#fda4a6]">
                    {fieldErrors.ltcRateUrl}
                  </p>
                ) : (
                  <p className="mt-1.5 text-[11px] leading-relaxed text-subtle">
                    Tried before the built-in exchanges (Coinbase, Kraken,
                    Binance, CoinGecko, Bitstamp).
                  </p>
                )}
              </div>
            </div>
          </details>
        </section>

        {/* ── MEmu + Google Play gift automation ───────────────── */}
        <section className="rounded-2xl border border-white/[0.07] bg-surface p-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-[16px] font-bold text-white">
                Discord gift automation (MEmu + Google Play)
              </h2>
              <p className="mt-1 text-[12.5px] leading-relaxed text-muted">
                Paid orders wait for the MEmu Android worker. It opens Discord,
                buys the collectible as a gift using the Google Play payment
                method saved on the emulator, extracts the{" "}
                <code className="font-mono text-[10.5px] text-[#dbdee1]">
                  discord.com/gifts
                </code>{" "}
                link and posts it back to the order.
              </p>
            </div>
            <span
              className={clsx(
                "shrink-0 rounded-full border px-2.5 py-1 text-[10.5px] font-semibold uppercase tracking-[0.05em]",
                autoWorker
                  ? "border-discord-green/40 bg-discord-green/10 text-[#57F287]"
                  : "border-white/[0.1] bg-white/[0.04] text-muted",
              )}
            >
              {autoWorker ? "MEmu worker on" : "Manual queue"}
            </span>
          </div>

          <div className="mt-4" role="group" aria-label="Fulfillment mode">
            <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted">
              Fulfillment
            </p>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <button
                type="button"
                aria-pressed={!autoWorker}
                onClick={() => updateField("fulfillmentAdapter", "manual_queue")}
                className={clsx(
                  "rounded-xl border px-3 py-2.5 text-left transition",
                  !autoWorker
                    ? "border-blurple/60 bg-blurple/[0.12]"
                    : "border-white/[0.08] bg-white/[0.02] hover:border-white/[0.16]",
                )}
              >
                <span className="block text-[12.5px] font-semibold text-white">
                  Manual queue
                </span>
                <span className="mt-0.5 block text-[11px] leading-snug text-muted">
                  Paid orders wait in Orders until you deliver.
                </span>
              </button>
              <button
                type="button"
                aria-pressed={autoWorker}
                onClick={() => updateField("fulfillmentAdapter", "memu_worker")}
                className={clsx(
                  "rounded-xl border px-3 py-2.5 text-left transition",
                  autoWorker
                    ? "border-blurple/60 bg-blurple/[0.12]"
                    : "border-white/[0.08] bg-white/[0.02] hover:border-white/[0.16]",
                )}
              >
                <span className="block text-[12.5px] font-semibold text-white">
                  MEmu worker (Google Play)
                </span>
                <span className="mt-0.5 block text-[11px] leading-snug text-muted">
                  Buys the gift on the emulator and delivers the link.
                </span>
              </button>
            </div>
          </div>

          <div className="mt-4 rounded-xl border border-white/[0.07] bg-[#14101d] px-3.5 py-3">
            <p className="text-[11px] font-semibold uppercase tracking-[0.09em] text-muted">
              Required on the RDP / MEmu host
            </p>
            <ol className="mt-2 list-decimal space-y-1 pl-5 text-[12px] leading-relaxed text-muted">
              <li>
                MEmu instance 0 running with Discord signed into the buying
                account.
              </li>
              <li>
                Google Play Store signed in with the payment method to charge.
              </li>
              <li>
                Worker started (<code className="font-mono">worker/main.py</code>{" "}
                or <code className="font-mono">scripts/bootstrap-rdp.ps1</code>
                ); its heartbeat is shown in Orders.
              </li>
            </ol>
            <p className="mt-2 text-[11.5px] leading-relaxed text-subtle">
              No Discord user token or Discord saved card is stored by the shop.
              The worker drives the Android UI and the Google Play purchase
              sheet directly; if Google Play asks for the account password, set{" "}
              <code className="font-mono text-[11px]">GOOGLE_PLAY_PASSWORD</code>{" "}
              in <code className="font-mono text-[11px]">worker/.env</code>.
            </p>
          </div>

          <p className="mt-4 text-[11.5px] leading-relaxed text-muted">
            When payment confirms, the order is queued as{" "}
            <code className="font-mono text-[10.5px] text-[#dbdee1]">
              pending_fulfillment
            </code>
            . The worker claims it via heartbeat, completes the Discord gift
            purchase through Google Play, extracts the gift link and calls the
            deliver endpoint. The link is encrypted at rest, shown on the
            buyer&apos;s order page, and emailed through the selected SMTP
            provider below.
          </p>
        </section>

        {/* ── Email receipts (Hostinger SMTP / Gmail) ──────────────────── */}
        <section className="rounded-2xl border border-white/[0.07] bg-surface p-5 lg:col-span-2">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-[16px] font-bold text-white">
                Email receipts (Hostinger SMTP)
              </h2>
              <p className="mt-1 max-w-[660px] text-[12.5px] leading-relaxed text-muted">
                Send buyer emails through Hostinger&rsquo;s SMTP server (or
                Gmail): the order and payment instructions, payment
                confirmation, and the final delivery email with the Discord
                gift link.
              </p>
            </div>
            <span
              className={clsx(
                "shrink-0 rounded-full border px-2.5 py-1 text-[10.5px] font-semibold uppercase tracking-[0.05em]",
                gmailMode || smtpMode
                  ? "border-discord-green/40 bg-discord-green/10 text-[#57F287]"
                  : "border-white/[0.1] bg-white/[0.04] text-muted",
              )}
            >
              {gmailMode ? "Gmail on" : smtpMode ? "Hostinger SMTP on" : "Console log"}
            </span>
          </div>

          <div className="mt-4" role="group" aria-label="Email delivery mode">
            <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted">
              Delivery
            </p>
            <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
              <button
                type="button"
                aria-pressed={!gmailMode && !smtpMode}
                onClick={() => updateField("notificationProvider", "console")}
                className={clsx(
                  "rounded-xl border px-3 py-2.5 text-left transition",
                  !gmailMode && !smtpMode
                    ? "border-blurple/60 bg-blurple/[0.12]"
                    : "border-white/[0.08] bg-white/[0.02] hover:border-white/[0.16]",
                )}
              >
                <span className="block text-[12.5px] font-semibold text-white">
                  Console log only
                </span>
                <span className="mt-0.5 block text-[11px] leading-snug text-muted">
                  No real email; receipts are printed to the server console.
                </span>
              </button>
              <button
                type="button"
                aria-pressed={smtpMode}
                onClick={() => updateField("notificationProvider", "smtp")}
                className={clsx(
                  "rounded-xl border px-3 py-2.5 text-left transition",
                  smtpMode
                    ? "border-blurple/60 bg-blurple/[0.12]"
                    : "border-white/[0.08] bg-white/[0.02] hover:border-white/[0.16]",
                )}
              >
                <span className="block text-[12.5px] font-semibold text-white">
                  Hostinger SMTP
                </span>
                <span className="mt-0.5 block text-[11px] leading-snug text-muted">
                  Sends real receipts through your Hostinger mailbox.
                </span>
              </button>
              <button
                type="button"
                aria-pressed={gmailMode}
                onClick={() => updateField("notificationProvider", "gmail")}
                className={clsx(
                  "rounded-xl border px-3 py-2.5 text-left transition",
                  gmailMode
                    ? "border-blurple/60 bg-blurple/[0.12]"
                    : "border-white/[0.08] bg-white/[0.02] hover:border-white/[0.16]",
                )}
              >
                <span className="block text-[12.5px] font-semibold text-white">
                  Gmail SMTP
                </span>
                <span className="mt-0.5 block text-[11px] leading-snug text-muted">
                  Sends real receipts through your Gmail address.
                </span>
              </button>
            </div>
          </div>

          {smtpMode ? (
            <div className="mt-4 rounded-xl border border-white/[0.07] bg-[#14101d] p-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted">
                  Hostinger preset
                </span>
                {HOSTINGER_SMTP_PRESETS.map((preset) => {
                  const active =
                    f.smtpHost === preset.host &&
                    f.smtpPort === preset.port &&
                    f.smtpSecure === preset.secure;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => {
                        updateField("smtpHost", preset.host);
                        updateField("smtpPort", preset.port);
                        updateField("smtpSecure", preset.secure);
                        setSmtpTest(null);
                      }}
                      className={clsx(
                        "rounded-lg border px-2.5 py-1.5 text-[11.5px] font-semibold transition",
                        active
                          ? "border-blurple/60 bg-blurple/[0.12] text-white"
                          : "border-white/[0.08] bg-white/[0.02] text-muted hover:border-white/[0.16] hover:text-white",
                      )}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>

              <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
                <div>
                  <label htmlFor="smtp-host" className={LABEL_CLASS}>
                    SMTP host
                  </label>
                  <input
                    id="smtp-host"
                    name="smtpHost"
                    type="text"
                    autoComplete="off"
                    spellCheck={false}
                    value={f.smtpHost}
                    onChange={(event) => {
                      updateField("smtpHost", event.target.value);
                      setSmtpTest(null);
                    }}
                    placeholder="smtp.hostinger.com"
                    className={clsx(
                      INPUT_CLASS,
                      "mt-1.5 font-mono text-[12px]",
                      fieldErrors.smtpHost && INPUT_ERROR_CLASS,
                    )}
                  />
                  {fieldErrors.smtpHost ? (
                    <p role="alert" className="mt-1.5 text-[11.5px] text-[#fda4a6]">
                      {fieldErrors.smtpHost}
                    </p>
                  ) : (
                    <p className="mt-1.5 text-[11px] leading-relaxed text-subtle">
                      Hostinger email server: smtp.hostinger.com.
                    </p>
                  )}
                </div>
                <div className="grid grid-cols-[110px_1fr] gap-3">
                  <div>
                    <label htmlFor="smtp-port" className={LABEL_CLASS}>
                      Port
                    </label>
                    <input
                      id="smtp-port"
                      name="smtpPort"
                      type="number"
                      inputMode="numeric"
                      min={1}
                      max={65535}
                      value={f.smtpPort}
                      onChange={(event) => {
                        updateField("smtpPort", Number(event.target.value) || 465);
                        setSmtpTest(null);
                      }}
                      className={clsx(
                        INPUT_CLASS,
                        "mt-1.5 font-mono text-[12px]",
                        fieldErrors.smtpPort && INPUT_ERROR_CLASS,
                      )}
                    />
                  </div>
                  <div>
                    <span className={LABEL_CLASS}>Encryption</span>
                    <label className="mt-1.5 flex h-10 cursor-pointer items-center gap-2 rounded-lg border border-white/[0.08] bg-[#14101d] px-3 text-[12px] text-[#dbdee1]">
                      <input
                        type="checkbox"
                        checked={f.smtpSecure}
                        onChange={(event) => {
                          updateField("smtpSecure", event.target.checked);
                          setSmtpTest(null);
                        }}
                        className="h-4 w-4 accent-[#5865F2]"
                      />
                      SSL/TLS on (465)
                    </label>
                  </div>
                </div>
                {fieldErrors.smtpPort ? (
                  <p role="alert" className="text-[11.5px] text-[#fda4a6]">
                    {fieldErrors.smtpPort}
                  </p>
                ) : null}
              </div>

              <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
                <div>
                  <label htmlFor="smtp-user" className={LABEL_CLASS}>
                    Hostinger email address (SMTP username)
                  </label>
                  <input
                    id="smtp-user"
                    name="smtpUser"
                    type="email"
                    inputMode="email"
                    autoComplete="off"
                    spellCheck={false}
                    value={f.smtpUser}
                    onChange={(event) => {
                      updateField("smtpUser", event.target.value);
                      setSmtpTest(null);
                    }}
                    placeholder="no-reply@yourdomain.com"
                    className={clsx(
                      INPUT_CLASS,
                      "mt-1.5 font-mono text-[12px]",
                      fieldErrors.smtpUser && INPUT_ERROR_CLASS,
                    )}
                  />
                  {fieldErrors.smtpUser ? (
                    <p role="alert" className="mt-1.5 text-[11.5px] text-[#fda4a6]">
                      {fieldErrors.smtpUser}
                    </p>
                  ) : (
                    <p className="mt-1.5 text-[11px] leading-relaxed text-subtle">
                      The full mailbox email address from Hostinger hPanel.
                    </p>
                  )}
                </div>
                <div>
                  <label htmlFor="smtp-password" className={LABEL_CLASS}>
                    Mailbox / app password
                  </label>
                  <input
                    id="smtp-password"
                    name="smtpPassword"
                    type="password"
                    autoComplete="new-password"
                    spellCheck={false}
                    value={smtpPasswordInput}
                    onChange={(event) => {
                      setSmtpPasswordInput(event.target.value);
                      clearFieldError("smtpPassword");
                      setSavedMessage(null);
                      setSmtpTest(null);
                    }}
                    placeholder={
                      meta.smtp.configured
                        ? "Saved — leave blank to keep, or paste a new one"
                        : "Mailbox password or 16-character app password"
                    }
                    className={clsx(
                      INPUT_CLASS,
                      "mt-1.5 font-mono text-[12px]",
                      fieldErrors.smtpPassword && INPUT_ERROR_CLASS,
                    )}
                  />
                  {fieldErrors.smtpPassword ? (
                    <p role="alert" className="mt-1.5 text-[11.5px] text-[#fda4a6]">
                      {fieldErrors.smtpPassword}
                    </p>
                  ) : (
                    <p className="mt-1.5 text-[11px] leading-relaxed text-subtle">
                      Use the Hostinger mailbox password or its app password.
                      Stored encrypted and never shown again.
                    </p>
                  )}
                  <div className="mt-2 flex flex-wrap items-center gap-2 text-[11.5px]">
                    <span
                      className={clsx(
                        "rounded-full border px-2.5 py-0.5 text-[10.5px] font-semibold",
                        meta.smtp.configured
                          ? "border-discord-green/40 bg-discord-green/10 text-[#57F287]"
                          : "border-discord-yellow/35 bg-discord-yellow/10 text-[#f0d391]",
                      )}
                    >
                      {smtpStatusLabel}
                    </span>
                    {meta.smtp.configured ? (
                      <button
                        type="button"
                        onClick={() => void handleClearSmtpPassword()}
                        disabled={clearingSmtp}
                        className="font-medium text-muted underline decoration-white/20 underline-offset-2 transition hover:text-white disabled:opacity-50"
                      >
                        {clearingSmtp ? "Removing…" : "Remove password"}
                      </button>
                    ) : null}
                  </div>
                </div>
              </div>

              <div className="mt-3">
                <label htmlFor="smtp-from" className={LABEL_CLASS}>
                  From header (optional)
                </label>
                <input
                  id="smtp-from"
                  name="smtpFrom"
                  type="text"
                  autoComplete="off"
                  spellCheck={false}
                  value={f.smtpFrom}
                  onChange={(event) => {
                    updateField("smtpFrom", event.target.value);
                    setSmtpTest(null);
                  }}
                  placeholder={'Decor Vault <no-reply@yourdomain.com>'}
                  className={clsx(
                    INPUT_CLASS,
                    "mt-1.5 font-mono text-[11.5px]",
                    fieldErrors.smtpFrom && INPUT_ERROR_CLASS,
                  )}
                />
                {fieldErrors.smtpFrom ? (
                  <p role="alert" className="mt-1.5 text-[11.5px] text-[#fda4a6]">
                    {fieldErrors.smtpFrom}
                  </p>
                ) : (
                  <p className="mt-1.5 text-[11px] leading-relaxed text-subtle">
                    Leave empty to send as &ldquo;Decor Vault&rdquo; from the
                    mailbox address above.
                  </p>
                )}
              </div>

              <div className="mt-4 flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => void handleTestSmtp()}
                  disabled={smtpTesting}
                  className={clsx(SECONDARY_BUTTON, "h-9 px-3 text-[12px]")}
                >
                  {smtpTesting ? (
                    <RefreshIcon className="h-3.5 w-3.5 animate-spin" />
                  ) : null}
                  {smtpTesting ? "Sending test email…" : "Send test email"}
                </button>
                <span className="text-[11.5px] text-subtle">
                  Sends a test to the Hostinger mailbox itself using the values
                  above (or the saved ones).
                </span>
              </div>
              {smtpTestError ? (
                <p role="alert" className="mt-2 text-[12px] leading-relaxed text-[#fda4a6]">
                  {smtpTestError}
                </p>
              ) : null}
              {smtpTest ? (
                <p
                  data-testid="smtp-test-result"
                  className="mt-2 rounded-xl border border-white/[0.07] bg-[#0f0c16] px-3.5 py-2.5 text-[12px] leading-relaxed text-[#57F287]"
                >
                  {smtpTest.message}
                </p>
              ) : null}
            </div>
          ) : null}

          {gmailMode ? (
            <>
              <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
                <div>
                  <label htmlFor="gmail-user" className={LABEL_CLASS}>
                    Gmail address
                  </label>
                  <input
                    id="gmail-user"
                    name="gmailUser"
                    type="email"
                    inputMode="email"
                    autoComplete="off"
                    spellCheck={false}
                    value={f.gmailUser}
                    onChange={(event) => {
                      updateField("gmailUser", event.target.value);
                      setGmailTest(null);
                    }}
                    placeholder="yourshop@gmail.com"
                    aria-invalid={fieldErrors.gmailUser ? true : undefined}
                    aria-describedby="gmail-user-hint"
                    className={clsx(
                      INPUT_CLASS,
                      "mt-1.5 font-mono text-[12px]",
                      fieldErrors.gmailUser && INPUT_ERROR_CLASS,
                    )}
                  />
                  {fieldErrors.gmailUser ? (
                    <p
                      id="gmail-user-hint"
                      role="alert"
                      className="mt-1.5 text-[11.5px] text-[#fda4a6]"
                    >
                      {fieldErrors.gmailUser}
                    </p>
                  ) : (
                    <p id="gmail-user-hint" className="mt-1.5 text-[11.5px] leading-relaxed text-subtle">
                      The Google account that signs in to Gmail SMTP. Buyers see
                      this address as the sender.
                    </p>
                  )}
                </div>

                <div>
                  <label htmlFor="gmail-app-password" className={LABEL_CLASS}>
                    Google app password (16 characters)
                  </label>
                  <input
                    id="gmail-app-password"
                    name="gmailAppPassword"
                    type="password"
                    autoComplete="new-password"
                    spellCheck={false}
                    value={gmailPasswordInput}
                    onChange={(event) => {
                      setGmailPasswordInput(event.target.value);
                      clearFieldError("gmailAppPassword");
                      setSavedMessage(null);
                      setGmailTest(null);
                    }}
                    placeholder={
                      meta.gmail.configured
                        ? "Saved — leave blank to keep, or paste a new one"
                        : "e.g. abcd efgh ijkl mnop"
                    }
                    aria-invalid={fieldErrors.gmailAppPassword ? true : undefined}
                    aria-describedby="gmail-app-password-hint"
                    className={clsx(
                      INPUT_CLASS,
                      "mt-1.5 font-mono text-[12px] tracking-[0.08em]",
                      fieldErrors.gmailAppPassword && INPUT_ERROR_CLASS,
                    )}
                  />
                  {fieldErrors.gmailAppPassword ? (
                    <p
                      id="gmail-app-password-hint"
                      role="alert"
                      className="mt-1.5 text-[11.5px] leading-relaxed text-[#fda4a6]"
                    >
                      {fieldErrors.gmailAppPassword}
                    </p>
                  ) : (
                    <p id="gmail-app-password-hint" className="mt-1.5 text-[11.5px] leading-relaxed text-subtle">
                      Spaces are fine. Create one in{" "}
                      <a
                        href="https://myaccount.google.com/apppasswords"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[#c4b5fd] underline decoration-plum/40 underline-offset-2 transition hover:text-white"
                      >
                        Google Account → Security → App passwords
                      </a>{" "}
                      (2-Step Verification must be on). Stored encrypted and never
                      shown again.
                    </p>
                  )}
                  <div className="mt-2 flex flex-wrap items-center gap-2 text-[11.5px]">
                    <span
                      className={clsx(
                        "rounded-full border px-2.5 py-0.5 text-[10.5px] font-semibold",
                        meta.gmail.configured
                          ? "border-discord-green/40 bg-discord-green/10 text-[#57F287]"
                          : "border-discord-yellow/35 bg-discord-yellow/10 text-[#f0d391]",
                      )}
                    >
                      {gmailStatusLabel}
                    </span>
                    {meta.gmail.configured ? (
                      <button
                        type="button"
                        onClick={() => void handleClearGmailPassword()}
                        disabled={clearingGmail}
                        className="font-medium text-muted underline decoration-white/20 underline-offset-2 transition hover:text-white disabled:opacity-50"
                      >
                        {clearingGmail ? "Removing…" : "Remove app password"}
                      </button>
                    ) : null}
                  </div>
                </div>
              </div>

              <div className="mt-4 flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => void handleTestGmail()}
                  disabled={gmailTesting}
                  className={clsx(SECONDARY_BUTTON, "h-9 px-3 text-[12px]")}
                >
                  {gmailTesting ? (
                    <RefreshIcon className="h-3.5 w-3.5 animate-spin" />
                  ) : null}
                  {gmailTesting ? "Sending test email…" : "Send test email"}
                </button>
                <span className="text-[11.5px] text-subtle">
                  Uses the address/password above (or the saved ones) and emails
                  that Gmail address.
                </span>
              </div>
              {gmailTestError ? (
                <p role="alert" className="mt-2 text-[12px] leading-relaxed text-[#fda4a6]">
                  {gmailTestError}
                </p>
              ) : null}
              {gmailTest ? (
                <p
                  data-testid="gmail-test-result"
                  className="mt-2 rounded-xl border border-white/[0.07] bg-[#14101d] px-3.5 py-2.5 text-[12px] leading-relaxed text-[#57F287]"
                >
                  {gmailTest.message}
                </p>
              ) : null}
            </>
          ) : null}

          <p className="mt-4 text-[11.5px] leading-relaxed text-muted">
            Buyer emails go out automatically on order creation, payment
            confirmation and delivery, and include the order tracking page and
            the Discord gift link once the MEmu worker has delivered it. Emails
            are only sent when Hostinger SMTP or Gmail SMTP is selected and
            saved.
          </p>
        </section>

        {/* ── Catalogue auto-fetch ────────────────────────────────────── */}
        <section className="rounded-2xl border border-white/[0.07] bg-surface p-5 lg:col-span-2">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-[16px] font-bold text-white">
                Catalogue auto-fetch
              </h2>
              <p className="mt-1 max-w-[660px] text-[12.5px] leading-relaxed text-muted">
                The background worker checks the public collectibles feed on a
                timer and adds any newly released drop to the shop. Existing
                collectibles, curated previews, price overrides and hidden flags
                are never touched.
              </p>
            </div>
            <span
              className={clsx(
                "shrink-0 rounded-full border px-2.5 py-1 text-[10.5px] font-semibold uppercase tracking-[0.05em]",
                meta.catalogSync.enabled
                  ? "border-discord-green/40 bg-discord-green/10 text-[#57F287]"
                  : "border-white/[0.1] bg-white/[0.04] text-muted",
              )}
            >
              {meta.catalogSync.running
                ? "Checking now"
                : meta.catalogSync.enabled
                  ? `Auto on · every ${meta.catalogSync.intervalMinutes} min`
                  : "Auto-fetch off"}
            </span>
          </div>

          <dl className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-white/[0.06] bg-[#14101d] px-3.5 py-3">
              <dt className="text-[10.5px] font-semibold uppercase tracking-[0.08em] text-subtle">
                Last checked
              </dt>
              <dd className="mt-1 text-[12.5px] font-semibold text-white">
                {formatUtcTimestamp(meta.catalogSync.lastAttemptAt)}
              </dd>
            </div>
            <div className="rounded-xl border border-white/[0.06] bg-[#14101d] px-3.5 py-3">
              <dt className="text-[10.5px] font-semibold uppercase tracking-[0.08em] text-subtle">
                Last successful check
              </dt>
              <dd className="mt-1 text-[12.5px] font-semibold text-white">
                {formatUtcTimestamp(meta.catalogSync.lastSuccessAt)}
              </dd>
            </div>
            <div className="rounded-xl border border-white/[0.06] bg-[#14101d] px-3.5 py-3">
              <dt className="text-[10.5px] font-semibold uppercase tracking-[0.08em] text-subtle">
                Last result
              </dt>
              <dd className="mt-1 text-[12.5px] font-semibold text-white">
                {meta.catalogSync.lastResult
                  ? `${meta.catalogSync.lastResult.added} new · ${meta.catalogSync.lastResult.matched} already stocked`
                  : "No runs yet"}
              </dd>
            </div>
            <div className="rounded-xl border border-white/[0.06] bg-[#14101d] px-3.5 py-3">
              <dt className="text-[10.5px] font-semibold uppercase tracking-[0.08em] text-subtle">
                Feed
              </dt>
              <dd
                className="mt-1 truncate font-mono text-[12px] font-semibold text-white"
                title={meta.catalogSync.sourceUrl}
              >
                {feedHost(meta.catalogSync.sourceUrl)}
              </dd>
            </div>
          </dl>

          {meta.catalogSync.lastError ? (
            <p role="alert" className="mt-3 text-[12px] leading-relaxed text-[#fda4a6]">
              Last check failed: {meta.catalogSync.lastError}
            </p>
          ) : null}
          {catalogSyncError ? (
            <p role="alert" className="mt-3 text-[12px] leading-relaxed text-[#fda4a6]">
              {catalogSyncError}
            </p>
          ) : null}
          {catalogSyncMessage ? (
            <p
              data-testid="catalog-sync-result"
              className="mt-3 rounded-xl border border-white/[0.07] bg-[#14101d] px-3.5 py-2.5 text-[12px] leading-relaxed text-[#57F287]"
            >
              {catalogSyncMessage}
            </p>
          ) : null}

          <div className="mt-4 flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => void handleCatalogSync()}
              disabled={catalogSyncing}
              className={clsx(SECONDARY_BUTTON, "h-9 px-3 text-[12px]")}
            >
              {catalogSyncing ? (
                <RefreshIcon className="h-3.5 w-3.5 animate-spin" />
              ) : null}
              {catalogSyncing ? "Checking feed…" : "Check for new decos now"}
            </button>
            <span className="text-[11.5px] text-subtle">
              Run a check immediately instead of waiting for the next scheduled
              one.
            </span>
          </div>
        </section>

        <div className="flex flex-wrap items-center justify-between gap-3 lg:col-span-2">
          <div className="min-h-[20px] text-[12.5px]" aria-live="polite">
            {savedMessage ? (
              <span className="text-[#57F287]">{savedMessage}</span>
            ) : saveError ? (
              <span role="alert" className="text-[#fda4a6]">
                {saveError}
              </span>
            ) : (
              <span className="text-subtle">
                Changes apply immediately to new orders, checkout, and the
                background watcher.
              </span>
            )}
          </div>
          <button
            type="submit"
            disabled={saving}
            className={clsx(PRIMARY_BUTTON, "h-10 px-5 text-[13px]")}
          >
            {saving ? "Saving…" : "Save settings"}
          </button>
        </div>
      </form>
    </div>
  );
}
