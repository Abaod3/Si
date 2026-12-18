const { PermissionFlagsBits } = require('discord.js');
const { Games } = require('../utils/gameState.js');
const { resumeGame } = require('../utils/pause.js');
const { getServerSettings } = require('../utils/database.js');

module.exports = {
  name: 'استمرار',
  aliases: ['resume'],
  async execute(message) {
    const settings = getServerSettings(message.guildId);
    const isAdmin = message.member?.permissions.has(PermissionFlagsBits.Administrator);
    const isAllowedRole = settings.allowedRoleId && message.member?.roles?.cache?.has(settings.allowedRoleId);
    if (!isAdmin && !isAllowedRole) return;

    const game = Games.get(message.guildId);
    if (!game) return message.reply('لا توجد لعبة معلقة حاليًا.');
    if (!game.paused) return message.reply('لا توجد لعبة متوقفة حاليًا.');

    const ok = await resumeGame(game);
    return message.reply(ok ? '▶️ تم استكمال اللعبة.' : '❌ تعذر استكمال اللعبة.');
  },
};
