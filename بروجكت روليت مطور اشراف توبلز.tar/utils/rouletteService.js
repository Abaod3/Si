const {
  ButtonBuilder,
  ButtonStyle,
  ActionRowBuilder,
  ContainerBuilder,
  TextDisplayBuilder,
  SeparatorBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  MessageFlags,
  PermissionFlagsBits,
  AttachmentBuilder,
} = require('discord.js');
const path = require('path');
const { getServerSettings } = require('../utils/database.js');
const { Games, KickedPlayers, AllPlayers, cleanUpGame, persistGame } = require('../utils/gameState.js');
const getEmojis = require('../utils/emojis.js');

function numberRanges(players) {
  const nums = players.map(p => Number(p.buttonNumber)).filter(Number.isFinite).sort((a,b)=>a-b);
  if (!nums.length) return 'لا يوجد لاعبون بعد.';
  const ranges = []; let start = nums[0], prev = nums[0];
  for (let i=1;i<nums.length;i++){ const n=nums[i]; if(n===prev+1){prev=n;continue;} ranges.push(start===prev?`${start}`:`${start}-${prev}`); start=prev=n; }
  ranges.push(start===prev?`${start}`:`${start}-${prev}`);
  return `المحجوز: ${ranges.join('، ')}`;
}

function discordTimestamp(ms) {
  return `<t:${Math.floor(ms / 1000)}:R>`;
}

// Row 1: دخول / خروج / المتجر — Row 2: الحقيبة (matches the reference screenshot layout).
function buildLobbyButtons() {
  const EMOJIS = getEmojis();
  return [
    new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('join_roulette').setEmoji(EMOJIS.JOIN).setLabel('دخول').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('leave_roulette').setEmoji(EMOJIS.LEAVE).setLabel('خروج').setStyle(ButtonStyle.Secondary),
    ),
    new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('shop_roulette').setEmoji(EMOJIS.SHOP).setLabel('المتجر').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('bag_roulette').setEmoji(EMOJIS.BAG).setLabel('الحقيبة').setStyle(ButtonStyle.Secondary),
    ),
  ];
}

// Kept for anything still expecting the old export name.
function buildJoinRows() {
  return buildLobbyButtons();
}

// Builds the whole lobby message as a single Components V2 container:
// banner image -> countdown / player count text -> buttons (when active).
function buildLobbyContainer(game, settings, startAt, active = true) {
  const container = new ContainerBuilder()
    .addMediaGalleryComponents(
      new MediaGalleryBuilder().addItems(
        new MediaGalleryItemBuilder().setURL('attachment://roulette.png')
      )
    )
    .addSeparatorComponents(new SeparatorBuilder())
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(`ستبدأ اللعبة خلال: ${discordTimestamp(startAt)}`),
      new TextDisplayBuilder().setContent(`عدد المشاركين: (${game.players.length} / ${settings.maxPlayers})`),
    );

  if (active) {
    container.addSeparatorComponents(new SeparatorBuilder());
    for (const row of buildLobbyButtons()) container.addActionRowComponents(row);
  }

  return container;
}

async function editLobby(game, startAt = game.lobbyEndsAt) {
  const settings = getServerSettings(game.guildId);
  const active = game.phase === 'lobby' && Date.now() < game.lobbyEndsAt;
  try {
    const message = await game.channel.messages.fetch(game.messageId);
    await message.edit({
      content: null,
      embeds: [],
      flags: MessageFlags.IsComponentsV2,
      components: [buildLobbyContainer(game, settings, startAt, active)],
    });
  } catch (_) {}
}

async function startRouletteGame(source, options = {}) {
  const guildId = source.guildId || source.guild.id;
  const guild = source.guild;
  const member = source.member || guild.members.cache.get(source.author?.id);
  const settings = getServerSettings(guildId);

  const isAdmin = member?.permissions?.has(PermissionFlagsBits.Administrator);
  const isAllowedRole = settings.allowedRoleId && member?.roles?.cache?.has(settings.allowedRoleId);
  // Only Admin or the configured "Streamer" role can use +روليت.
  // Anyone else gets silently ignored — no reply, no reaction at all.
  if (!isAdmin && !isAllowedRole) return;
  if (Games.has(guildId)) return source.reply?.({ content: 'هناك لعبة قيد التقدم بالفعل في هذا السيرفر.', ephemeral: true });

  // If an admin set a fixed channel via /setup-roulette, the lobby always runs
  // there regardless of which channel +روليت was typed in.
  let targetChannel = source.channel;
  let redirected = false;
  if (settings.channelId && settings.channelId !== targetChannel.id) {
    const fetched = await guild.channels.fetch(settings.channelId).catch(() => null);
    if (fetched && fetched.isTextBased()) {
      targetChannel = fetched;
      redirected = true;
    }
  }

  const game = {
    guildId,
    channelId: targetChannel.id,
    channel: targetChannel,
    messageId: null,
    players: [],
    phase: 'lobby',
    roundNumber: 0,
    roundId: 0,
    winner: null,
    choiceLocked: false,
    paused: false,
    pausedAt: null,
    pauseState: null,
    pagination: { page: 0 },
    timers: { lobby: null, round: null, choice: null },
  };


  game.lobbyEndsAt = Date.now() + settings.startTime * 1000;
  const lobbyPayload = {
    flags: MessageFlags.IsComponentsV2,
    components: [buildLobbyContainer(game, settings, game.lobbyEndsAt, true)],
    files: [new AttachmentBuilder(path.join(__dirname, '../assets/roulette.png'), { name: 'roulette.png' })],
  };
  let message;
  if (source.isChatInputCommand?.()) {
    if (redirected) {
      await source.reply({ content: `🎲 تم بدء الروليت في <#${targetChannel.id}>`, ephemeral: true });
      message = await targetChannel.send(lobbyPayload);
    } else {
      await source.reply(lobbyPayload);
      message = await source.fetchReply();
    }
  } else if (redirected) {
    await source.reply(`🎲 تم بدء الروليت في <#${targetChannel.id}>`).catch(() => {});
    message = await targetChannel.send(lobbyPayload);
  } else {
    message = await targetChannel.send(lobbyPayload);
  }
  game.messageId = message.id;
  game.timers.countdown = setInterval(async () => {
    const current = Games.get(guildId);
    if (!current || current.phase !== 'lobby') return;
    await editLobby(current, current.lobbyEndsAt);
  }, 1000);
  game.updateLobby = (countdown) => editLobby(game, countdown);
  Games.set(guildId, game);
  persistGame(game);
  KickedPlayers.set(guildId, { players: [] });
  AllPlayers.set(guildId, new Map());

  game.timers.round = setTimeout(async () => {
    const current = Games.get(guildId);
    if (!current || current.phase !== 'lobby') return;
    current.phase = 'running';
    await editLobby(current, current.lobbyEndsAt);
    const { startGame } = require('../utils/gameLogic.js');
    await startGame(current, true);
  }, settings.startTime * 1000);
  persistGame(game);

  return game;
}

module.exports = { startRouletteGame, buildLobbyContainer, buildJoinRows, editLobby, cleanUpGame };
