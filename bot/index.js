import "dotenv/config";
import {
  Client,
  Events,
  GatewayIntentBits,
  MessageFlags,
} from "discord.js";

const BOT_TOKEN = process.env.DISCORD_BOT_TOKEN?.trim();
const ADMIN_KEY = process.env.ADMIN_API_KEY?.trim();
const API_BASE = (process.env.SHOP_API_URL ?? "http://localhost:3000")
  .trim()
  .replace(/\/+$/, "");

if (!BOT_TOKEN) {
  console.error("Missing DISCORD_BOT_TOKEN. Fill it in .env before starting the bot.");
  process.exit(1);
}
if (!ADMIN_KEY) {
  console.error("Missing ADMIN_API_KEY. The bot needs it to call the admin API.");
  process.exit(1);
}

const REQUEST_TIMEOUT_MS = 30_000;
const MAX_CENTS = 100_000_000;

const usd = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

function formatUsd(cents) {
  return usd.format(cents / 100);
}

function dollarsToCents(value, fieldName) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw new Error(`${fieldName} must be a non-negative dollar amount.`);
  }
  const cents = Math.round(value * 100);
  if (!Number.isSafeInteger(cents) || cents > MAX_CENTS) {
    throw new Error(`${fieldName} is out of range.`);
  }
  return cents;
}

class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

async function apiRequest(path, { method = "GET", body } = {}) {
  let response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      method,
      headers: {
        "x-admin-api-key": ADMIN_KEY,
        ...(body !== undefined ? { "content-type": "application/json" } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    throw new ApiError(
      `Could not reach the shop API at ${API_BASE}. Is the site running?`,
      0,
    );
  }

  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (!response.ok) {
    const detailText =
      payload?.details && typeof payload.details === "object"
        ? Object.values(payload.details).join(" ")
        : "";
    const message = [payload?.error ?? `Request failed with HTTP ${response.status}.`, detailText]
      .filter(Boolean)
      .join(" ");
    throw new ApiError(message, response.status);
  }

  return payload ?? {};
}

async function handleSetPrice(interaction) {
  const official = interaction.options.getNumber("official", true);
  const custom = interaction.options.getNumber("custom", true);
  const labelInput = interaction.options.getString("label");
  const label = labelInput && labelInput.trim().length > 0 ? labelInput.trim() : null;

  const officialPriceCents = dollarsToCents(official, "official");
  const customPriceCents = dollarsToCents(custom, "custom");

  const { rule } = await apiRequest("/api/admin/price-rules", {
    method: "PATCH",
    body: { officialPriceCents, customPriceCents, label },
  });

  await interaction.reply({
    flags: MessageFlags.Ephemeral,
    content: `Price tier updated: ${rule.officialDisplay} → ${rule.customDisplay} (${rule.label ? "custom label" : "USD"}). Matching items now show the new price.`,
  });
}

async function handleOverrideItem(interaction) {
  const sku = interaction.options.getString("sku", true).trim();
  const clear = interaction.options.getBoolean("clear") ?? false;
  const priceInput = interaction.options.getNumber("price", true);

  const encodedSku = encodeURIComponent(sku);
  const customPriceOverrideCents = clear
    ? null
    : dollarsToCents(priceInput, "price");

  const { item } = await apiRequest(`/api/admin/items/${encodedSku}`, {
    method: "PATCH",
    body: { customPriceOverrideCents },
  });

  await interaction.reply({
    flags: MessageFlags.Ephemeral,
    content: clear
      ? `Override cleared for ${item.name} (${item.skuId}). Resolved price is now ${item.price.display} from the ${item.price.source} source.`
      : `Override set for ${item.name} (${item.skuId}): ${item.price.display} (official ${item.price.officialDisplay}).`,
  });
}

async function handleToggleHidden(interaction) {
  const sku = interaction.options.getString("sku", true).trim();
  const encodedSku = encodeURIComponent(sku);

  const { item: current } = await apiRequest(`/api/admin/items/${encodedSku}`);
  const nextHidden = !current.isHidden;

  const { item } = await apiRequest(`/api/admin/items/${encodedSku}`, {
    method: "PATCH",
    body: { isHidden: nextHidden },
  });

  await interaction.reply({
    flags: MessageFlags.Ephemeral,
    content: item.isHidden
      ? `${item.name} (${item.skuId}) is now hidden from the storefront.`
      : `${item.name} (${item.skuId}) is now visible in the storefront.`,
  });
}

async function handleSyncShop(interaction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const result = await apiRequest("/api/admin/sync", { method: "POST" });
  const skippedNote =
    typeof result.skipped === "number" && result.skipped > 0
      ? ` ${result.skipped} entry(ies) skipped.`
      : "";
  await interaction.editReply({
    content: `Shop sync complete: ${result.added} added, ${result.updated} updated, ${result.total} total.${skippedNote} Synced at ${result.syncedAt}.`,
  });
}

const HANDLERS = new Map([
  ["setprice", handleSetPrice],
  ["overrideitem", handleOverrideItem],
  ["togglehidden", handleToggleHidden],
  ["syncshop", handleSyncShop],
]);

const client = new Client({ intents: [GatewayIntentBits.Guilds] });

client.once(Events.ClientReady, (readyClient) => {
  console.log(`Decor Vault admin bot online as ${readyClient.user.tag}. API: ${API_BASE}`);
});

client.on(Events.InteractionCreate, async (interaction) => {
  if (!interaction.isChatInputCommand()) return;
  const handler = HANDLERS.get(interaction.commandName);
  if (!handler) return;

  try {
    await handler(interaction);
  } catch (error) {
    const message =
      error instanceof ApiError
        ? error.message
        : "Something went wrong while running that command.";
    if (!(error instanceof ApiError)) {
      console.error(`[bot] /${interaction.commandName} failed`, error);
    }
    const reply = { flags: MessageFlags.Ephemeral, content: message };
    try {
      if (interaction.deferred || interaction.replied) {
        await interaction.editReply({ content: message });
      } else {
        await interaction.reply(reply);
      }
    } catch (replyError) {
      console.error("[bot] could not deliver error reply", replyError);
    }
  }
});

client.on(Events.Error, (error) => {
  console.error("[bot] gateway error", error);
});

async function shutdown(signal) {
  console.log(`Received ${signal}, shutting down the bot…`);
  try {
    await client.destroy();
  } finally {
    process.exit(0);
  }
}

process.once("SIGINT", () => void shutdown("SIGINT"));
process.once("SIGTERM", () => void shutdown("SIGTERM"));

client.login(BOT_TOKEN).catch((error) => {
  console.error("Could not log in to Discord. Check DISCORD_BOT_TOKEN.", error);
  process.exit(1);
});
