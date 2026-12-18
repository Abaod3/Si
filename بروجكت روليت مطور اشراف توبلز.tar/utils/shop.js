'use strict';

// Shop / points / bag system for the roulette lobby buttons.
// - Points are stored per server + per user in data/shop.json.
// - Every roulette win silently gives the winner 1 point (awardWinPoint).
// - Panels are Discord Components V2, sent as ephemeral messages.

const fs = require('fs');
const path = require('path');
const {
  ContainerBuilder,
  TextDisplayBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
  MessageFlags,
} = require('discord.js');
const logger = require('./logger.js');

const dataDir = path.join(__dirname, '..', 'data');
const shopFile = path.join(dataDir, 'shop.json');

const SHOP_SELECT_ID = 'shop_select';
const MY_POINTS_VALUE = 'my_points';

const TOOLS = Object.freeze([
  {
    key: 'protection',
    emoji: '🛡️',
    num: '01',
    title: 'الحماية',
    name: 'أداة الحماية',
    desc: 'تمنحك الحماية من الطرد عند استهدافك.',
    price: 2,
    priceText: 'نقطتين',
  },
  {
    key: 'revive',
    emoji: '💉',
    num: '02',
    title: 'الإنعاش',
    name: 'أداة الإنعاش',
    desc: 'تعيد عضوًا إلى اللعبة بعد خروجه.',
    price: 3,
    priceText: '3 نقاط',
  },
  {
    key: 'counter',
    emoji: '↩️',
    num: '03',
    title: 'الهجمة المرتدة',
    name: 'أداة الهجمة المرتدة',
    desc: 'ترد الهجوم بطرد الشخص الذي يحاول طردك.',
    price: 3,
    priceText: '3 نقاط',
  },
  {
    key: 'hack',
    emoji: '⚙️',
    num: '04',
    title: 'التهكير',
    name: 'أداة التهكير',
    desc: 'تعطل دور الخصم وتمنعه من استخدامه.',
    price: 4,
    priceText: '4 نقاط',
  },
  {
    key: 'double_kick',
    emoji: '🚫',
    num: '05',
    title: 'الطرد المزدوج',
    name: 'أداة الطرد المزدوج',
    desc: 'تطرد عضوين عشوائيين من اللعبة.',
    price: 5,
    priceText: '5 نقاط',
  },
]);

const LINE = '━━━━━━━━━━━━━━━━━━';

// ---------------------------------------------------------------- storage
let store = Object.create(null);
const testInventories = new Map();

function setTestInventory(guildId, inventory) {
  testInventories.set(guildId, Object.fromEntries(
    Object.entries(inventory || {}).map(([userId, tools]) => [userId, { ...tools }]),
  ));
}

function clearTestInventory(guildId) {
  testInventories.delete(guildId);
}

function ensureStorage() {
  fs.mkdirSync(dataDir, { recursive: true });
  if (!fs.existsSync(shopFile)) fs.writeFileSync(shopFile, '{}\n', 'utf8');
}

function load() {
  try {
    ensureStorage();
    const raw = fs.readFileSync(shopFile, 'utf8').trim();
    store = raw ? JSON.parse(raw) : Object.create(null);
  } catch (error) {
    logger.error(`Error reading shop data: ${error.message}`);
    store = Object.create(null);
  }
}

function save() {
  try {
    ensureStorage();
    const tmp = `${shopFile}.tmp`;
    const serialized = JSON.stringify(store, null, 2);
    fs.writeFileSync(tmp, serialized, 'utf8');
    try {
      fs.rmSync(shopFile, { force: true });
      fs.renameSync(tmp, shopFile);
    } catch (_) {
      try { fs.rmSync(tmp, { force: true }); } catch (__) {}
      fs.writeFileSync(shopFile, serialized, 'utf8');
    }
  } catch (error) {
    logger.error(`Error saving shop data: ${error.message}`);
  }
}

load();

