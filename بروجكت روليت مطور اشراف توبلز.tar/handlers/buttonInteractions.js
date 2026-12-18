const { handleJoinGame, handleLeaveGame } = require('../utils/playerActions.js');
const { Games, loadPersistedGames, persistGame } = require('../utils/gameState.js');
const { handleKickPlayer, handleAutoKick, handleWithdrawal, handlePagination } = require('./kickActions.js');
const logger = require('../utils/logger.js');
const { PermissionFlagsBits } = require('discord.js');
const { pauseGame, stopGamePermanently } = require('../utils/pause.js');
const { getServerSettings } = require('../utils/database.js');
const { handleShopButton, handleBagButton } = require('../utils/shop.js');

async function ensurePersistedGameLoaded(interaction, requestedGuildId = interaction.guildId) {
  if (!requestedGuildId || Games.has(requestedGuildId)) return Games.get(requestedGuildId) || null;
  const saved = loadPersistedGames();
  const record = saved?.[requestedGuildId];
  if (!record?.game) return null;

  try {
    const guild = interaction.guild || await interaction.client.guilds.fetch(requestedGuildId);
    const channel = await guild.channels.fetch(record.game.channelId);
    if (!channel || !channel.isTextBased()) return null;
    const { hydrateGame } = require('../utils/restoreGames.js');
    const game = hydrateGame(record, guild, channel);
    Games.set(requestedGuildId, game);
    const { KickedPlayers, AllPlayers } = require('../utils/gameState.js');
    KickedPlayers.set(requestedGuildId, { players: record.kickedPlayers || [] });
    const all = new Map();
    for (const player of game.players || []) all.set(player.user, player);
    for (const player of record.kickedPlayers || []) all.set(player.user, player);
    AllPlayers.set(requestedGuildId, all);
    persistGame(game);
    return game;
  } catch (_) {
    return null;
  }
}

async function handleButtonInteraction(interaction) {
  try {
    const id = interaction.customId;
    if (id.startsWith('defense_')) {
      const guildId = id.split('_')[2];
      await ensurePersistedGameLoaded(interaction, guildId);
      return require('./kickActions.js').handleDefenseResponse(interaction);
    }
    if (id === 'pause_temporary' || id === 'pause_permanent') {
      const settings = getServerSettings(interaction.guildId);
      const isAdmin = interaction.member?.permissions?.has(PermissionFlagsBits.Administrator);
      const isAllowedRole = settings.allowedRoleId && interaction.member?.roles?.cache?.has(settings.allowedRoleId);
      if (!isAdmin && !isAllowedRole) return;
      await ensurePersistedGameLoaded(interaction);
      const game = Games.get(interaction.guildId);
      if (!game) return interaction.update({ content: 'لا توجد لعبة نشطة حاليًا.', components: [] });
      if (id === 'pause_permanent') {
        game.stoppedBy = interaction.user.id;
        await interaction.update({ content: 'جارٍ إيقاف اللعبة نهائيًا...', components: [] });
        return stopGamePermanently(game);
      }
      const ok = await pauseGame(game);
      return interaction.update({ content: ok ? '⏸️ تم إيقاف اللعبة مؤقتًا. استخدم **+استمرار** لاستكمالها.' : '❌ لا يمكن إيقاف اللعبة في هذه المرحلة.', components: [] });
    }

    await ensurePersistedGameLoaded(interaction);
    const currentGame = Games.get(interaction.guildId);
    if (currentGame?.stopped) return interaction.reply({ content: '❌ عذرًا، الروليت انتهت.', ephemeral: true });
    if (id === 'join_roulette') return handleJoinGame(interaction);
    if (id === 'leave_roulette') return handleLeaveGame(interaction);
    if (id === 'shop_roulette') return handleShopButton(interaction);
    if (id === 'bag_roulette') return handleBagButton(interaction);
    if (id.startsWith('use_tool_')) return require('./itemActions.js').handleUseTool(interaction);
    if (id.startsWith('kick_')) return handleKickPlayer(interaction);
    if (id.startsWith('auto_kick_')) return handleAutoKick(interaction);
    if (id.startsWith('withdrawal_')) return handleWithdrawal(interaction);
    if (id.startsWith('paginate_kick_')) return handlePagination(interaction);
  } catch (error) {
    logger.error(`Error handling button interaction: ${error.message}`);
    if (!interaction.replied && !interaction.deferred) await interaction.reply({ content: 'حدث خطأ أثناء معالجة التفاعل.', ephemeral: true }).catch(() => {});
  }
}
module.exports = { handleButtonInteraction };
