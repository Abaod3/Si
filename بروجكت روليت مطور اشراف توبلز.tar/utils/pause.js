const { Games, persistGame } = require('./gameState.js');
const { ButtonBuilder, ButtonStyle, ActionRowBuilder } = require('discord.js');
const { disabledComponents, paginateButtons } = require('./buttonUtils.js');

function buildPauseChoiceRows() {
  return [new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('pause_temporary').setLabel('⏸️ إيقاف مؤقت').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId('pause_permanent').setLabel('⏹️ إيقاف دائم').setStyle(ButtonStyle.Danger),
  )];
}

function buildChoiceRows(game, disabled = false) {
  const paged = paginateButtons(game.pagination.buttons || [], 'kick', game.pagination.page || 0, disabled);
  const extra = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`auto_kick_${game.roundId}`).setLabel('طرد تلقائي').setStyle(ButtonStyle.Secondary).setDisabled(disabled),
    new ButtonBuilder().setCustomId(`withdrawal_${game.roundId}`).setLabel('انسحاب').setStyle(ButtonStyle.Secondary).setDisabled(disabled),
    new ButtonBuilder().setCustomId('bag_roulette').setLabel('الحقيبة').setStyle(ButtonStyle.Secondary).setDisabled(disabled)
  );
  return [...paged.rows, extra];
}

async function editChoiceMessage(game, disabled) {
  if (!game.choiceMessageId) return;
  const message = await game.channel.messages.fetch(game.choiceMessageId).catch(() => null);
  if (!message) return;
  await message.edit({ components: buildChoiceRows(game, disabled) }).catch(() => {});
}

function clearTimer(game, key) {
  if (game.timers?.[key]) {
    clearTimeout(game.timers[key]);
    game.timers[key] = null;
  }
}

async function pauseGame(game) {
  if (!game || game.paused) return false;
  if (!['lobby', 'choice', 'transition', 'spinning'].includes(game.phase)) return false;

  game.paused = true;
  game.pausedAt = Date.now();
  game.pauseState = { type: game.phase };

  if (game.phase === 'lobby') {
    game.pauseState.remaining = Math.max(0, (game.lobbyEndsAt || Date.now()) - Date.now());
    clearTimer(game, 'round');
    if (game.messageId) {
      const message = await game.channel.messages.fetch(game.messageId).catch(() => null);
      if (message) await message.edit({ components: disabledComponents(message.components) }).catch(() => {});
    }
  } else if (game.phase === 'choice') {
    game.pauseState.remaining = Math.max(0, (game.winner?.until || Date.now()) - Date.now());
    clearTimer(game, 'choice');
    await editChoiceMessage(game, true);
  } else if (game.phase === 'transition') {
    game.pauseState.remaining = Math.max(0, (game.nextRoundAt || Date.now()) - Date.now());
    clearTimer(game, 'round');
  } else if (game.phase === 'spinning') {
    game.pauseState.remaining = 0;
    // The round is deterministic after pendingWinnerId is stored, so resume can safely redraw it.
  }

  Games.set(game.guildId, game);
  persistGame(game);
  return true;
}

async function resumeGame(game) {
  if (!game || !game.paused) return false;
  const pause = game.pauseState || {};
  game.paused = false;
  game.pausedAt = null;
  game.pauseState = null;
  Games.set(game.guildId, game);
  persistGame(game);

  if (pause.type === 'lobby') {
    const remaining = Math.max(0, pause.remaining || 0);
    game.lobbyEndsAt = Date.now() + remaining;
    const { editLobby } = require('../utils/rouletteService.js');
    await editLobby(game, game.lobbyEndsAt);
    const { startGame } = require('./gameLogic.js');
    game.timers.round = setTimeout(async () => {
      const current = Games.get(game.guildId);
      if (!current || current !== game || current.paused || current.phase !== 'lobby') return;
      current.phase = 'running';
      persistGame(current);
      await editLobby(current, current.lobbyEndsAt);
      await startGame(current, true);
    }, remaining);
  } else if (pause.type === 'choice') {
    const remaining = Math.max(0, pause.remaining || 0);
    if (!game.winner) return true;
    game.winner.until = Date.now() + remaining;
    game.timers.choice = setTimeout(() => {
      const { expireChoice } = require('./gameLogic.js');
      expireChoice(game.guildId, game.roundId).catch(() => {});
    }, remaining);
    await editChoiceMessage(game, false);
    persistGame(game);
  } else if (pause.type === 'transition') {
    const remaining = Math.max(0, Number(pause.remaining) || 0);
    const { scheduleNextRound } = require('./gameLogic.js');
    scheduleNextRound(game, remaining);
  } else if (pause.type === 'spinning') {
    const { startGame } = require('./gameLogic.js');
    await startGame(game, false, true);
  }

  return true;
}

async function stopGamePermanently(game) {
  if (!game) return false;
  game.stopped = true;
  if (game.timers) Object.keys(game.timers).forEach(key => clearTimer(game, key));
  const { cleanUpGame } = require('./gameState.js');
  await game.channel.send(`تم إيقاف لعبة الروليت بواسطة <@${game.stoppedBy || game.channel.client.user.id}>`).catch(() => {});
  cleanUpGame(game.guildId);
  return true;
}

async function togglePause(game) {
  return game.paused ? resumeGame(game) : pauseGame(game);
}

module.exports = { pauseGame, resumeGame, togglePause, stopGamePermanently, buildPauseChoiceRows, buildChoiceRows };
