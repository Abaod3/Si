const { Games, KickedPlayers, AllPlayers, persistGame, cleanUpGame } = require('../utils/gameState.js');
const { scheduleNextRound, expireChoice } = require('../utils/gameLogic.js');
const { paginateButtons, disabledComponents } = require('../utils/buttonUtils.js');
const { awardWinPoint, getToolCount, consumeTool } = require('../utils/shop.js');
const { ButtonBuilder, ButtonStyle, ActionRowBuilder } = require('discord.js');

function validateTurn(interaction, expectedRoundId) {
  const game = Games.get(interaction.guildId);
  if (!game || game.phase !== 'choice' || !game.winner) return { error: 'لا توجد جولة اختيار نشطة حاليًا.' };
  if (game.paused) return { error: 'الجولة متوقفة مؤقتًا.' };
  if (expectedRoundId && Number(expectedRoundId) !== Number(game.roundId)) return { error: 'هذا الزر تابع لجولة قديمة.' };
  if (game.choiceLocked) return { error: 'تم تنفيذ إجراء هذه الجولة بالفعل.' };
  if (interaction.user.id !== game.winner.id) return { error: 'عذرًا، ليس دورك.' };
  if (Date.now() >= game.winner.until) return { error: 'لقد انتهى وقت اختيارك.' };
  return { game };
}

function choiceRows(game, disabled = false) {
  const paged = paginateButtons(game.pagination.buttons || [], 'kick', game.pagination.page || 0, disabled);
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`auto_kick_${game.roundId}`).setLabel('طرد عشوائي').setStyle(ButtonStyle.Secondary).setDisabled(disabled),
    new ButtonBuilder().setCustomId(`withdrawal_${game.roundId}`).setLabel('انسحاب').setStyle(ButtonStyle.Secondary).setDisabled(disabled),
    new ButtonBuilder().setCustomId('bag_roulette').setLabel('الحقيبة').setStyle(ButtonStyle.Secondary).setDisabled(disabled),
  );
  return [...paged.rows, row];
}

async function lockChoiceMessage(interaction, game) {
  game.choiceLocked = true;
  if (game.timers?.choice) {
    clearTimeout(game.timers.choice);
    game.timers.choice = null;
  }
  persistGame(game);

  if (interaction.message?.id === game.choiceMessageId && !interaction.deferred && !interaction.replied) {
    await interaction.update({ components: disabledComponents(interaction.message.components) });
    return true;
  }

  const message = await game.channel.messages.fetch(game.choiceMessageId).catch(() => null);
  if (message) await message.edit({ components: choiceRows(game, true) }).catch(() => {});
  return false;
}

function removePlayer(game, targetId, killerId = null) {
  const index = game.players.findIndex(p => p.user === targetId);
  if (index < 0) return null;
  const [target] = game.players.splice(index, 1);
  target.deaths = Number(target.deaths || 0) + 1;
  if (killerId && killerId !== targetId) {
    const killer = game.players.find(p => p.user === killerId) || AllPlayers.get(game.guildId)?.get(killerId);
    if (killer) killer.kills = Number(killer.kills || 0) + 1;
  }
  if (!KickedPlayers.has(game.guildId)) KickedPlayers.set(game.guildId, { players: [] });
  KickedPlayers.get(game.guildId).players.push(target);
  AllPlayers.get(game.guildId)?.set(target.user, target);
  return target;
}

async function endAfterAction(game, message, removedIds = [], killerId = null) {
  const removed = [];
  for (const id of removedIds) {
    const player = removePlayer(game, id, killerId);
    if (player) removed.push(player);
  }
  game.winner = null;
  game.pendingWinnerId = null;
  game.pendingDefense = null;
  game.pendingDefenseRemaining = null;
  game.pendingItemAction = null;
  game.choiceLocked = true;
  persistGame(game);

  const removedMentions = removed.map(p => `<@${p.user}>`).join('، ');
  if (message) await game.channel.send(message.replace('{players}', removedMentions || 'لم يتم طرد أي لاعب.')).catch(() => {});

  if (game.players.length <= 1) {
    if (game.players.length === 1) {
      const last = game.players[0];
      game.phase = 'finished';
      persistGame(game);
      awardWinPoint(game.guildId, last.user);
      await game.channel.send(`👑 **<@${last.user}> هو الفائز!**`).catch(() => {});
    }
    cleanUpGame(game.guildId);
    return;
  }
  scheduleNextRound(game);
}

