const { Games, KickedPlayers, AllPlayers, loadPersistedGames, persistGame } = require('./gameState.js');
const { paginateButtons, disabledComponents } = require('./buttonUtils.js');
const { buildKickButtons, startGame, scheduleNextRound, expireChoice } = require('./gameLogic.js');
const { editLobby } = require('../utils/rouletteService.js');

function hydrateGame(record, guild, channel) {
  const saved = record.game || {};
  const game = {
    ...saved,
    guild,
    channel,
    channelId: channel.id,
    timers: { lobby: null, round: null, choice: null },
    pagination: saved.pagination || { page: 0, totalPages: 1, buttons: [] },
  };

  // Never restore executable timer handles or stale function values from disk.
  game.timers = { lobby: null, round: null, choice: null };
  game.updateLobby = countdown => editLobby(game, countdown);

  if (game.phase === 'choice' && game.winner?.id) {
    const buttons = buildKickButtons(
      (game.players || []).filter(player => player.user !== game.winner.id),
      game.roundId
    );
    const paged = paginateButtons(buttons, 'kick', game.pagination.page || 0, !!game.choiceLocked || !!game.paused);
    game.pagination = {
      page: paged.page,
      totalPages: paged.totalPages,
      buttons,
    };
  }

  return game;
}

function scheduleLobby(game) {
  const remaining = Math.max(0, (game.lobbyEndsAt || Date.now()) - Date.now());
  if (remaining <= 0) {
    game.phase = 'running';
    persistGame(game);
    return startGame(game, true).catch(console.error);
  }
  game.timers.round = setTimeout(async () => {
    const live = Games.get(game.guildId);
    if (!live || live !== game || live.paused || live.phase !== 'lobby') return;
    live.timers.round = null;
    live.phase = 'running';
    persistGame(live);
    await editLobby(live, live.lobbyEndsAt);
    await startGame(live, true).catch(console.error);
  }, remaining);
}

function scheduleChoice(game) {
  if (game.pendingDefense) return;
  const remaining = Math.max(0, (game.winner?.until || Date.now()) - Date.now());
  if (remaining <= 0) return expireChoice(game.guildId, game.roundId).catch(console.error);
  game.timers.choice = setTimeout(() => {
    expireChoice(game.guildId, game.roundId).catch(console.error);
  }, remaining);
}

function scheduleTransition(game) {
  const remaining = Math.max(0, (game.nextRoundAt || Date.now()) - Date.now());
  scheduleNextRound(game, remaining);
}


async function restoreAllGames(client) {
  const saved = loadPersistedGames();
  const records = Object.values(saved || {});

  for (const record of records) {
    const guildId = record?.game?.guildId;
    if (!guildId) continue;

    if (record.game.testMode) {
      try {
        const guild = await client.guilds.fetch(guildId);
        const channel = await guild.channels.fetch(record.game.channelId);
        if (channel?.isTextBased()) {
          if (record.game.choiceMessageId) {
            const oldChoice = await channel.messages.fetch(record.game.choiceMessageId).catch(() => null);
            if (oldChoice) await oldChoice.edit({ components: disabledComponents(oldChoice.components) }).catch(() => {});
          }
          await channel.send('تم إنهاء جلسة الروليت التجريبية بعد إعادة تشغيل البوت.').catch(() => {});
        }
      } catch (_) {}
      require('./gameState.js').removePersistedGame(guildId);
      require('./shop.js').clearTestInventory(guildId);
      continue;
    }

    try {
      const guild = await client.guilds.fetch(guildId);
      const channelId = record.game.channelId;
      const channel = await guild.channels.fetch(channelId);
      if (!channel || !channel.isTextBased()) throw new Error('القناة المحفوظة غير متاحة.');

      const game = hydrateGame(record, guild, channel);
      Games.set(guildId, game);

      KickedPlayers.set(guildId, { players: record.kickedPlayers || [] });
      const all = new Map();
      for (const player of game.players || []) all.set(player.user, player);
      for (const player of record.kickedPlayers || []) all.set(player.user, player);
      AllPlayers.set(guildId, all);

      // Rebuild the current Discord message buttons after restart. The message
      // itself survives a bot restart, but the in-memory component builders do not.
      if (game.phase === 'choice' && game.choiceMessageId && game.winner?.id) {
        const message = await channel.messages.fetch(game.choiceMessageId).catch(() => null);
        if (message) {
          const { buildChoiceRows } = require('./pause.js');
          await message.edit({ components: buildChoiceRows(game, !!game.choiceLocked || !!game.paused) }).catch(() => {});
        }
      }

      // A paused game stays paused and can be resumed with -استمرار.
      if (game.paused) {
        persistGame(game);
        continue;
      }

      if (game.phase === 'lobby') scheduleLobby(game);
      else if (game.phase === 'choice') scheduleChoice(game);
      else if (game.phase === 'transition') scheduleTransition(game);
      else if (game.phase === 'spinning') {
        // pendingWinnerId is persisted before the wheel is generated.
        // Resume exactly that pending round instead of selecting another winner.
        await startGame(game, false, true);
      } else if (game.phase === 'running') {
        await startGame(game, true);
      } else if (game.phase === 'finished') {
        // A finished state should not block future games.
        const { removePersistedGame } = require('./gameState.js');
        removePersistedGame(guildId);
        Games.delete(guildId);
      }
    } catch (error) {
      console.error(`Failed to restore roulette game ${guildId}: ${error.stack || error.message}`);
      // Keep the persisted record so a transient Discord/API failure can be retried
      // on the next restart rather than silently losing the game.
      Games.delete(guildId);
    }
  }
}

module.exports = { restoreAllGames, hydrateGame };
