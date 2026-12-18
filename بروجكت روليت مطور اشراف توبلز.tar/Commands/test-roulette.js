'use strict';

const { PermissionFlagsBits } = require('discord.js');
const { Games, KickedPlayers, AllPlayers, persistGame, cleanUpGame } = require('../utils/gameState.js');
const { setTestInventory } = require('../utils/shop.js');
const { getServerSettings } = require('../utils/database.js');
const { disabledComponents } = require('../utils/buttonUtils.js');

const ACTIVE_FAKE_PLAYERS = 12;
const DEAD_FAKE_PLAYERS = 5;
const TEST_DURATION_MS = 20 * 60 * 1000;

function fakeId(index) {
  const discordEpoch = 1420070400000n;
  const timestamp = BigInt(Date.now()) - discordEpoch;
  return ((timestamp << 22n) | BigInt(index + 1)).toString();
}

function makeFakePlayer(index, avatar) {
  const user = fakeId(index);
  return {
    user,
    buttonNumber: String(index + 1),
    username: `لاعب تجريبي ${index + 1}`,
    avatar,
    color: '#5865F2',
    kills: 0,
    deaths: 0,
    testFake: true,
  };
}

module.exports = {
  name: 'تجربة',
  aliases: ['test-roulette', 'روليت-تجربة'],

  async execute(message) {
    if (!message.guildId || !message.guild) return message.reply('هذا الأمر يعمل داخل السيرفر فقط.');
    if (Games.has(message.guildId)) return message.reply('هناك لعبة روليت نشطة بالفعل في هذا السيرفر.');

    const settings = getServerSettings(message.guildId);
    const isAdmin = message.member?.permissions?.has(PermissionFlagsBits.Administrator);
    const isAllowedRole = settings.allowedRoleId && message.member?.roles?.cache?.has(settings.allowedRoleId);
    if (!isAdmin && !isAllowedRole) return message.reply('هذا الأمر مخصص للإدارة أو للرتبة المسموح لها ببدء الروليت.');

    const avatar = message.author.displayAvatarURL({ size: 256, extension: 'png' });
    const tester = {
      user: message.author.id,
      buttonNumber: '1',
      username: String(message.member.displayName || message.author.username).slice(0, 60),
      avatar,
      color: message.member.displayHexColor || '#5865F2',
      kills: 0,
      deaths: 0,
    };
    const activeFakes = Array.from({ length: ACTIVE_FAKE_PLAYERS }, (_, i) => makeFakePlayer(i + 1, avatar));
    const deadFakes = Array.from({ length: DEAD_FAKE_PLAYERS }, (_, i) => makeFakePlayer(i + ACTIVE_FAKE_PLAYERS + 1, avatar));
    const players = [tester, ...activeFakes];
    const allPlayers = new Map([...players, ...deadFakes].map(player => [player.user, player]));

    const game = {
      guildId: message.guildId,
      channelId: message.channel.id,
      channel: message.channel,
      messageId: null,
      choiceMessageId: null,
      players,
      phase: 'running',
      roundNumber: 0,
      roundId: 0,
      winner: null,
      choiceLocked: false,
      paused: false,
      pausedAt: null,
      pauseState: null,
      pagination: { page: 0, totalPages: 1, buttons: [] },
      timers: { lobby: null, round: null, choice: null, testCleanup: null },
      testMode: true,
      testTurnUserId: message.author.id,
    };

    Games.set(message.guildId, game);
    KickedPlayers.set(message.guildId, { players: deadFakes });
    AllPlayers.set(message.guildId, allPlayers);
    setTestInventory(message.guildId, {
      [message.author.id]: { double_kick: 5, revive: 5, hack: 5, protection: 2, counter: 2 },
      // Defensive prompts for fake targets are simulated in the test caller's DM.
      [activeFakes[0].user]: { protection: 1, counter: 1 },
      [activeFakes[1].user]: { protection: 1 },
    });
    persistGame(game);

    await message.channel.send(
      `🧪 بدأت جلسة روليت تجريبية مؤقتة لـ <@${message.author.id}>. فيها ${ACTIVE_FAKE_PLAYERS} لاعبًا وهميًا، و${DEAD_FAKE_PLAYERS} مطرودين لتجربة الإنعاش. أُضيفت أدوات تجريبية مؤقتة إلى حقيبتك دون تغيير مشترياتك أو نقاطك.`
    );

    game.timers.testCleanup = setTimeout(async () => {
      if (Games.get(game.guildId) !== game) return;
      if (game.choiceMessageId) {
        const choice = await game.channel.messages.fetch(game.choiceMessageId).catch(() => null);
        if (choice) await choice.edit({ components: disabledComponents(choice.components) }).catch(() => {});
      }
      await game.channel.send('انتهت جلسة الروليت التجريبية تلقائيًا.').catch(() => {});
      cleanUpGame(game.guildId);
    }, TEST_DURATION_MS);

    try {
      const { startGame } = require('../utils/gameLogic.js');
      await startGame(game, true);
    } catch (error) {
      cleanUpGame(message.guildId);
      await message.channel.send(`تعذر بدء جلسة التجربة: ${error.message}`).catch(() => {});
    }
    return game;
  },
};