async function resumeChoice(game, notice) {
  if (Games.get(game.guildId) !== game || game.phase !== 'choice' || !game.winner) return;
  if (game.timers?.choice) clearTimeout(game.timers.choice);
  game.pendingDefense = null;
  game.choiceLocked = false;
  const remaining = Math.max(5000, Number(game.pendingDefenseRemaining || 0));
  delete game.pendingDefenseRemaining;
  game.winner.until = Date.now() + remaining;
  const message = await game.channel.messages.fetch(game.choiceMessageId).catch(() => null);
  if (message) await message.edit({ components: choiceRows(game, false) }).catch(() => {});
  game.timers.choice = setTimeout(() => {
    expireChoice(game.guildId, game.roundId).catch(error => console.error(error));
  }, remaining);
  persistGame(game);
  if (notice) await game.channel.send(notice).catch(() => {});
}

async function askTargetDefense(game, targetId, actorId, source, client) {
  const hasProtection = getToolCount(game.guildId, targetId, 'protection') > 0;
  const hasCounter = getToolCount(game.guildId, targetId, 'counter') > 0;
  if (!hasProtection && !hasCounter) return false;

  const targetPlayer = game.players.find(player => player.user === targetId);
  const simulated = !!(game.testMode && targetPlayer?.testFake);
  const remainingMs = Math.max(5000, Number(game.winner?.until || Date.now()) - Date.now());
  game.pendingDefense = { targetId, actorId, source, roundId: game.roundId, remainingMs, simulated };
  game.pendingDefenseRemaining = remainingMs;
  persistGame(game);

  const row = new ActionRowBuilder();
  if (hasProtection) row.addComponents(new ButtonBuilder()
    .setCustomId(`defense_protection_${game.guildId}_${game.roundId}_${targetId}_${actorId}`)
    .setLabel('استخدم الحماية').setStyle(ButtonStyle.Secondary));
  if (hasCounter) row.addComponents(new ButtonBuilder()
    .setCustomId(`defense_counter_${game.guildId}_${game.roundId}_${targetId}_${actorId}`)
    .setLabel('استخدم الهجمة المرتدة').setStyle(ButtonStyle.Secondary));
  row.addComponents(new ButtonBuilder()
    .setCustomId(`defense_pass_${game.guildId}_${game.roundId}_${targetId}_${actorId}`)
    .setLabel('لا').setStyle(ButtonStyle.Secondary));

  const recipientId = simulated ? actorId : targetId;
  const user = await client.users.fetch(recipientId).catch(() => null);
  const dm = user && await user.send({
    content: simulated
      ? `🧪 محاكاة دفاع اللاعب الوهمي <@${targetId}>: اختر كيف يرد على استهدافك.`
      : `<@${targetId}> تم استهدافك في الروليت. هل تريد استخدام إحدى أدواتك؟`,
    components: [row],
  }).catch(() => null);

  if (!dm) {
    game.pendingDefense = null;
    if (hasProtection && consumeTool(game.guildId, targetId, 'protection')) {
      if (source === 'double') game.pendingItemAction?.protectedIds.push(targetId);
      else {
        await resumeChoice(game, `🛡️ تعذّر إرسال رسالة خاصة إلى <@${targetId}>، فتم تفعيل حمايته تلقائيًا.`);
        return 'protected';
      }
      await game.channel.send(`🛡️ تعذّر إرسال رسالة خاصة إلى <@${targetId}>، فتم تفعيل حمايته تلقائيًا.`).catch(() => {});
      return 'protected';
    }
    // If the target has closed DMs, continue the kick rather than blocking the round.
    return 'none';
  }
  return 'pending';
}

async function finishChoice(interaction, targetId, mode) {
  const game = Games.get(interaction.guildId);
  if (!game || game.choiceLocked || game.phase !== 'choice' || !game.winner) return;
  const winnerId = game.winner.id;
  if (mode !== 'withdrawal') {
    const target = game.players.find(p => p.user === targetId);
    if (!target || target.user === winnerId) return interaction.reply({ content: 'هذا اللاعب غير صالح.', ephemeral: true });
  }

  await lockChoiceMessage(interaction, game);
  if (mode === 'withdrawal') {
    game.players = game.players.filter(p => p.user !== winnerId);
    AllPlayers.get(game.guildId)?.delete(winnerId);
    game.winner = null;
    game.pendingWinnerId = null;
    persistGame(game);
    await interaction.followUp({ content: 'لقد انسحبت بنجاح من اللعبة.', ephemeral: true }).catch(() => {});
    if (game.players.length <= 1) {
      if (game.players.length === 1) {
        game.phase = 'finished';
        persistGame(game);
        awardWinPoint(game.guildId, game.players[0].user);
        await game.channel.send(`👑 **<@${game.players[0].user}> هو الفائز!**`);
      }
      cleanUpGame(game.guildId);
      return;
    }
    await game.channel.send(`💣 | <@${winnerId}> انسحب من اللعبة، ستبدأ الجولة التالية قريبًا...`);
    scheduleNextRound(game);
    return;
  }

  const kicked = removePlayer(game, targetId, winnerId);
  if (!kicked) return;
  game.winner = null;
  game.pendingWinnerId = null;
  persistGame(game);
  await interaction.followUp({ content: `تم طرد <@${targetId}> من اللعبة.`, ephemeral: true }).catch(() => {});
  await game.channel.send(`💣 | تم طرد <@${targetId}> من اللعبة، ستبدأ الجولة التالية قريبًا...`).catch(() => {});
  await endAfterAction(game, null);
}

