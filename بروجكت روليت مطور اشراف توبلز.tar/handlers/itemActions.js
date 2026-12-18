'use strict';

const {
  ContainerBuilder, TextDisplayBuilder, SeparatorBuilder, SeparatorSpacingSize,
  ActionRowBuilder, StringSelectMenuBuilder, MessageFlags,
} = require('discord.js');
const { Games, KickedPlayers, AllPlayers, persistGame } = require('../utils/gameState.js');
const { getToolCount, consumeTool } = require('../utils/shop.js');
const { validateTurn, beginDoubleKick, choiceRows } = require('./kickActions.js');
const { scheduleNextRound } = require('../utils/gameLogic.js');

function separator() {
  return new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small);
}

function parseToolId(customId) {
  const body = customId.slice('use_tool_'.length);
  const split = body.split('_');
  const roundId = split.pop();
  return { key: split.join('_'), roundId };
}

function targetMenu(type, roundId, candidates) {
  const targetList = candidates.slice(0, 25);
  const menu = new StringSelectMenuBuilder()
    .setCustomId(`tool_select_${type}_${roundId}`)
    .setPlaceholder(type === 'revive' ? 'اختر لاعبًا لإعادته' : 'اختر لاعبًا لتعطيل دوره')
    .addOptions(targetList.map(player => ({
      label: String(player.username || player.user).slice(0, 100),
      description: `رقم اللاعب ${player.buttonNumber || '—'}`.slice(0, 100),
      value: player.user,
    })));
  const container = new ContainerBuilder()
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(type === 'revive' ? '# اختر لاعبًا لإنعاشه' : '# اختر لاعبًا لتعطيل دوره'))
    .addSeparatorComponents(separator())
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(
      candidates.length > 25 ? 'تظهر أول 25 نتيجة فقط؛ اختر من القائمة.' : 'اختر لاعبًا من القائمة أدناه.'
    ))
    .addActionRowComponents(new ActionRowBuilder().addComponents(menu));
  return { flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral, components: [container] };
}

async function completeToolTurn(game, announcement) {
  if (game.timers?.choice) {
    clearTimeout(game.timers.choice);
    game.timers.choice = null;
  }
  game.choiceLocked = true;
  const choiceMessage = await game.channel.messages.fetch(game.choiceMessageId).catch(() => null);
  if (choiceMessage) await choiceMessage.edit({ components: choiceRows(game, true) }).catch(() => {});
  game.winner = null;
  game.pendingWinnerId = null;
  game.pendingDefense = null;
  game.pendingDefenseRemaining = null;
  game.pendingItemAction = null;
  persistGame(game);
  await game.channel.send(announcement).catch(() => {});
  scheduleNextRound(game);
}

async function handleUseTool(interaction) {
  const { key, roundId } = parseToolId(interaction.customId);
  const result = validateTurn(interaction, roundId);
  if (result.error) return interaction.reply({ content: result.error, ephemeral: true });
  const game = result.game;
  if (!getToolCount(game.guildId, interaction.user.id, key)) {
    return interaction.reply({ content: 'لا تملك هذه الأداة حاليًا.', ephemeral: true });
  }
  if (key === 'double_kick') return beginDoubleKick(interaction, game, roundId);
  if (key === 'revive') {
    const dead = KickedPlayers.get(game.guildId)?.players || [];
    if (!dead.length) return interaction.reply({ content: 'لا يوجد لاعبون مطرودون لإنعاشهم.', ephemeral: true });
    return interaction.reply(targetMenu('revive', game.roundId, dead));
  }
  if (key === 'hack') {
    const active = game.players.filter(player => player.user !== interaction.user.id);
    if (!active.length) return interaction.reply({ content: 'لا يوجد لاعب صالح لتعطيل دوره.', ephemeral: true });
    return interaction.reply(targetMenu('hack', game.roundId, active));
  }
  if (key === 'counter' || key === 'protection') {
    return interaction.reply({ content: `${key === 'counter' ? 'الهجمة المرتدة' : 'الحماية'} تُستخدم تلقائيًا عند استهدافك.`, ephemeral: true });
  }
  return interaction.reply({ content: 'هذه الأداة غير قابلة للاستخدام هنا.', ephemeral: true });
}

async function handleToolSelect(interaction) {
  const [, , type, roundId] = interaction.customId.split('_');
  const result = validateTurn(interaction, roundId);
  if (result.error) return interaction.reply({ content: result.error, ephemeral: true });
  const game = result.game;
  const targetId = interaction.values?.[0];
  if (!targetId) return interaction.reply({ content: 'لم يتم اختيار لاعب صالح.', ephemeral: true });

  if (type === 'revive') {
    const deadList = KickedPlayers.get(game.guildId)?.players || [];
    const index = deadList.findIndex(player => player.user === targetId);
    if (index < 0) return interaction.reply({ content: 'هذا اللاعب لم يعد ضمن قائمة المطرودين.', ephemeral: true });
    if (!consumeTool(game.guildId, interaction.user.id, 'revive')) {
      return interaction.reply({ content: 'لم تعد تملك أداة الإنعاش.', ephemeral: true });
    }
    const [player] = deadList.splice(index, 1);
    const used = new Set(game.players.map(p => String(p.buttonNumber)));
    if (used.has(String(player.buttonNumber))) {
      let n = 1; while (used.has(String(n))) n++;
      player.buttonNumber = String(n);
    }
    game.players.push(player);
    AllPlayers.get(game.guildId)?.set(player.user, player);
    persistGame(game);
    await completeToolTurn(game, `💉 تم إنعاش <@${targetId}> وإعادته إلى اللعبة. ستبدأ الجولة التالية قريبًا.`);
    await interaction.update({ components: [], flags: MessageFlags.IsComponentsV2 }).catch(() => {});
    return interaction.followUp({ content: `💉 تم إنعاش <@${targetId}>. استُهلكت أداة الإنعاش.`, ephemeral: true });
  }

  if (type === 'hack') {
    const target = game.players.find(player => player.user === targetId);
    if (!target || target.user === interaction.user.id) return interaction.reply({ content: 'هذا اللاعب غير صالح.', ephemeral: true });
    if (!consumeTool(game.guildId, interaction.user.id, 'hack')) {
      return interaction.reply({ content: 'لم تعد تملك أداة التهكير.', ephemeral: true });
    }
    target.skipNextTurn = Number(target.skipNextTurn || 0) + 1;
    persistGame(game);
    await completeToolTurn(game, `⚙️ تم تعطيل دور <@${targetId}> في جولته القادمة. ستبدأ الجولة التالية قريبًا.`);
    await interaction.update({ components: [], flags: MessageFlags.IsComponentsV2 }).catch(() => {});
    return interaction.followUp({ content: `تم تعطيل الدور القادم لـ <@${targetId}>. استُهلكت أداة التهكير.`, ephemeral: true });
  }

  return interaction.reply({ content: 'هذا الاختيار غير صالح.', ephemeral: true });
}

module.exports = { handleUseTool, handleToolSelect };
