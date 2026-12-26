"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRightIcon, LockIcon } from "./CheckoutUi";

export function AdminLoginForm() {
  const router = useRouter();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    setError(null);
    setSubmitting(true);
    try {
      const response = await fetch("/api/admin/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        error?: string;
      };
      if (!response.ok) {
        setError(payload.error ?? "Sign-in failed. Check your credentials.");
        setSubmitting(false);
        return;
      }
      router.replace("/admin/orders");
      router.refresh();
    } catch {
      setError("Network error while signing in. Please try again.");
      setSubmitting(false);
    }
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="mt-6 rounded-2xl border border-white/[0.07] bg-surface p-5 sm:p-6"
    >
      <div className="flex items-center gap-2 text-[11.5px] font-semibold uppercase tracking-[0.1em] text-muted">
        <LockIcon className="h-3.5 w-3.5" />
        Operator sign-in
      </div>

      <div className="mt-5">
        <label
          htmlFor="admin-username"
          className="block text-[12px] font-semibold text-[#dbdee1]"
        >
          Username
        </label>
        <input
          id="admin-username"
          name="username"
          type="text"
          required
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          value={username}
          onChange={(event) => setUsername(event.target.value)}
          className="mt-1.5 h-11 w-full rounded-lg border border-white/[0.08] bg-[#14101d] px-3 text-[14px] text-white outline-none transition focus:border-blurple/70 focus:ring-2 focus:ring-blurple/20"
        />
      </div>

      <div className="mt-4">
        <label
          htmlFor="admin-password"
          className="block text-[12px] font-semibold text-[#dbdee1]"
        >
          Password
        </label>
        <input
          id="admin-password"
          name="password"
          type="password"
          required
          autoComplete="current-password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          className="mt-1.5 h-11 w-full rounded-lg border border-white/[0.08] bg-[#14101d] px-3 text-[14px] text-white outline-none transition focus:border-blurple/70 focus:ring-2 focus:ring-blurple/20"
        />
      </div>

      {error ? (
        <p
          role="alert"
          className="mt-4 rounded-lg border border-discord-red/40 bg-discord-red/10 px-3 py-2.5 text-[12.5px] leading-relaxed text-[#fda4a6]"
        >
          {error}
        </p>
      ) : null}

      <button
        type="submit"
        disabled={submitting}
        className="mt-5 inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-blurple px-5 text-[14px] font-semibold text-white transition hover:bg-blurple-hover active:translate-y-px disabled:cursor-not-allowed disabled:opacity-60"
      >
        {submitting ? "Signing in…" : "Enter operator console"}
        <ArrowRightIcon className="h-4 w-4" />
      </button>

      <p className="mt-3 text-center text-[11.5px] leading-relaxed text-subtle">
        Sessions are signed, httpOnly, and expire after 12 hours. Repeated
        failed attempts are rate limited for five minutes.
      </p>
    </form>
  );
}