function getProfile(guildId, userId) {
  if (!store[guildId]) store[guildId] = Object.create(null);
  if (!store[guildId][userId]) store[guildId][userId] = { points: 0, tools: {} };
  const profile = store[guildId][userId];
  if (!Number.isFinite(profile.points)) profile.points = 0;
  if (!profile.tools || typeof profile.tools !== 'object') profile.tools = {};
  return profile;
}

function getPoints(guildId, userId) {
  return getProfile(guildId, userId).points;
}

// Silent: gives 1 point for winning a roulette. Never throws.
function awardWinPoint(guildId, userId) {
  try {
    if (!guildId || !userId) return;
    if (testInventories.has(guildId)) return;
    getProfile(guildId, userId).points += 1;
    save();
  } catch (error) {
    logger.error(`Failed to award win point: ${error.message}`);
  }
}

function buyTool(guildId, userId, key) {
  const tool = TOOLS.find(t => t.key === key);
  if (!tool) return { ok: false, reason: 'unknown' };
  const profile = getProfile(guildId, userId);
  if (profile.points < tool.price) {
    return { ok: false, reason: 'points', tool, points: profile.points };
  }
  profile.points -= tool.price;
  profile.tools[tool.key] = Number(profile.tools[tool.key] || 0) + 1;
  save();
  return { ok: true, tool, points: profile.points };
}

function getOwnedTools(guildId, userId) {
  if (testInventories.has(guildId)) {
    const tools = testInventories.get(guildId)?.[userId] || {};
    return TOOLS
      .map(tool => ({ tool, count: Number(tools[tool.key] || 0) }))
      .filter(entry => entry.count > 0);
  }
  const profile = getProfile(guildId, userId);
  return TOOLS
    .map(tool => ({ tool, count: Number(profile.tools[tool.key] || 0) }))
    .filter(entry => entry.count > 0);
}

function getToolCount(guildId, userId, key) {
  if (testInventories.has(guildId)) {
    return Number(testInventories.get(guildId)?.[userId]?.[key] || 0);
  }
  return Number(getProfile(guildId, userId).tools[key] || 0);
}

function consumeTool(guildId, userId, key) {
  if (testInventories.has(guildId)) {
    const inventory = testInventories.get(guildId);
    const tools = inventory?.[userId];
    const count = Number(tools?.[key] || 0);
    if (!tools || count < 1) return false;
    tools[key] = count - 1;
    if (tools[key] <= 0) delete tools[key];
    return true;
  }
  const profile = getProfile(guildId, userId);
  const count = Number(profile.tools[key] || 0);
  if (count < 1) return false;
  profile.tools[key] = count - 1;
  if (profile.tools[key] <= 0) delete profile.tools[key];
  save();
  return true;
}

// ----------------------------------------------------------------- panels
function smallSeparator() {
  return new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small);
}

function buildShopPayload() {
  const container = new ContainerBuilder()
    .addTextDisplayComponents(new TextDisplayBuilder().setContent('# أهلا بك بمتجر سرفر'))
    .addSeparatorComponents(smallSeparator())
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(`🏪・مـتـجـر الأدوات\n\n${LINE}`),
    );

  TOOLS.forEach((tool, index) => {
    container.addSeparatorComponents(smallSeparator());
    container.addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `${tool.emoji}・${tool.num} | ${tool.title}\n\n«${tool.desc}\n💰 السعر: ${tool.priceText}»`,
      ),
    );
    if (index === TOOLS.length - 1) container.addSeparatorComponents(smallSeparator());
  });

  const menu = new StringSelectMenuBuilder()
    .setCustomId(SHOP_SELECT_ID)
    .setPlaceholder('اختر أداة للشراء')
    .addOptions(
      ...TOOLS.map(tool => ({
        label: tool.name,
        description: `السعر: ${tool.priceText}`,
        value: tool.key,
        emoji: tool.emoji,
      })),
      {
        label: 'نقاطي',
        description: 'لمعرفة نقاطك الحالية',
        value: MY_POINTS_VALUE,
        emoji: '💰',
      },
    );

  container.addActionRowComponents(new ActionRowBuilder().addComponents(menu));

  return {
    flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral,
    components: [container],
  };
}

