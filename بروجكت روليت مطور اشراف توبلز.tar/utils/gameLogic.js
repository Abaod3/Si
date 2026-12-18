const { ButtonBuilder, ButtonStyle, ActionRowBuilder, AttachmentBuilder } = require('discord.js');
const { createWheel } = require('../wheel.js');
const { paginateButtons, disabledComponents } = require('./buttonUtils.js');
const { Games, KickedPlayers, AllPlayers, cleanUpGame, persistGame } = require('./gameState.js');
const { getServerSettings } = require('./database.js');
const { awardWinPoint } = require('./shop.js');

const discordTimestamp = ms => `<t:${Math.floor(ms / 1000)}:R>`;

function clearGameTimer(game, key) {
  if (game?.timers?.[key]) {
    clearTimeout(game.timers[key]);
    game.timers[key] = null;
  }
}

function buildKickButtons(players, roundId) {
  return players.map((player, index) => new ButtonBuilder()
    .setCustomId(`kick_${roundId}_${player.user}`)
    .setLabel(`${index + 1}. ${player.username}`.slice(0, 80))
    .setStyle(ButtonStyle.Secondary));
}

async function sendChoiceMessage(game, winner, image, chooseTimeout) {
  const kickable = game.players.filter(p => p.user !== winner.user);
  const buttons = buildKickButtons(kickable, game.roundId);
  const paged = paginateButtons(buttons, 'kick', 0);
  const actionRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`auto_kick_${game.roundId}`).setLabel('طرد تلقائي').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`withdrawal_${game.roundId}`).setLabel('انسحاب').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('bag_roulette').setLabel('الحقيبة').setStyle(ButtonStyle.Secondary),
  );

  const message = await game.channel.send({
    content: `**${winner.username} - <@${winner.user}>**\n⏰ لديك ${discordTimestamp(Date.now() + chooseTimeout * 1000)} لاختيار لاعب للطرد.`,
    files: [new AttachmentBuilder(image, { name: 'wheel.png' })],
    components: [...paged.rows, actionRow],
  });

  game.choiceMessageId = message.id;
  game.pagination = { page: 0, totalPages: paged.totalPages, buttons };
  persistGame(game);
  return message;
}

function scheduleNextRound(game, delayMs = null) {
  const current = Games.get(game.guildId);
  if (!current || current !== game || current.phase === 'finished' || current.paused) return false;

  const settings = getServerSettings(game.guildId);
  const delay = Math.max(0, Number.isFinite(delayMs) ? delayMs : settings.timeBetweenRounds * 1000);

  clearGameTimer(game, 'round');
  game.phase = 'transition';
  game.nextRoundAt = Date.now() + delay;
  game.choiceLocked = true;
  game.winner = null;
  persistGame(game);

  const runAt = game.nextRoundAt;
  game.timers.round = setTimeout(() => {
    const live = Games.get(game.guildId);
    if (!live || live !== game || live.paused || live.phase !== 'transition' || live.nextRoundAt !== runAt) return;

    live.timers.round = null;
    live.nextRoundAt = null;
    live.phase = 'running';
    live.choiceLocked = false;
    persistGame(live);

    // Start the next round directly. Do NOT call the transition scheduler again.
    beginRound(live, false).catch(error => console.error(`Failed to start next roulette round: ${error.stack || error.message}`));
  }, delay);

  persistGame(game);
  return true;
}

async function expireChoice(guildId, roundId) {
  const game = Games.get(guildId);
  if (!game || game.roundId !== Number(roundId) || game.phase !== 'choice' || game.choiceLocked || game.paused) return false;

  const winnerId = game.winner?.id;
  if (!winnerId) return false;

  game.choiceLocked = true;
  clearGameTimer(game, 'choice');
  persistGame(game);

  if (game.choiceMessageId) {
    const message = await game.channel.messages.fetch(game.choiceMessageId).catch(() => null);
    if (message) await message.edit({ components: disabledComponents(message.components) }).catch(() => {});
  }

  const index = game.players.findIndex(p => p.user === winnerId);
  if (index === -1) return false;

  const kicked = game.players[index];
  game.players.splice(index, 1);
  kicked.deaths = Number(kicked.deaths || 0) + 1;
  if (!KickedPlayers.has(guildId)) KickedPlayers.set(guildId, { players: [] });
  KickedPlayers.get(guildId).players.push(kicked);
  AllPlayers.get(guildId)?.set(kicked.user, kicked);
  game.winner = null;
  game.pendingWinnerId = null;
  persistGame(game);

  if (game.players.length <= 1) {
    if (game.players.length === 1) {
      const last = game.players[0];
      game.phase = 'finished';
      persistGame(game);
      awardWinPoint(guildId, last.user);
      await game.channel.send(`👑 **<@${last.user}> هو الفائز!**`);
    }
    cleanUpGame(guildId);
    return true;
  }

  await game.channel.send(`💣 | تم طرد <@${winnerId}> تلقائيًا (السبب: عدم اختيار لاعب خلال الوقت المحدد)، ستبدأ الجولة التالية قريبًا...`);
  scheduleNextRound(game);
  return true;
}

