const { Games, AllPlayers, persistGame } = require('./gameState.js');
const { getServerSettings } = require('./database.js');
async function handleJoinGame(interaction) {
  const guildId = interaction.guildId; const game = Games.get(guildId);
  if (!game || game.phase !== 'lobby') return interaction.reply({ content: 'لا توجد لعبة في مرحلة الانضمام حاليًا.', ephemeral: true });
  const settings = getServerSettings(guildId);
  if (game.players.length >= settings.maxPlayers) return interaction.reply({ content: `اللعبة ممتلئة (${settings.maxPlayers}/${settings.maxPlayers}).`, ephemeral: true });
  if (game.players.some(p => p.user === interaction.user.id)) return interaction.reply({ content: 'أنت مشارك بالفعل!', ephemeral: true });
  const member = await interaction.guild.members.fetch(interaction.user.id);
  const used = new Set(game.players.map(p => Number(p.buttonNumber))); let number = 1; while (used.has(number)) number++;
  const player = { user: interaction.user.id, buttonNumber: String(number), username: member.displayName.slice(0, 60), avatar: interaction.user.displayAvatarURL({ size: 256, extension: 'png' }), color: member.displayHexColor || '#5865F2', kills: 0, deaths: 0 };
  game.players.push(player); persistGame(game); AllPlayers.get(guildId).set(player.user, player); Games.set(guildId, game); await game.updateLobby?.();
  const numberEmoji = number >= 1 && number <= 10 ? ['0️⃣','1️⃣','2️⃣','3️⃣','4️⃣','5️⃣','6️⃣','7️⃣','8️⃣','9️⃣'][number] : String(number);
  return interaction.reply({ content: `تم تسجيل دخولك! رقمك هو ${numberEmoji}`, ephemeral: true });
}
async function handleLeaveGame(interaction) {
  const guildId = interaction.guildId; const game = Games.get(guildId);
  if (!game || game.phase !== 'lobby') return interaction.reply({ content: 'لا يمكنك المغادرة الآن.', ephemeral: true });
  const index = game.players.findIndex(p => p.user === interaction.user.id);
  if (index === -1) return interaction.reply({ content: 'أنت لم تنضم إلى اللعبة بعد.', ephemeral: true });
  game.players.splice(index, 1); persistGame(game); AllPlayers.get(guildId)?.delete(interaction.user.id); Games.set(guildId, game); await game.updateLobby?.();
  return interaction.reply({ content: 'تم خروجك من اللعبة', ephemeral: true });
}
module.exports = { handleJoinGame, handleLeaveGame };