function buildBagPayload(guildId, userId) {
  const owned = getOwnedTools(guildId, userId).filter(({ tool }) => tool.key !== 'protection');
  if (!owned.length) return null;

  const lines = owned.map(({ tool, count }) =>
    `${tool.emoji} ${tool.name}${count > 1 ? ` × ${count}` : ''}`,
  );
  const game = require('./gameState.js').Games.get(guildId);
  const rows = [];
  const active = game?.phase === 'choice' && game.winner?.id;
  const buttons = [];
  if (active) {
    for (const { tool, count } of owned) {
      if (tool.key === 'counter') continue;
      buttons.push(new ButtonBuilder()
        .setCustomId(`use_tool_${tool.key}_${game.roundId}`)
        .setLabel(`${tool.title} ×${count}`.slice(0, 80))
        .setStyle(ButtonStyle.Secondary));
    }
    if (buttons.length) {
      for (let i = 0; i < buttons.length; i += 5) {
        rows.push(new ActionRowBuilder().addComponents(buttons.slice(i, i + 5)));
      }
    }
  }

  const container = new ContainerBuilder()
    .addTextDisplayComponents(new TextDisplayBuilder().setContent('# أدواتك'))
    .addSeparatorComponents(smallSeparator())
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `${lines.length ? `أدوات متوفرة:\n\n${lines.join('\n')}` : 'لا توجد أدوات قابلة للاستخدام من الحقيبة.'}` +
        `${active && buttons.length ? '\n\nاختر أداة لاستخدامها في دورك.' : ''}` +
        `${owned.some(({ tool }) => tool.key === 'counter') ? '\n↩️ الهجمة المرتدة تُعرض لك عند استهدافك.' : ''}`
      ),
    );
  for (const row of rows) container.addActionRowComponents(row);

  return {
    flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral,
    components: [container],
  };
}

// --------------------------------------------------------------- handlers
async function handleShopButton(interaction) {
  return interaction.reply(buildShopPayload());
}

async function handleBagButton(interaction) {
  const payload = buildBagPayload(interaction.guildId, interaction.user.id);
  if (!payload) {
    return interaction.reply({ content: 'ليس لديك أي أداة.', flags: MessageFlags.Ephemeral });
  }
  return interaction.reply(payload);
}

async function handleShopSelect(interaction) {
  const value = interaction.values?.[0];
  const guildId = interaction.guildId;
  const userId = interaction.user.id;

  let content;
  if (value === MY_POINTS_VALUE) {
    content = `نقاطك الحالية: ${getPoints(guildId, userId)}`;
  } else {
    const result = buyTool(guildId, userId, value);
    if (result.ok) {
      content = `تم شراء ${result.tool.name} بنجاح.`;
    } else if (result.reason === 'points') {
      content = `نقاطك لا تكفي لشراء ${result.tool.name}. نقاطك الحالية: ${result.points}`;
    } else {
      content = 'هذه الأداة غير متوفرة.';
    }
  }

  // Re-send the panel so the select menu resets and the same option can be
  // picked again, then answer privately.
  const panel = buildShopPayload();
  await interaction.update({ components: panel.components, flags: MessageFlags.IsComponentsV2 })
    .catch(() => {});
  return interaction.followUp({ content, flags: MessageFlags.Ephemeral }).catch(() => {});
}

module.exports = {
  TOOLS,
  SHOP_SELECT_ID,
  awardWinPoint,
  getPoints,
  getToolCount,
  consumeTool,
  setTestInventory,
  clearTestInventory,
  buildBagPayload,
  handleShopButton,
  handleBagButton,
  handleShopSelect,
};
