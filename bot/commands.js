import { PermissionFlagsBits, SlashCommandBuilder } from "discord.js";

/**
 * Single source of truth for every slash command. `register-commands.js`
 * publishes these definitions and `index.js` implements the handlers.
 * All commands are admin-only by default (Manage Server permission).
 */
export const commandBuilders = [
  new SlashCommandBuilder()
    .setName("setprice")
    .setDescription("Map an official Discord price tier to your custom price.")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addNumberOption((option) =>
      option
        .setName("official")
        .setDescription("Official Discord price in USD (e.g. 4.99)")
        .setRequired(true)
        .setMinValue(0.01)
        .setMaxValue(1000000),
    )
    .addNumberOption((option) =>
      option
        .setName("custom")
        .setDescription("Your custom price in USD (e.g. 2.50)")
        .setRequired(true)
        .setMinValue(0)
        .setMaxValue(1000000),
    )
    .addStringOption((option) =>
      option
        .setName("label")
        .setDescription("Optional display label, e.g. NPR 350. Leave empty for USD.")
        .setRequired(false)
        .setMaxLength(40),
    ),

  new SlashCommandBuilder()
    .setName("overrideitem")
    .setDescription("Set or clear a custom price override on one item by SKU.")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addStringOption((option) =>
      option
        .setName("sku")
        .setDescription("Item SKU, e.g. 1579627916692693103")
        .setRequired(true)
        .setMaxLength(128),
    )
    .addNumberOption((option) =>
      option
        .setName("price")
        .setDescription("Override price in USD (e.g. 3.50). Required even when clear is true; ignored then.")
        .setRequired(true)
        .setMinValue(0)
        .setMaxValue(1000000),
    )
    .addBooleanOption((option) =>
      option
        .setName("clear")
        .setDescription("Set to true to remove the override and fall back to the tier map.")
        .setRequired(false),
    ),

  new SlashCommandBuilder()
    .setName("togglehidden")
    .setDescription("Hide or restore an item in the storefront.")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addStringOption((option) =>
      option
        .setName("sku")
        .setDescription("Item SKU, e.g. 1488244383466651909")
        .setRequired(true)
        .setMaxLength(128),
    ),

  new SlashCommandBuilder()
    .setName("syncshop")
    .setDescription("Run the shop sync worker now and report added/updated counts.")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),
];

export const commandDefinitions = commandBuilders.map((builder) =>
  builder.toJSON(),
);