async function resolveTarget(interaction, game, targetId, mode = 'manual') {
  const defense = await askTargetDefense(game, targetId, game.winner.id, 'single', interaction.client);
  if (defense === 'pending') {
    await lockChoiceMessage(interaction, game);
    await interaction.followUp({ content: `تم إرسال طلب استخدام الأداة إلى <@${targetId}>.`, ephemeral: true }).catch(() => {});
    return;
  }
  if (defense === 'protected') {
    return interaction.reply({ content: `🛡️ تم تفعيل حماية <@${targetId}>، ويمكنك اختيار إجراء آخر.`, ephemeral: true }).catch(() => {});
  }
  if (mode === 'auto') return finishChoice(interaction, targetId, 'auto');
  return finishChoice(interaction, targetId, 'manual');
}

async function handleKickPlayer(interaction) {
  const [, roundId, targetId] = interaction.customId.split('_');
  const result = validateTurn(interaction, roundId);
  if (result.error) return interaction.reply({ content: result.error, ephemeral: true });
  return resolveTarget(interaction, result.game, targetId, 'manual');
}

async function handleAutoKick(interaction) {
  const [, , roundId] = interaction.customId.split('_');
  const result = validateTurn(interaction, roundId);
  if (result.error) return interaction.reply({ content: result.error, ephemeral: true });
  const targets = result.game.players.filter(p => p.user !== result.game.winner.id);
  if (!targets.length) return interaction.reply({ content: 'لا يوجد لاعب صالح للطرد.', ephemeral: true });
  const target = targets[Math.floor(Math.random() * targets.length)];
  return resolveTarget(interaction, result.game, target.user, 'auto');
}

async function handleWithdrawal(interaction) {
  const [, roundId] = interaction.customId.split('_');
  const result = validateTurn(interaction, roundId);
  if (result.error) return interaction.reply({ content: result.error, ephemeral: true });
  return finishChoice(interaction, null, 'withdrawal');
}

async function handlePagination(interaction) {
  const parts = interaction.customId.split('_');
  const direction = parts[2];
  const pageAtClick = Number(parts[3]);
  const game = Games.get(interaction.guildId);
  if (!game || game.phase !== 'choice' || !game.winner) return interaction.reply({ content: 'لا توجد جولة اختيار نشطة.', ephemeral: true });
  if (game.paused) return interaction.reply({ content: 'الجولة متوقفة مؤقتًا.', ephemeral: true });
  if (interaction.user.id !== game.winner.id) return interaction.reply({ content: 'عذرًا، ليس دورك.', ephemeral: true });
  if (Date.now() >= game.winner.until) return interaction.reply({ content: 'لقد انتهى وقت اختيارك.', ephemeral: true });
  if (game.choiceLocked) return interaction.reply({ content: 'تم تنفيذ الإجراء بالفعل.', ephemeral: true });
  if (pageAtClick !== game.pagination.page) return interaction.reply({ content: 'هذه صفحة قديمة، استخدم أزرار الصفحة الحالية.', ephemeral: true });

  const next = direction === 'next' ? game.pagination.page + 1 : game.pagination.page - 1;
  const paged = paginateButtons(game.pagination.buttons, 'kick', next);
  game.pagination.page = paged.page;
  persistGame(game);
  await interaction.update({ components: choiceRows(game, false) });
}

