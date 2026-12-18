const { PermissionFlagsBits } = require('discord.js');
const { Games, cleanUpGame } = require('../utils/gameState.js');
const { getServerSettings } = require('../utils/database.js');

module.exports = {
  name: 'توقيف',
  aliases: ['pause', 'ايقاف', 'إيقاف'],
  async execute(message) {
    const settings = getServerSettings(message.guildId);
    const isAdmin = message.member?.permissions.has(PermissionFlagsBits.Administrator);
    const isAllowedRole = settings.allowedRoleId && message.member?.roles?.cache?.has(settings.allowedRoleId);
    // Only Admin or the configured "Streamer" role can use +توقيف.
    // Anyone else gets silently ignored — no reply, no reaction at all.
    if (!isAdmin && !isAllowedRole) return;

    const game = Games.get(message.guildId);
    if (!game) return message.reply('لا توجد لعبة نشطة حاليًا.');
    if (game.paused) return message.reply('اللعبة متوقفة بالفعل.');

    game.paused = true;
    game.phase = 'stopped';
    if (game.timers) {
      for (const key of Object.keys(game.timers)) {
        if (game.timers[key]) clearTimeout(game.timers[key]);
      }
    }

    if (game.timers?.countdown) clearInterval(game.timers.countdown);
    // Hide roulette buttons then clear the game so a new roulette can start.
    try {
      const msg = await game.channel.messages.fetch(game.messageId);
      await msg.edit({ components: [] });
    } catch (_) {}
    cleanUpGame(message.guildId);
    return message.reply(`تم توقيف الروليت بواسطة <@${message.author.id}>`);
  },
};
