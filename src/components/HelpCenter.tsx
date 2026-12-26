import Link from "next/link";
import { BRAND } from "@/lib/brand";
import { CopyButton } from "./CopyButton";
import { ArrowRightIcon } from "./checkout/CheckoutUi";
import {
  ChatIcon,
  ExternalLinkIcon,
  HelpIcon,
  ShieldIcon,
  SparkleIcon,
} from "./icons";

const QUICK_STEPS: Array<{ title: string; body: string }> = [
  {
    title: "Pick your collectible",
    body: "Search or filter the catalogue, open any card to inspect it live, then choose Buy with LTC.",
  },
  {
    title: "Send the exact LTC amount",
    body: "Enter your email and we lock a 15-minute quote. Send the exact amount shown to the deposit address from your wallet.",
  },
  {
    title: "Wait for confirmations",
    body: "The order page tracks your payment automatically. It moves to Confirming as soon as the transaction is seen on-chain.",
  },
  {
    title: "Copy your gift link",
    body: "Once confirmed, your Discord gift link appears on the order page. Open it in Discord to claim the collectible.",
  },
];

const FAQS: Array<{ q: string; a: string }> = [
  {
    q: "How do I buy a collectible?",
    a: "Click any collectible to open its live preview, press Buy with LTC, and enter your email. We lock the USD price into an LTC amount for 15 minutes and show a deposit address. Send that exact amount from your Litecoin wallet before the timer runs out.",
  },
  {
    q: "Which wallet and network do I use?",
    a: "Litecoin mainnet only. Send LTC from any wallet that supports standard Litecoin addresses (ltc1…, L…, M… or 3…). Do not send other coins or testnet LTC. The deposit address and exact amount are on your order page and in the QR code.",
  },
  {
    q: "How long does confirmation take?",
    a: "Your order page shows progress in real time. Payment moves to Confirming when the transaction is detected and clears once the required Litecoin confirmations are reached (usually a few minutes, depending on block times).",
  },
  {
    q: "Where is my collectible?",
    a: "After payment confirms, the shop automatically buys the exact item as a Discord gift and shows the https://discord.com/gifts/… link on your order page. Keep the order page open or bookmark it — delivery appears there without a refresh.",
  },
  {
    q: "The timer expired before I paid. What now?",
    a: "If a payment lands after the quote window for the exact amount, our watcher may still match it and deliver automatically. If it does not appear on your order page within a few minutes, join the support server with your order number and transaction ID.",
  },
  {
    q: "I sent the wrong amount or the wrong coin.",
    a: "Underpayments are not credited automatically. Join the support server with your order number, transaction ID and a screenshot of the sent transaction and the team will look into it.",
  },
  {
    q: "Why is the price different from Discord's official price?",
    a: "Listings show the official Discord price struck through next to the shop's mapped price in USD. The LTC amount you pay is locked at checkout when the quote is created, so later price or rate changes do not affect open orders.",
  },
  {
    q: "How do I contact the owner?",
    a: "Join the Discord support server and open a ticket or DM the owner. The owner's Discord user ID is listed on this page so you can verify you are speaking to the right account.",
  },
];