async function beginDoubleKick(interaction, game, roundId) {
  const result = validateTurn(interaction, roundId);
  if (result.error) return interaction.reply({ content: result.error, ephemeral: true });
  if (!getToolCount(game.guildId, interaction.user.id, 'double_kick')) {
    return interaction.reply({ content: 'لا تملك أداة الطرد المزدوج.', ephemeral: true });
  }
  const targets = game.players.filter(p => p.user !== interaction.user.id);
  if (!targets.length) return interaction.reply({ content: 'لا يوجد لاعب صالح للطرد.', ephemeral: true });
  const selected = targets.sort(() => Math.random() - 0.5).slice(0, Math.min(2, targets.length));
  if (!consumeTool(game.guildId, interaction.user.id, 'double_kick')) {
    return interaction.reply({ content: 'لم تعد تملك هذه الأداة.', ephemeral: true });
  }
  await interaction.deferReply({ ephemeral: true });
  const remainingMs = Math.max(5000, game.winner.until - Date.now());
  game.pendingItemAction = {
    type: 'double_kick', actorId: interaction.user.id,
    remainingTargetIds: selected.map(p => p.user), kickedIds: [], protectedIds: [], roundId: game.roundId,
  };
  game.pendingDefenseRemaining = remainingMs;
  await lockChoiceMessage(interaction, game);
  await interaction.editReply({ content: 'تم تفعيل الطرد العشوائي المزدوج، جارٍ تنفيذ الأداة.' });
  return processDoubleKick(game, interaction.client);
}

async function processDoubleKick(game, client) {
  const action = game.pendingItemAction;
  if (!action || action.type !== 'double_kick') return;
  const actorStillActive = game.players.some(p => p.user === action.actorId);
  if (!actorStillActive || !action.remainingTargetIds.length) {
    return endAfterAction(game,
      `🚫 تم تنفيذ أداة الطرد المزدوج. المطرودون: {players}${action.protectedIds.length ? `\n🛡️ تمت حماية: ${action.protectedIds.map(id => `<@${id}>`).join('، ')}` : ''}`,
      action.kickedIds, action.actorId);
  }
  const targetId = action.remainingTargetIds.shift();
  if (!game.players.some(p => p.user === targetId)) return processDoubleKick(game, client);
  const pending = await askTargetDefense(game, targetId, action.actorId, 'double', client);
  if (pending) return;
  if (action.protectedIds.includes(targetId)) return processDoubleKick(game, client);
  action.kickedIds.push(targetId);
  persistGame(game);
  return processDoubleKick(game, client);
}

async function handleDefenseResponse(interaction) {
  const [, response, guildId, roundId, targetId, actorId] = interaction.customId.split('_');
  const game = Games.get(guildId);
  const pending = game?.pendingDefense;
  if (!game || !pending || Number(roundId) !== Number(game.roundId) || pending.targetId !== targetId || pending.actorId !== actorId) {
    return interaction.reply({ content: 'انتهت صلاحية هذا الطلب.', ephemeral: true });
  }
  const expectedClicker = pending.simulated ? actorId : targetId;
  if (interaction.user.id !== expectedClicker) return interaction.reply({ content: 'هذا الطلب ليس موجهًا لك.', ephemeral: true });
  await interaction.update({ content: 'تم تسجيل اختيارك.', components: [] }).catch(() => {});
  game.pendingDefense = null;

  if (response === 'protection' && consumeTool(guildId, targetId, 'protection')) {
    if (pending.source === 'double') {
      game.pendingItemAction.protectedIds.push(targetId);
      await game.channel.send(`🛡️ استخدم <@${targetId}> الحماية ونجا من الطرد.`).catch(() => {});
      return processDoubleKick(game, interaction.client);
    }
    return resumeChoice(game, `🛡️ تم حماية <@${targetId}> من الطرد. يمكنك اختيار إجراء آخر.`);
  }
  if (response === 'counter' && consumeTool(guildId, targetId, 'counter')) {
    if (pending.simulated) {
      const notice = `🧪 تمت محاكاة الهجمة المرتدة لـ <@${targetId}>. في لعبة فعلية كان سيُطرد <@${actorId}>.`;
      if (pending.source === 'double') {
        game.pendingItemAction.simulatedCounterIds ||= [];
        game.pendingItemAction.simulatedCounterIds.push(targetId);
        await game.channel.send(notice).catch(() => {});
        return processDoubleKick(game, interaction.client);
      }
      return resumeChoice(game, `${notice} لم يتم طردك في جلسة التجربة؛ يمكنك إكمال الاختبار.`);
    }
    await game.channel.send(`↩️ استخدم <@${targetId}> الهجمة المرتدة على <@${actorId}>!`).catch(() => {});
    return endAfterAction(game, `💥 تم طرد {players} بالهجمة المرتدة.`, [actorId], targetId);
  }

  if (pending.source === 'double') {
    game.pendingItemAction.kickedIds.push(targetId);
    persistGame(game);
    return processDoubleKick(game, interaction.client);
  }
  return endAfterAction(game, `💣 تم طرد {players} من اللعبة، ستبدأ الجولة التالية قريبًا...`, [targetId], actorId);
}

module.exports = {
  handleKickPlayer, handleAutoKick, handleWithdrawal, handlePagination,
  lockChoiceMessage, validateTurn, beginDoubleKick, handleDefenseResponse, choiceRows,
};