async function beginRound(game, resumingSpin = false) {
  const guildId = game.guildId;
  const current = Games.get(guildId);
  if (!current || current !== game || current.phase === 'finished' || current.paused) return false;

  clearGameTimer(current, 'round');
  clearGameTimer(current, 'choice');

  if (current.players.length === 0) {
    await current.channel.send('🛑 تم توقيف روليت بسبب عدم وجود لاعبين.');
    cleanUpGame(guildId);
    return false;
  }

  if (current.players.length === 1) {
    const last = current.players[0];
    current.phase = 'finished';
    persistGame(current);
    awardWinPoint(guildId, last.user);
    await current.channel.send(`👑 **<@${last.user}> هو الفائز!**`);
    cleanUpGame(guildId);
    return true;
  }

  if (!resumingSpin) {
    current.roundNumber = Number(current.roundNumber || 0) + 1;
    current.roundId = Number(current.roundId || 0) + 1;
    const hackedTestWinnerIndex = current.testMode
      ? current.players.findIndex(player => Number(player.skipNextTurn || 0) > 0)
      : -1;
    const testWinnerIndex = current.testMode
      ? (hackedTestWinnerIndex >= 0
        ? hackedTestWinnerIndex
        : current.players.findIndex(player => player.user === current.testTurnUserId))
      : -1;
    const selectedIndex = testWinnerIndex >= 0
      ? testWinnerIndex
      : Math.floor(Math.random() * current.players.length);
    current.pendingWinnerId = current.players[selectedIndex].user;
  } else if (!current.pendingWinnerId) {
    // A legacy/incomplete save cannot safely resume the exact winner.
    // Select one once and persist it before rendering the wheel.
    const selectedIndex = Math.floor(Math.random() * current.players.length);
    current.pendingWinnerId = current.players[selectedIndex].user;
  }

  current.phase = 'spinning';
  current.choiceLocked = true;
  persistGame(current);

  const winnerIndex = current.players.findIndex(p => p.user === current.pendingWinnerId);
  if (winnerIndex < 0) {
    current.pendingWinnerId = null;
    persistGame(current);
    return beginRound(current, false);
  }

  const winner = current.players[winnerIndex];
  if (Number(winner.skipNextTurn || 0) > 0) {
    winner.skipNextTurn = Number(winner.skipNextTurn) - 1;
    current.winner = null;
    current.pendingWinnerId = null;
    current.phase = 'running';
    persistGame(current);
    await current.channel.send(`⚙️ تم تعطيل دور <@${winner.user}> بهذه الجولة، وستبدأ جولة جديدة قريبًا.`);
    scheduleNextRound(current);
    return true;
  }
  let image;
  try {
    const options = current.players.map(player => ({ user: player, label: player.username }));
    image = await createWheel(options, winner.avatar, current.roundNumber, winnerIndex);
  } catch (error) {
    // Keep pendingWinnerId persisted. A restart can retry the same round.
    persistGame(current);
    throw error;
  }

  if (Games.get(guildId) !== current || current.paused) return false;

  current.pendingWinnerId = null;

  if (current.players.length === 2) {
    current.phase = 'finished';
    current.choiceLocked = true;
    persistGame(current);
    awardWinPoint(guildId, winner.user);
    await current.channel.send({
      content: `👑 **<@${winner.user}> الفائز!**\n\n🏆 هذه هي الجولة الأخيرة، واللاعب المختار هو الفائز.`,
      files: [new AttachmentBuilder(image, { name: 'wheel.png' })]
    });
    cleanUpGame(guildId);
    return true;
  }

  const settings = getServerSettings(guildId);
  const choiceEndsAt = Date.now() + settings.chooseTimeout * 1000;
  current.winner = { id: winner.user, until: choiceEndsAt, roundId: current.roundId };
  current.phase = 'choice';
  current.choiceLocked = false;
  current.choiceMessageId = null;
  current.pagination = { page: 0, totalPages: 1, buttons: [] };
  persistGame(current);

  await sendChoiceMessage(current, winner, image, settings.chooseTimeout);

  // The message is now saved; start the timer only after the choice state is durable.
  clearGameTimer(current, 'choice');
  const expectedRoundId = current.roundId;
  const delay = Math.max(0, choiceEndsAt - Date.now());
  current.timers.choice = setTimeout(() => {
    expireChoice(guildId, expectedRoundId).catch(error => console.error(`Failed to expire roulette choice: ${error.stack || error.message}`));
  }, delay);
  persistGame(current);
  return true;
}

async function startGame(game, initial = false, resumingSpin = false) {
  const current = Games.get(game.guildId);
  if (!current || current !== game || current.phase === 'finished' || current.paused) return false;

  const settings = getServerSettings(game.guildId);
  if (initial && current.players.length < settings.minPlayers) {
    await current.channel.send(`❌ تم إلغاء اللعبة: يلزم ${settings.minPlayers} لاعبين على الأقل.`);
    cleanUpGame(game.guildId);
    return false;
  }

  if (current.phase === 'choice' && !resumingSpin) return false;

  if (current.phase === 'transition' && !resumingSpin) {
    const remaining = Math.max(0, (current.nextRoundAt || Date.now()) - Date.now());
    return scheduleNextRound(current, remaining);
  }

  if (current.phase === 'spinning' || resumingSpin) {
    return beginRound(current, true);
  }

  // running is the only normal entry point for a new round.
  current.phase = 'running';
  return beginRound(current, false);
}

module.exports = { startGame, beginRound, scheduleNextRound, buildKickButtons, expireChoice, discordTimestamp };
