const fs = require('fs');
const path = require('path');

const Games = new Map();
const KickedPlayers = new Map();
const AllPlayers = new Map();

const dataDir = path.join(__dirname, '..', 'data');
const activeFile = path.join(dataDir, 'active_games.json');

function ensureFile() {
  fs.mkdirSync(dataDir, { recursive: true });
  if (!fs.existsSync(activeFile)) fs.writeFileSync(activeFile, '{}\n', 'utf8');
}

function readPersisted() {
  ensureFile();
  try {
    const raw = fs.readFileSync(activeFile, 'utf8').trim();
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function writePersisted(data) {
  ensureFile();
  const serialized = JSON.stringify(data, null, 2);
  const tmp = `${activeFile}.tmp`;
  fs.writeFileSync(tmp, serialized, 'utf8');
  // Windows can reject renameSync when the destination already exists.
  // Replace the file safely so an active game is not lost on restart.
  try {
    fs.rmSync(activeFile, { force: true });
    fs.renameSync(tmp, activeFile);
  } catch (error) {
    try { fs.rmSync(tmp, { force: true }); } catch (_) {}
    // Last-resort direct write: persistence is more important than atomicity here.
    fs.writeFileSync(activeFile, serialized, 'utf8');
  }
}

function serializableGame(game) {
  if (!game) return null;
  return {
    guildId: game.guildId,
    channelId: game.channelId,
    messageId: game.messageId,
    choiceMessageId: game.choiceMessageId || null,
    players: game.players || [],
    phase: game.phase,
    roundNumber: game.roundNumber || 0,
    roundId: game.roundId || 0,
    winner: game.winner || null,
    winnerId: game.winnerId || null,
    pendingWinnerId: game.pendingWinnerId || null,
    choiceLocked: !!game.choiceLocked,
    paused: !!game.paused,
    pausedAt: game.pausedAt || null,
    pauseState: game.pauseState || null,
    lobbyEndsAt: game.lobbyEndsAt || null,
    nextRoundAt: game.nextRoundAt || null,
    pagination: game.pagination || { page: 0 },
    pendingDefense: game.pendingDefense || null,
    pendingDefenseRemaining: game.pendingDefenseRemaining || null,
    pendingItemAction: game.pendingItemAction || null,
    testMode: !!game.testMode,
    testTurnUserId: game.testTurnUserId || null,
    autoFill: !!game.autoFill,
    autoFillTarget: game.autoFillTarget || null,
    createdAt: game.createdAt || Date.now(),
    persistedAt: Date.now(),
  };
}

function persistGame(game) {
  if (!game?.guildId) return;
  const data = readPersisted();
  data[game.guildId] = {
    game: serializableGame(game),
    kickedPlayers: KickedPlayers.get(game.guildId)?.players || [],
  };
  writePersisted(data);
}

function removePersistedGame(guildId) {
  const data = readPersisted();
  if (data[guildId]) {
    delete data[guildId];
    writePersisted(data);
  }
}

function loadPersistedGames() {
  return readPersisted();
}

function cleanUpGame(guildId) {
  const game = Games.get(guildId);
  if (game?.timers) Object.values(game.timers).forEach(t => t && clearTimeout(t));
  Games.delete(guildId);
  KickedPlayers.delete(guildId);
  AllPlayers.delete(guildId);
  removePersistedGame(guildId);
  try { require('./shop.js').clearTestInventory(guildId); } catch (_) {}
}

const getGameState = guildId => Games.get(guildId);
const setGameState = (guildId, state) => { Games.set(guildId, state); persistGame(state); return state; };
const getKickedPlayers = guildId => KickedPlayers.get(guildId);
const setKickedPlayers = (guildId, players) => (KickedPlayers.set(guildId, players), players);
const getAllPlayers = guildId => AllPlayers.get(guildId);
const setAllPlayers = (guildId, players) => (AllPlayers.set(guildId, players), players);

module.exports = {
  Games,
  KickedPlayers,
  AllPlayers,
  cleanUpGame,
  getGameState,
  setGameState,
  getKickedPlayers,
  setKickedPlayers,
  getAllPlayers,
  setAllPlayers,
  persistGame,
  removePersistedGame,
  loadPersistedGames,
};