export function HelpCenter() {
  return (
    <div className="mx-auto w-full max-w-[1060px] px-4 pb-16 pt-8 sm:px-6">
      {/* Hero */}
      <section className="relative overflow-hidden rounded-3xl border border-gold/25 bg-gradient-to-br from-[#1a1408] via-[#0b1120] to-[#070a14] px-5 py-7 shadow-[0_40px_90px_-50px_rgba(0,0,0,0.95)] sm:px-8 sm:py-9">
        <div aria-hidden="true" className="hero-rays pointer-events-none absolute inset-0 opacity-80" />
        <div aria-hidden="true" className="hero-dots pointer-events-none absolute inset-0 opacity-70" />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-24 -top-28 h-72 w-72 rounded-full bg-gold/25 blur-3xl"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-36 left-1/3 h-72 w-72 rounded-full bg-[#3E63DD]/15 blur-3xl"
        />
        <div className="relative flex flex-col gap-7 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-[560px]">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-gold/35 bg-gold/[0.09] px-3 py-1 text-[10.5px] font-bold uppercase tracking-[0.14em] text-gold-bright">
              <HelpIcon className="h-3.5 w-3.5" />
              Help Center
            </span>
            <h1 className="mt-3.5 font-display text-[30px] font-extrabold leading-[1.08] tracking-[-0.03em] text-[#fbf8f0] sm:text-[38px]">
              Need a hand with your{" "}
              <span className="gold-text-gradient font-serif text-[1.14em] font-normal italic tracking-[-0.01em]">
                collectible?
              </span>
            </h1>
            <p className="mt-3 max-w-[500px] text-[13.5px] leading-relaxed text-[#c4c9d6]">
              Quick guides for paying with Litecoin, tracking an order and
              claiming your Discord gift — plus a direct line to the{" "}
              {BRAND.name} team on Discord.
            </p>
            <div className="mt-5 flex flex-wrap items-center gap-2.5">
              <a
                href={BRAND.supportServerUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="gold-button inline-flex h-10 items-center gap-2 rounded-xl px-4 text-[13px] font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/80 focus-visible:ring-offset-2 focus-visible:ring-offset-[#0b1120]"
              >
                <ChatIcon className="h-4 w-4" />
                Join the support server
                <ExternalLinkIcon className="h-3.5 w-3.5" />
              </a>
              <Link
                href="/"
                className="inline-flex h-10 items-center gap-2 rounded-xl border border-white/[0.1] bg-white/[0.04] px-4 text-[13px] font-semibold text-[#f4f1ea] transition hover:border-gold/35 hover:bg-white/[0.07] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/70"
              >
                Back to the shop
                <ArrowRightIcon className="h-3.5 w-3.5" />
              </Link>
            </div>
          </div>

          {/* Owner card */}
          <aside className="w-full shrink-0 rounded-2xl border border-white/[0.09] bg-[#070b16]/75 p-4 shadow-[0_24px_60px_-36px_rgba(0,0,0,0.95)] backdrop-blur sm:w-[300px]">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-muted">
                Shop owner
              </p>
              <ShieldIcon className="h-4 w-4 text-gold" />
            </div>
            <div className="mt-3 flex items-center gap-3">
              <span className="gold-button flex h-11 w-11 shrink-0 items-center justify-center rounded-xl font-display text-[13px] font-black">
                DS
              </span>
              <div className="min-w-0">
                <p className="text-[13.5px] font-bold text-[#fbf8f0]">
                  {BRAND.company}
                </p>
                <p className="text-[11.5px] text-muted">Owner · Discord</p>
              </div>
            </div>
            <div className="mt-3.5 rounded-xl border border-white/[0.07] bg-white/[0.03] px-3 py-2.5">
              <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-subtle">
                Owner user ID
              </p>
              <p className="mt-1 break-all font-mono text-[13px] font-semibold text-gold-bright">
                {BRAND.ownerDiscordId}
              </p>
            </div>
            <CopyButton
              text={BRAND.ownerDiscordId}
              label="Copy owner ID"
              copiedLabel="Owner ID copied"
              variant="compact"
              className="mt-2.5 w-full justify-center"
            />
            <p className="mt-3 text-[11px] leading-relaxed text-subtle">
              Reach the owner inside the support server. Verify the ID above
              before sharing order details.
            </p>
            <a
              href={BRAND.supportServerUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-3 flex items-center justify-between gap-2 rounded-lg border border-white/[0.07] bg-white/[0.03] px-2.5 py-2 font-mono text-[11px] text-[#c7ccd8] transition hover:border-gold/40 hover:text-gold-bright"
            >
              <span className="truncate">{BRAND.supportServerUrl}</span>
              <ExternalLinkIcon className="h-3.5 w-3.5 shrink-0" />
            </a>
          </aside>
        </div>
      </section>

      {/* Quick steps */}
      <section className="mt-9" aria-labelledby="help-steps-heading">
        <div className="flex items-center gap-2">
          <SparkleIcon className="h-4 w-4 text-gold" />
          <h2
            id="help-steps-heading"
            className="font-display text-[19px] font-bold tracking-[-0.02em] text-[#fbf8f0]"
          >
            From checkout to gift link in four steps
          </h2>
        </div>
        <ol className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {QUICK_STEPS.map((step, index) => (
            <li
              key={step.title}
              className="group rounded-2xl border border-white/[0.07] bg-[#080d19]/70 p-4 transition-colors duration-300 hover:border-gold/30"
            >
              <span className="gold-text-gradient font-serif text-[30px] italic leading-none">
                {String(index + 1).padStart(2, "0")}
              </span>
              <h3 className="mt-3.5 text-[13.5px] font-bold text-[#fbf8f0]">
                {step.title}
              </h3>
              <p className="mt-1.5 text-[12.5px] leading-relaxed text-muted">
                {step.body}
              </p>
            </li>
          ))}
        </ol>
      </section>

      {/* FAQ */}
      <section className="mt-10" aria-labelledby="help-faq-heading">
        <p className="text-[10.5px] font-bold uppercase tracking-[0.16em] text-gold">
          Good to know
        </p>
        <h2
          id="help-faq-heading"
          className="mt-1.5 font-display text-[22px] font-bold tracking-[-0.025em] text-[#fbf8f0]"
        >
          Frequently asked questions
        </h2>
        <div className="mt-4 flex flex-col gap-2.5">
          {FAQS.map((faq) => (
            <details
              key={faq.q}
              className="group rounded-2xl border border-white/[0.07] bg-[#080d19]/70 px-4 py-3.5 transition open:border-gold/35 open:bg-[#0d1322]"
            >
              <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-[13.5px] font-semibold text-[#f3efe4] outline-none marker:hidden [&::-webkit-details-marker]:hidden">
                <span>{faq.q}</span>
                <span
                  aria-hidden="true"
                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-white/[0.09] bg-white/[0.04] text-[15px] font-medium text-gold transition group-open:rotate-45 group-open:border-gold/50 group-open:bg-gold/15"
                >
                  +
                </span>
              </summary>
              <p className="mt-2.5 max-w-[820px] text-[13px] leading-relaxed text-[#b9bfce]">
                {faq.a}
              </p>
            </details>
          ))}
        </div>
      </section>

      {/* Still stuck */}
      <section className="mt-9 flex flex-col items-start justify-between gap-4 rounded-2xl border border-gold/25 bg-gold/[0.055] px-5 py-5 sm:flex-row sm:items-center">
        <div>
          <h2 className="font-display text-[16px] font-bold tracking-[-0.015em] text-[#fbf8f0]">
            Still stuck? Bring your order number.
          </h2>
          <p className="mt-1 text-[12.5px] leading-relaxed text-muted">
            Open a ticket in the support server and include your order number,
            transaction ID and what you expected to happen.
          </p>
        </div>
        <a
          href={BRAND.supportServerUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="gold-button inline-flex h-10 shrink-0 items-center gap-2 rounded-xl px-4 text-[13px] font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/80 focus-visible:ring-offset-2 focus-visible:ring-offset-base"
        >
          <ChatIcon className="h-4 w-4" />
          Open Discord
          <ExternalLinkIcon className="h-3.5 w-3.5" />
        </a>
      </section>
    </div>
  );
}
