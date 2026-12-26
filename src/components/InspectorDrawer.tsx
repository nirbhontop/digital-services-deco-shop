"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
} from "react";
import clsx from "clsx";
import type { ShopCategory } from "@/lib/constants";
import { formatOrderLine } from "@/lib/pricing";
import {
  AVATAR_MODES,
  BUNDLE_ROLE_COLORS,
  BUNDLE_ROLE_LABELS,
  DEFAULT_IDENTITY,
  NEUTRAL_AVATAR_COLORS,
  pieceFromShopItem,
  type ProfileContext,
  type ProfileIdentity,
  type ProfileStack,
  type ProfileStackKey,
} from "@/lib/preview";
import type { ShopItemDTO } from "@/lib/types";
import { AssetThumb } from "./AssetMedia";
import { CopyButton } from "./CopyButton";
import { ProfilePopout } from "./ProfilePopout";
import {
  CheckIcon,
  ChevronDownIcon,
  CloseIcon,
  PauseIcon,
  PlayIcon,
  ResetIcon,
  SlidersIcon,
  UploadIcon,
} from "./icons";

interface InspectorDrawerProps {
  item: ShopItemDTO;
  items: readonly ShopItemDTO[];
  identity: ProfileIdentity;
  stack: ProfileStack;
  context: ProfileContext;
  playing: boolean;
  onClose: () => void;
  onIdentityChange: (next: ProfileIdentity) => void;
  onStackChange: (next: ProfileStack) => void;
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

const SLOT_CONFIG: readonly {
  key: ProfileStackKey;
  label: string;
  category: ShopCategory;
  pickerTitle: string;
  fit: "cover" | "contain";
}[] = [
  {
    key: "decoration",
    label: "Avatar decoration",
    category: "AVATAR_DECORATION",
    pickerTitle: "Avatar decorations",
    fit: "contain",
  },
  {
    key: "banner",
    label: "Banner",
    category: "BANNER",
    pickerTitle: "Banners",
    fit: "cover",
  },
  {
    key: "effect",
    label: "Profile effect",
    category: "PROFILE_EFFECT",
    pickerTitle: "Profile effects",
    fit: "contain",
  },
  {
    key: "nameplate",
    label: "Nameplate",
    category: "NAMEPLATE",
    pickerTitle: "Nameplates",
    fit: "cover",
  },
  {
    key: "frame",
    label: "Profile frame",
    category: "PROFILE_FRAME",
    pickerTitle: "Profile frames",
    fit: "contain",
  },
];

function SlotGlyph({
  slot,
  className,
}: {
  slot: ProfileStackKey;
  className?: string;
}) {
  const props = {
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.8,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    className,
    "aria-hidden": true as const,
  };
  switch (slot) {
    case "decoration":
      return (
        <svg {...props}>
          <path d="m12 3 1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3Z" />
          <path d="m18.5 15 .8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8.8-2.2Z" />
        </svg>
      );
    case "banner":
      return (
        <svg {...props}>
          <rect x="3" y="5" width="18" height="14" rx="2.5" />
          <circle cx="8.5" cy="10" r="1.3" />
          <path d="m4 17 5-4.5 4 3.5 2.5-2.5L20 17" />
        </svg>
      );
    case "effect":
      return (
        <svg {...props}>
          <path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1" />
          <circle cx="12" cy="12" r="3.2" />
        </svg>
      );
    case "nameplate":
      return (
        <svg {...props}>
          <rect x="3" y="7" width="18" height="10" rx="2.5" />
          <path d="M7 10.5h5M7 13.5h8" />
        </svg>
      );
    case "frame":
      return (
        <svg {...props}>
          <rect x="3.5" y="3.5" width="17" height="17" rx="2.5" />
          <rect x="8" y="8" width="8" height="8" rx="1.2" />
          <path d="M3.5 8.5V6A2.5 2.5 0 0 1 6 3.5h2.5M15.5 20.5H18a2.5 2.5 0 0 0 2.5-2.5v-2.5" />
        </svg>
      );
  }
}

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
  items,
  identity,
  stack,
  context,
  playing,
  onClose,
  onIdentityChange,
  onStackChange,
  onContextChange,
  onPlayingChange,
  onBuy,
}: InspectorDrawerProps) {
  const [openSlot, setOpenSlot] = useState<ProfileStackKey | null>(null);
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

  const handlePick = useCallback(
    (slot: ProfileStackKey, nextItem: ShopItemDTO | null) => {
      onStackChange({
        ...stack,
        [slot]: nextItem ? pieceFromShopItem(nextItem) : null,
      });
      if (slot === "nameplate" && nextItem) {
        onContextChange("server");
      }
    },
    [onContextChange, onStackChange, stack],
  );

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
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blurple/15 text-[#c9cdfb]">
              <SlidersIcon className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2
                  id="inspector-title"
                  className="truncate text-[15px] font-semibold leading-5 text-white"
                >
                  Profile Customizer
                </h2>
                {item.isNew && (
                  <span className="inline-flex shrink-0 items-center rounded-[4px] bg-blurple px-1.5 py-0.5 text-[9px] font-bold uppercase leading-none tracking-[0.06em] text-white">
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
            <div className="relative mx-auto w-full max-w-[340px]">
              <ProfilePopout
                identity={identity}
                stack={stack}
                playing={playing}
                context={context}
                extended
                accentColor={item.accentColor}
              />
            </div>

            {context === "main" && stack.nameplate && (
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

          {/* Equipped stack */}
          <section className="mt-5" aria-labelledby="stack-heading">
            <div className="flex items-baseline justify-between gap-2">
              <h3
                id="stack-heading"
                className="text-[12px] font-semibold uppercase tracking-[0.06em] text-muted"
              >
                Equipped stack
              </h3>
              <span className="text-[11px] text-subtle">
                Mix and match real collectibles
              </span>
            </div>

            <div className="mt-2.5 space-y-2">
              {SLOT_CONFIG.map((slot) => {
                const piece = stack[slot.key];
                const isOpen = openSlot === slot.key;
                const options = items.filter(
                  (candidate) => candidate.category === slot.category,
                );
                const pickerId = `slot-picker-${slot.key}`;

                return (
                  <div
                    key={slot.key}
                    className="overflow-hidden rounded-xl border border-white/[0.07] bg-[#1a1b1e]"
                  >
                    <div className="flex items-center gap-1 p-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          setOpenSlot(isOpen ? null : slot.key)
                        }
                        aria-expanded={isOpen}
                        aria-controls={pickerId}
                        className="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg p-1.5 text-left transition hover:bg-white/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blurple/70"
                      >
                        <span className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-white/[0.06] bg-[#232428] text-muted">
                          {piece?.assetUrl ? (
                            <AssetThumb
                              src={piece.assetUrl}
                              alt=""
                              fit={slot.fit}
                              className={
                                slot.fit === "contain" ? "p-0.5" : undefined
                              }
                            />
                          ) : (
                            <SlotGlyph
                              slot={slot.key}
                              className="h-5 w-5"
                            />
                          )}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block text-[10.5px] font-semibold uppercase leading-4 tracking-[0.07em] text-muted">
                            {slot.label}
                          </span>
                          <span
                            className={clsx(
                              "block truncate text-[13px] font-medium leading-5",
                              piece ? "text-ink" : "text-subtle",
                            )}
                          >
                            {piece ? piece.name : "None"}
                          </span>
                        </span>
                        <ChevronDownIcon
                          className={clsx(
                            "h-4 w-4 shrink-0 text-muted transition-transform",
                            isOpen && "rotate-180",
                          )}
                        />
                      </button>

                      {piece && (
                        <button
                          type="button"
                          onClick={() => handlePick(slot.key, null)}
                          aria-label={`Remove ${slot.label.toLowerCase()}`}
                          title={`Remove ${slot.label.toLowerCase()}`}
                          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted transition hover:bg-white/[0.06] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blurple/70"
                        >
                          <CloseIcon className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>

                    {isOpen && (
                      <div
                        id={pickerId}
                        className="border-t border-white/[0.06] bg-surface/60 p-2.5"
                      >
                        <div className="mb-2 flex items-center justify-between gap-2 px-0.5">
                          <span className="text-[11px] font-medium text-muted">
                            Choose {slot.pickerTitle.toLowerCase()}
                          </span>
                          <span className="text-[11px] tabular-nums text-subtle">
                            {options.length}{" "}
                            {options.length === 1 ? "item" : "items"}
                          </span>
                        </div>

                        <div className="nice-scrollbar -mr-1.5 max-h-[300px] overflow-y-auto pr-1.5">
                          <div className="grid grid-cols-2 gap-2">
                            <button
                              type="button"
                              onClick={() => handlePick(slot.key, null)}
                              aria-pressed={!piece}
                              className={clsx(
                                "flex items-center gap-2 rounded-lg border p-1.5 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blurple/70",
                                !piece
                                  ? "border-blurple bg-blurple/10"
                                  : "border-white/[0.06] bg-[#232428] hover:border-white/[0.14] hover:bg-raised",
                              )}
                            >
                              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-dashed border-white/[0.12] text-muted">
                                <CloseIcon className="h-3.5 w-3.5" />
                              </span>
                              <span className="text-[12px] font-medium text-ink">
                                None
                              </span>
                            </button>

                            {options.map((candidate) => {
                              const selected = piece?.skuId === candidate.skuId;
                              return (
                                <button
                                  key={candidate.skuId}
                                  type="button"
                                  onClick={() => handlePick(slot.key, candidate)}
                                  aria-pressed={selected}
                                  className={clsx(
                                    "flex min-w-0 items-center gap-2 rounded-lg border p-1.5 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blurple/70",
                                    selected
                                      ? "border-blurple bg-blurple/10"
                                      : "border-white/[0.06] bg-[#232428] hover:border-white/[0.14] hover:bg-raised",
                                  )}
                                >
                                  <span className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-md border border-white/[0.05] bg-stage">
                                    <AssetThumb
                                      src={candidate.assetUrl}
                                      alt=""
                                      fit={slot.fit}
                                      className={
                                        slot.fit === "contain"
                                          ? "p-1"
                                          : undefined
                                      }
                                    />
                                  </span>
                                  <span className="min-w-0 flex-1">
                                    <span
                                      className="block truncate text-[12px] font-medium leading-4 text-ink"
                                      title={candidate.name}
                                    >
                                      {candidate.name}
                                    </span>
                                    <span className="mt-0.5 block text-[11px] leading-4 tabular-nums text-muted">
                                      {candidate.price.display}
                                    </span>
                                  </span>
                                  {selected && (
                                    <CheckIcon className="mr-0.5 h-3.5 w-3.5 shrink-0 text-[#c9cdfb]" />
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>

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
            className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-blurple px-5 text-[14px] font-semibold text-white transition hover:bg-blurple-hover active:translate-y-px focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blurple/70 focus-visible:ring-offset-2 focus-visible:ring-offset-surface disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:bg-blurple"
          >
            Buy with LTC
            <span className="rounded bg-black/20 px-1.5 py-0.5 text-[12px] font-semibold tabular-nums">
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
