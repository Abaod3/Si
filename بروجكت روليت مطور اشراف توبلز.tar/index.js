require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { Client, IntentsBitField, REST, Routes } = require('discord.js');
const config = require('./config.json');
const logger = require('./utils/logger.js');
const { getServerSettings, connectDB } = require('./utils/database.js');
const { handleButtonInteraction } = require('./handlers/buttonInteractions.js');
const { SHOP_SELECT_ID, handleShopSelect } = require('./utils/shop.js');
const { restoreAllGames } = require('./utils/restoreGames.js');

if (!process.env.DISCORD_TOKEN) {
  console.error('❌ DISCORD_TOKEN غير موجود في ملف .env');
  process.exit(1);
}

const client = new Client({ intents: [
  IntentsBitField.Flags.Guilds,
  IntentsBitField.Flags.GuildMembers,
  IntentsBitField.Flags.GuildMessages,
  IntentsBitField.Flags.MessageContent
] });

function loadTextCommands() {
  const collection = new Map();
  const dir = path.join(__dirname, 'Commands');
  for (const file of fs.readdirSync(dir).filter(f => f.endsWith('.js'))) {
    const command = require(path.join(dir, file));
    if (!command?.name || typeof command.execute !== 'function') continue;
    if (collection.has(command.name.toLowerCase())) throw new Error(`Duplicate text command: ${command.name}`);
    collection.set(command.name.toLowerCase(), command);
    for (const alias of command.aliases || []) {
      const key = String(alias).toLowerCase();
      if (collection.has(key)) throw new Error(`Duplicate text command alias: ${alias}`);
      collection.set(key, command);
    }
  }
  return collection;
}

function loadSlashCommands() {
  const commands = new Map();
  const dir = path.join(__dirname, 'SlashCommands');
  for (const file of fs.readdirSync(dir).filter(f => f.endsWith('.js'))) {
    const command = require(path.join(dir, file));
    if (!command?.data?.name || typeof command.execute !== 'function') continue;
    if (commands.has(command.data.name)) throw new Error(`Duplicate slash command: ${command.data.name}`);
    commands.set(command.data.name, command);
  }
  return commands;
}

const textCommands = loadTextCommands();
const slashCommands = loadSlashCommands();

process.on('unhandledRejection', error => logger.error(`Unhandled promise rejection: ${error?.stack || error}`));
process.on('uncaughtException', error => logger.error(`Uncaught exception: ${error?.stack || error}`));

client.once('ready', async () => {
  try {
    const rest = new REST({ version: '10' }).setToken(process.env.DISCORD_TOKEN);
    const body = [...slashCommands.values()].map(command => command.data.toJSON());

    // Register Slash Commands globally only. Do NOT register them per guild.
    // Clear legacy guild commands once so commands from older builds cannot
    // appear duplicated beside the global command set.
    for (const guild of client.guilds.cache.values()) {
      try {
        await rest.put(Routes.applicationGuildCommands(client.user.id, guild.id), { body: [] });
        console.log(`🧹 تم تنظيف أوامر Slash القديمة من السيرفر: ${guild.name}`);
      } catch (guildError) {
        logger.error(`تعذر تنظيف أوامر Slash القديمة من ${guild.id}: ${guildError?.stack || guildError}`);
      }
    }

    const data = await rest.put(Routes.applicationCommands(client.user.id), { body });
    console.log(`✅ تم تسجيل ${data.length} أمر Slash بشكل عام (Global) فقط:`);
    console.log(`   ${data.map(command => '/' + command.name).join(', ')}`);
  } catch (error) {
    logger.error(`Error refreshing commands: ${error.stack || error}`);
  }
  console.log(`✅ Bot is ready! ${client.user.tag}`);
  console.log('🎲 Roulette initialized - local JSON storage - up to 400 players (default 200)');
  try {
    const { ensureCustomEmojis } = require('./utils/emojiUploader.js');
    await ensureCustomEmojis(client.user.id, process.env.DISCORD_TOKEN);
  } catch (error) {
    console.log(`❌ خطأ عام أثناء رفع إيموجيات الروليت: ${error?.stack || error}`);
  }
  await restoreAllGames(client);
});

client.on('messageCreate', async message => {
  if (message.author.bot || !message.guildId) return;

  try {
    const settings = getServerSettings(message.guildId);
    const prefix = String(settings.prefix || config.prefix || '-');
    if (!message.content.startsWith(prefix)) return;

    const input = message.content.slice(prefix.length).trim();
    if (!input) return;

    const parts = input.split(/\s+/);
    const name = parts.shift().toLowerCase();
    const command = textCommands.get(name);
    if (!command) return;

    // All text-command permissions, game-state checks, and behavior live in
    // Commands/*.js. index.js is only responsible for loading and dispatching.
    await command.execute(message, parts);
  } catch (error) {
    logger.error(`Error handling message command: ${error?.stack || error}`);
    await message.reply('حدث خطأ أثناء معالجة الأمر.').catch(() => {});
  }
});

client.on('interactionCreate', async interaction => {
  try {
    if (interaction.isChatInputCommand()) {
      const command = slashCommands.get(interaction.commandName);
      if (command) return await command.execute(interaction);
      return;
    }
    if (interaction.isButton()) {
      return await handleButtonInteraction(interaction);
    }
    if (interaction.isStringSelectMenu() && interaction.customId === SHOP_SELECT_ID) {
      return await handleShopSelect(interaction);
    }
    if (interaction.isStringSelectMenu() && interaction.customId.startsWith('tool_select_')) {
      return await require('./handlers/itemActions.js').handleToolSelect(interaction);
    }
  } catch (error) {
    logger.error(`Error handling interaction: ${error?.stack || error}`);
    if (!interaction.replied && !interaction.deferred) {
      await interaction.reply({ content: 'حدث خطأ أثناء معالجة التفاعل.', ephemeral: true }).catch(() => {});
    }
  }
});

connectDB().then(() => client.login(process.env.DISCORD_TOKEN)).catch(error => {
  logger.error(`Failed to initialize local storage: ${error.stack || error}`);
  client.login(process.env.DISCORD_TOKEN);
});
