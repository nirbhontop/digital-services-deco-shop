"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
} from "react";
import clsx from "clsx";
import { formatOrderLine } from "@/lib/pricing";
import {
  AVATAR_MODES,
  BUNDLE_ROLE_COLORS,
  BUNDLE_ROLE_LABELS,
  DEFAULT_IDENTITY,
  NEUTRAL_AVATAR_COLORS,
  applyItemToStack,
  emptyProfileStack,
  type ProfileContext,
  type ProfileIdentity,
  type ProfileStack,
} from "@/lib/preview";
import type { ShopItemDTO } from "@/lib/types";
import { CopyButton } from "./CopyButton";
import { FrameProfilePreview } from "./FrameProfilePreview";
import { ProfilePopout } from "./ProfilePopout";
import {
  CloseIcon,
  PauseIcon,
  PlayIcon,
  ResetIcon,
  SlidersIcon,
  UploadIcon,
} from "./icons";

interface InspectorDrawerProps {
  item: ShopItemDTO;
  identity: ProfileIdentity;
  stack: ProfileStack;
  context: ProfileContext;
  playing: boolean;
  onClose: () => void;
  onIdentityChange: (next: ProfileIdentity) => void;
  onContextChange: (next: ProfileContext) => void;
  onPlayingChange: (next: boolean) => void;
  /** Opens the LTC checkout dialog for this collectible. */
  onBuy: (item: ShopItemDTO) => void;
}

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  'input:not([disabled]):not([type="hidden"])',
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(",");

const ACCEPTED_AVATAR_TYPES = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
] as const;

const MAX_AVATAR_BYTES = 2 * 1024 * 1024;

function priceSourceNote(item: ShopItemDTO): string {
  if (item.price.source === "override") return "Per-item price override";
  if (item.price.source === "rule") {
    return `Mapped from ${item.price.officialDisplay}`;
  }
  return "Official Discord price";
}

function isDefaultIdentity(identity: ProfileIdentity): boolean {
  return (
    identity.displayName === DEFAULT_IDENTITY.displayName &&
    identity.username === DEFAULT_IDENTITY.username &&
    identity.bio === DEFAULT_IDENTITY.bio &&
    identity.avatarMode === DEFAULT_IDENTITY.avatarMode &&
    identity.customAvatarUrl === null
  );
}

/**
 * Right-hand live Profile Customizer. Opens for any collectible, keeps the
 * try-on stack across items, traps focus, supports Escape and restores focus.
 */
