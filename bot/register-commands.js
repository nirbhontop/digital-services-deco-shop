import "dotenv/config";
import { REST, Routes } from "discord.js";
import { commandDefinitions } from "./commands.js";

const token = process.env.DISCORD_BOT_TOKEN?.trim();
const clientId = process.env.DISCORD_CLIENT_ID?.trim();
const guildId = process.env.DISCORD_GUILD_ID?.trim();

if (!token || !clientId) {
  console.error(
    "Missing DISCORD_BOT_TOKEN or DISCORD_CLIENT_ID. Fill them in .env before registering commands.",
  );
  process.exit(1);
}

const rest = new REST({ version: "10" }).setToken(token);
const route = guildId
  ? Routes.applicationGuildCommands(clientId, guildId)
  : Routes.applicationCommands(clientId);

try {
  const data = await rest.put(route, { body: commandDefinitions });
  const scope = guildId ? `guild ${guildId}` : "globally";
  console.log(
    `Registered ${Array.isArray(data) ? data.length : commandDefinitions.length} slash command(s) ${scope}.`,
  );
} catch (error) {
  console.error("Failed to register slash commands:", error);
  process.exitCode = 1;
}