export function InspectorDrawer({
  item,
  identity,
  stack,
  context,
  playing,
  onClose,
  onIdentityChange,
  onContextChange,
  onPlayingChange,
  onBuy,
}: InspectorDrawerProps) {
  const [avatarError, setAvatarError] = useState<string | null>(null);
  const [customAvatarName, setCustomAvatarName] = useState<string | null>(null);

  const dialogRef = useRef<HTMLElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const identityRef = useRef(identity);
  identityRef.current = identity;

  // Lock page scroll, trap focus, close on Escape and restore focus on exit.
  useEffect(() => {
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;

    const previousOverflow = document.body.style.overflow;
    const previousPaddingRight = document.body.style.paddingRight;
    const scrollbarWidth = window.innerWidth - document.documentElement.clientWidth;

    document.body.style.overflow = "hidden";
    if (scrollbarWidth > 0) {
      document.body.style.paddingRight = `${scrollbarWidth}px`;
    }
    closeButtonRef.current?.focus({ preventScroll: true });

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== "Tab") return;

      const dialog = dialogRef.current;
      if (!dialog) return;
      const focusable = Array.from(
        dialog.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
      ).filter(
        (element) =>
          element.tabIndex >= 0 &&
          element.getAttribute("aria-hidden") !== "true" &&
          element.getClientRects().length > 0,
      );

      if (focusable.length === 0) {
        event.preventDefault();
        dialog.focus();
        return;
      }

      const first = focusable[0]!;
      const last = focusable[focusable.length - 1]!;
      const activeElement = document.activeElement;

      if (!dialog.contains(activeElement)) {
        event.preventDefault();
        first.focus();
        return;
      }
      if (event.shiftKey && activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = previousOverflow;
      document.body.style.paddingRight = previousPaddingRight;
      previousFocusRef.current?.focus({ preventScroll: true });
    };
  }, [onClose]);

  const handleFieldChange = useCallback(
    (field: "displayName" | "username" | "bio", value: string) => {
      const nextValue =
        field === "username" ? value.toLowerCase().replace(/\s+/g, "") : value;
      onIdentityChange({ ...identity, [field]: nextValue });
    },
    [identity, onIdentityChange],
  );

  const handleAvatarFile = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const input = event.currentTarget;
      const file = input.files?.[0];
      input.value = "";
      if (!file) return;

      if (!(ACCEPTED_AVATAR_TYPES as readonly string[]).includes(file.type)) {
        setAvatarError("Use a PNG, JPG, WebP or GIF image.");
        return;
      }
      if (file.size > MAX_AVATAR_BYTES) {
        setAvatarError("That image is over 2 MB. Pick a smaller file.");
        return;
      }

      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === "string") {
          onIdentityChange({
            ...identityRef.current,
            avatarMode: "custom",
            customAvatarUrl: reader.result,
          });
          setCustomAvatarName(file.name);
          setAvatarError(null);
        } else {
          setAvatarError("Could not read that image. Try another file.");
        }
      };
      reader.onerror = () => {
        setAvatarError("Could not read that image. Try another file.");
      };
      reader.readAsDataURL(file);
    },
    [onIdentityChange],
  );

  const handleRemoveCustom = useCallback(() => {
    setCustomAvatarName(null);
    setAvatarError(null);
    onIdentityChange({
      ...identityRef.current,
      avatarMode:
        identityRef.current.avatarMode === "custom"
          ? "dark"
          : identityRef.current.avatarMode,
      customAvatarUrl: null,
    });
  }, [onIdentityChange]);

  const handleResetPreview = useCallback(() => {
    setCustomAvatarName(null);
    setAvatarError(null);
    onIdentityChange(DEFAULT_IDENTITY);
  }, [onIdentityChange]);

  // Bundles always preview their own pieces (never leftovers from earlier
  // try-ons). Full bundles that ship both a profile frame and a profile
  // effect use the tall framed profile stage instead of the compact popout.
  const bundleStack = useMemo(
    () => applyItemToStack(emptyProfileStack(), item, []),
    [item],
  );
  const isFramePreview =
    item.category === "PROFILE_FRAME" && Boolean(item.frame);
  const bundleFrame = bundleStack.frame?.frame ?? null;
  const bundleEffect = bundleStack.effect?.assetUrl ? bundleStack.effect : null;
  const isFullBundlePreview =
    item.category === "BUNDLE" && Boolean(bundleFrame && bundleEffect);
  const previewStack = item.category === "BUNDLE" ? bundleStack : stack;

  const orderLine = formatOrderLine(item);
  const payableWithLtc =
    item.price.currency === "USD" &&
    Number.isSafeInteger(item.price.amountCents) &&
    item.price.amountCents > 0;
  const showOfficialStrike =
    item.price.source !== "official" &&
    item.price.amountCents !== item.officialPriceCents;

  return (
    <div className="fixed inset-0 z-50">
      <button
        type="button"
        aria-label="Close inspector"
        tabIndex={-1}
        onClick={onClose}
        className="fixed inset-0 z-0 animate-backdrop-in cursor-default bg-black/65 outline-none"
      />

      <aside
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="inspector-title"
        tabIndex={-1}
        className="fixed inset-y-0 right-0 z-10 flex w-full max-w-[480px] animate-drawer-in flex-col border-l border-white/[0.08] bg-surface shadow-drawer outline-none"
      >
        {/* Header */}
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-white/[0.06] px-5 py-3.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-gold/15 text-gold-bright">
              <SlidersIcon className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2
                  id="inspector-title"
                  className="truncate font-display text-[15px] font-bold leading-5 text-[#fbf8f0]"
                >
                  Profile Customizer
                </h2>
                {item.isNew && (
                  <span className="inline-flex shrink-0 items-center rounded-[4px] bg-gradient-to-b from-[#ffe5ae] to-[#dfa948] px-1.5 py-0.5 text-[9px] font-bold uppercase leading-none tracking-[0.06em] text-[#1a1205]">
                    New
                  </span>
                )}
              </div>
              <p className="mt-0.5 truncate text-[12px] leading-4 text-muted">
                {item.name}
              </p>
            </div>
          </div>
          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            aria-label="Close Profile Customizer"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted transition hover:bg-white/[0.06] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blurple/70"
          >
            <CloseIcon className="h-4 w-4" />
          </button>
        </header>

        {/* Scrollable customizer body */}
        <div className="nice-scrollbar min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4">
          {/* Context + motion */}
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div
              role="group"
              aria-label="Profile context"
              className="inline-flex rounded-lg border border-white/[0.07] bg-[#1a1b1e] p-0.5"
            >
              {(["main", "server"] as const).map((ctx) => {
                const selected = context === ctx;
                return (
                  <button
                    key={ctx}
                    type="button"
                    onClick={() => onContextChange(ctx)}
                    aria-pressed={selected}
                    className={clsx(
                      "inline-flex h-8 items-center rounded-md px-3 text-[12.5px] font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blurple/70",
                      selected
                        ? "bg-raised text-white shadow-sm"
                        : "text-muted hover:text-white",
                    )}
                  >
                    {ctx === "main" ? "Main Profile" : "Server Profile"}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => onPlayingChange(!playing)}
              aria-pressed={playing}
              aria-label={playing ? "Pause animation" : "Play animation"}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/[0.08] bg-white/[0.03] px-3 text-[12.5px] font-medium text-[#dbdee1] transition hover:border-white/[0.16] hover:bg-white/[0.06] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blurple/70"
            >
              {playing ? (
                <PauseIcon className="h-3.5 w-3.5" />
              ) : (
                <PlayIcon className="h-3.5 w-3.5" />
              )}
              {playing ? "Pause animation" : "Play animation"}
            </button>
          </div>

          {/* Live preview */}
          <div className="relative mt-4 overflow-hidden rounded-2xl border border-white/[0.07] bg-stage px-4 py-5">
            <div
              className="pointer-events-none absolute inset-x-0 top-0 h-44"
              style={{
                background: `radial-gradient(62% 100% at 50% 0%, ${item.accentColor}33 0%, transparent 100%)`,
              }}
              aria-hidden="true"
            />
            {isFramePreview && item.frame ? (
              <div className="relative mx-auto w-full max-w-[250px] py-1">
                <FrameProfilePreview
                  frame={item.frame}
                  identity={identity}
                  playing={playing}
                  accentColor={item.accentColor}
                />
              </div>
            ) : isFullBundlePreview && bundleFrame && bundleEffect ? (
              <div className="relative mx-auto w-full max-w-[264px] py-1">
                <FrameProfilePreview
                  frame={bundleFrame}
                  banner={bundleStack.banner}
                  decoration={bundleStack.decoration}
                  effect={bundleEffect}
                  nameplate={context === "server" ? bundleStack.nameplate : null}
                  identity={identity}
                  playing={playing}
                  accentColor={item.accentColor}
                />
              </div>
            ) : (
              <div className="relative mx-auto w-full max-w-[340px]">
                <ProfilePopout
                  identity={identity}
                  stack={previewStack}
                  playing={playing}
                  context={context}
                  extended
                  accentColor={item.accentColor}
                />
              </div>
            )}

            {!isFramePreview &&
              context === "main" &&
              previewStack.nameplate && (
              <p className="relative mt-3 flex items-center justify-between gap-3 rounded-lg border border-white/[0.06] bg-surface/80 px-3 py-2 text-[12px] leading-4 text-muted">
                <span>Nameplate shows on Server Profile.</span>
                <button
                  type="button"
                  onClick={() => onContextChange("server")}
                  className="shrink-0 rounded font-medium text-[#c9cdfb] transition hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blurple/70"
                >
                  Switch
                </button>
              </p>
            )}
          </div>

          {/* Preview identity */}
          <section className="mt-5" aria-labelledby="identity-heading">
            <div className="flex items-center justify-between gap-2">
              <h3
                id="identity-heading"
                className="text-[12px] font-semibold uppercase tracking-[0.06em] text-muted"
              >
                Preview identity
              </h3>
              {!isDefaultIdentity(identity) && (
                <button
                  type="button"
                  onClick={handleResetPreview}
                  className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[11.5px] font-medium text-muted transition hover:bg-white/[0.05] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blurple/70"
                >
                  <ResetIcon className="h-3 w-3" />
                  Reset preview
                </button>
              )}
            </div>

            <div className="mt-2.5 rounded-xl border border-white/[0.07] bg-[#1a1b1e] p-3.5">
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block">
                  <span className="flex items-center justify-between gap-2 text-[11px] font-medium text-muted">
                    <span>Display name</span>
                    <span className="tabular-nums text-subtle">
                      {identity.displayName.length}/32
                    </span>
                  </span>
                  <input
                    type="text"
                    value={identity.displayName}
                    onChange={(event) =>
                      handleFieldChange("displayName", event.target.value)
                    }
                    maxLength={32}
                    placeholder={DEFAULT_IDENTITY.displayName}
                    autoComplete="off"
                    spellCheck={false}
                    className="mt-1.5 h-9 w-full rounded-lg border border-white/[0.08] bg-[#111214] px-3 text-[13px] text-ink outline-none transition placeholder:text-subtle focus:border-blurple/60 focus:ring-2 focus:ring-blurple/20"
                  />
                </label>

                <label className="block">
                  <span className="flex items-center justify-between gap-2 text-[11px] font-medium text-muted">
                    <span>Username</span>
                    <span className="tabular-nums text-subtle">
                      {identity.username.length}/24
                    </span>
                  </span>
                  <span className="relative mt-1.5 block">
                    <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[13px] text-muted">
                      @
                    </span>
                    <input
                      type="text"
                      value={identity.username}
                      onChange={(event) =>
                        handleFieldChange("username", event.target.value)
                      }
                      maxLength={24}
                      placeholder={DEFAULT_IDENTITY.username}
                      autoComplete="off"
                      spellCheck={false}
                      className="h-9 w-full rounded-lg border border-white/[0.08] bg-[#111214] pl-7 pr-3 text-[13px] text-ink outline-none transition placeholder:text-subtle focus:border-blurple/60 focus:ring-2 focus:ring-blurple/20"
                    />
                  </span>
                </label>
              </div>

              <label className="mt-3 block">
                <span className="flex items-center justify-between gap-2 text-[11px] font-medium text-muted">
                  <span>Bio</span>
                  <span className="tabular-nums text-subtle">
                    {identity.bio.length}/140
                  </span>
                </span>
                <textarea
                  value={identity.bio}
                  onChange={(event) =>
                    handleFieldChange("bio", event.target.value)
                  }
                  rows={3}
                  maxLength={140}
                  placeholder={DEFAULT_IDENTITY.bio}
                  spellCheck={false}
                  className="nice-scrollbar mt-1.5 w-full resize-none rounded-lg border border-white/[0.08] bg-[#111214] px-3 py-2 text-[13px] leading-relaxed text-ink outline-none transition placeholder:text-subtle focus:border-blurple/60 focus:ring-2 focus:ring-blurple/20"
                />
              </label>

              <div className="mt-3.5 border-t border-white/[0.06] pt-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-muted">
                    Avatar
                  </span>
                  <div
                    role="group"
                    aria-label="Avatar mode"
                    className="inline-flex rounded-lg border border-white/[0.07] bg-[#111214] p-0.5"
                  >
                    {AVATAR_MODES.map((mode) => {
                      const selected = identity.avatarMode === mode.id;
                      return (
                        <button
                          key={mode.id}
                          type="button"
                          onClick={() => {
                            onIdentityChange({
                              ...identity,
                              avatarMode: mode.id,
                            });
                            setAvatarError(null);
                          }}
                          aria-pressed={selected}
                          title={mode.description}
                          className={clsx(
                            "inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[12px] font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blurple/70",
                            selected
                              ? "bg-raised text-white shadow-sm"
                              : "text-muted hover:text-white",
                          )}
                        >
                          {mode.id !== "custom" && (
                            <span
                              className="h-2.5 w-2.5 rounded-full border border-white/15"
                              style={{
                                backgroundColor:
                                  NEUTRAL_AVATAR_COLORS[mode.id].background,
                              }}
                              aria-hidden="true"
                            />
                          )}
                          {mode.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {identity.avatarMode === "custom" && (
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/[0.08] bg-white/[0.03] px-3 text-[12px] font-medium text-[#dbdee1] transition hover:border-white/[0.16] hover:bg-white/[0.06] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blurple/70"
                    >
                      <UploadIcon className="h-3.5 w-3.5" />
                      {identity.customAvatarUrl ? "Replace image" : "Upload image"}
                    </button>
                    {identity.customAvatarUrl && (
                      <button
                        type="button"
                        onClick={handleRemoveCustom}
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[12px] font-medium text-muted transition hover:bg-white/[0.05] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blurple/70"
                      >
                        <CloseIcon className="h-3 w-3" />
                        Remove
                      </button>
                    )}
                    <span className="text-[11px] text-subtle">
                      PNG, JPG, WebP or GIF · 2 MB max
                    </span>
                    {customAvatarName &&
                      !avatarError &&
                      identity.customAvatarUrl && (
                        <span className="w-full truncate text-[11px] text-muted">
                          Loaded: {customAvatarName}
                        </span>
                      )}
                  </div>
                )}

                {identity.avatarMode === "custom" &&
                  !identity.customAvatarUrl &&
                  !avatarError && (
                    <p className="mt-2 text-[11px] leading-relaxed text-subtle">
                      No custom image yet — the preview uses the dark placeholder
                      avatar until you upload one.
                    </p>
                  )}

                {identity.avatarMode !== "custom" &&
                  identity.customAvatarUrl && (
                    <p className="mt-2 text-[11px] leading-relaxed text-subtle">
                      Custom avatar saved. Choose Custom to use it.
                    </p>
                  )}

                {avatarError && (
                  <p role="alert" className="mt-2 text-[12px] text-[#f58a8a]">
                    {avatarError}
                  </p>
                )}

                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  className="sr-only"
                  tabIndex={-1}
                  onChange={handleAvatarFile}
                  aria-label="Upload custom avatar image"
                />
              </div>
            </div>
          </section>

          {/* Item details */}
          <section
            className="mt-5 rounded-2xl border border-white/[0.07] bg-[#1a1b1e] p-4"
            aria-labelledby="details-heading"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.07] bg-white/[0.04] px-2 py-0.5 text-[11px] font-medium leading-4 text-[#dbdee1]">
                <span
                  className="h-1.5 w-1.5 shrink-0 rounded-full"
                  style={{ backgroundColor: item.accentColor }}
                  aria-hidden="true"
                />
                {item.categoryLabel}
              </span>
              <span className="truncate text-[11px] text-muted">
                {item.collection}
              </span>
            </div>

            <h3
              id="details-heading"
              className="mt-3 text-[18px] font-semibold leading-tight tracking-[-0.02em] text-white"
            >
              {item.name}
            </h3>
            <p className="mt-2 text-[13px] leading-relaxed text-[#b5bac1]">
              {item.description}
            </p>

            {item.bundleItems.length > 0 && (
              <div className="mt-3.5 border-t border-white/[0.06] pt-3.5">
                <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-muted">
                  Included in this bundle
                </div>
                <ul className="mt-2 space-y-2">
                  {item.bundleItems.map((piece, index) => (
                    <li
                      key={`${piece.skuId}-${index}`}
                      className="flex items-start gap-2"
                    >
                      <span
                        className="mt-[5px] h-1.5 w-1.5 shrink-0 rounded-full"
                        style={{
                          backgroundColor: BUNDLE_ROLE_COLORS[piece.role],
                        }}
                        aria-hidden="true"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block text-[12.5px] leading-5 text-[#dbdee1]">
                          {piece.name}
                        </span>
                        <span className="block text-[11px] leading-4 text-muted">
                          {BUNDLE_ROLE_LABELS[piece.role]}
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <dl className="mt-3.5 grid grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-4 gap-y-2.5 border-t border-white/[0.06] pt-3.5 text-[12px]">
              <dt className="text-muted">SKU ID</dt>
              <dd className="break-all text-right font-mono text-[11px] leading-4 text-[#dbdee1]">
                {item.skuId}
              </dd>
              <dt className="text-muted">Price</dt>
              <dd className="text-right">
                <span className="text-[13px] font-semibold tabular-nums text-white">
                  {item.price.display}
                </span>
                {showOfficialStrike && (
                  <span
                    className="ml-2 text-[11px] tabular-nums text-muted line-through decoration-[#6d6f78]"
                    title={`Official Discord price: ${item.price.officialDisplay}`}
                  >
                    {item.price.officialDisplay}
                  </span>
                )}
              </dd>
              <dt className="text-muted">Price source</dt>
              <dd className="text-right text-[#dbdee1]">
                {priceSourceNote(item)}
              </dd>
            </dl>
          </section>
        </div>

        {/* Sticky checkout footer */}
        <div className="shrink-0 border-t border-white/[0.07] bg-surface px-5 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3.5">
          <div className="mb-2.5 select-all break-words rounded-lg border border-white/[0.06] bg-[#1a1b1e] px-3 py-2 font-mono text-[10.5px] leading-relaxed text-muted">
            {orderLine}
          </div>
          <button
            type="button"
            onClick={() => onBuy(item)}
            disabled={!payableWithLtc}
            title={
              payableWithLtc
                ? `Buy ${item.name} with Litecoin`
                : item.price.currency === "ORBS"
                  ? "Priced in Orbs — LTC checkout isn't available for this item."
                  : "No payable USD price set yet."
            }
            className="gold-button inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl px-5 text-[14px] font-bold transition active:translate-y-px focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/70 focus-visible:ring-offset-2 focus-visible:ring-offset-surface disabled:cursor-not-allowed disabled:opacity-45"
          >
            Buy with LTC
            <span className="rounded-md bg-black/15 px-1.5 py-0.5 text-[12px] font-bold tabular-nums">
              {item.price.display}
            </span>
          </button>
          {!payableWithLtc && (
            <p className="mt-2 text-center text-[11.5px] leading-relaxed text-muted">
              {item.price.currency === "ORBS"
                ? "This collectible is priced in Orbs, so LTC checkout isn't available."
                : "This collectible has no payable USD price yet."}
            </p>
          )}
          <CopyButton
            text={orderLine}
            label="Copy Order"
            copiedLabel="Copied"
            variant="outline"
            className="mt-2 !h-10 w-full"
            ariaLabel={`Copy order line for ${item.name}`}
          />
        </div>
      </aside>
    </div>
  );
}
