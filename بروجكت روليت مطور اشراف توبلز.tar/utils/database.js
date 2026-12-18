const fs = require('fs');
const path = require('path');
const logger = require('./logger.js');
const config = require('../config.json');
const dataDir = path.join(__dirname, '..', 'data');
const settingsFile = path.join(dataDir, 'settings.json');
const defaults = { allowedRoleId: '', channelId: '', minPlayers: Number(config.minPlayers) || 2, maxPlayers: Number(config.maxPlayers) || 50, startTime: Number(config.startTime) || 60, timeBetweenRounds: Number(config.timeBetweenRounds) || 5, chooseTimeout: Number(config.chooseTimeout) || 60, prefix: config.prefix || '+' };
let settings = Object.create(null);
function ensureStorage() { fs.mkdirSync(dataDir, { recursive: true }); if (!fs.existsSync(settingsFile)) fs.writeFileSync(settingsFile, '{}\n', 'utf8'); }
function loadSettings() { ensureStorage(); try { const raw = fs.readFileSync(settingsFile, 'utf8').trim(); settings = raw ? JSON.parse(raw) : Object.create(null); } catch (e) { logger.error(`Error reading local settings: ${e.message}`); settings = Object.create(null); } }
function saveSettings() { ensureStorage(); const tmp = `${settingsFile}.tmp`; const serialized = JSON.stringify(settings, null, 2); fs.writeFileSync(tmp, serialized, 'utf8'); try { fs.rmSync(settingsFile, { force: true }); fs.renameSync(tmp, settingsFile); } catch (error) { try { fs.rmSync(tmp, { force: true }); } catch (_) {} fs.writeFileSync(settingsFile, serialized, 'utf8'); } }
// Time (lobby registration) choices exposed by /setup-roulette are 30s..5m, so the
// stored value must stay inside that range. Players are capped at 100 per the new spec.
function normalize(value) { const merged = { ...defaults, ...(value || {}) }; merged.minPlayers = Math.max(2, Math.min(100, Number(merged.minPlayers) || defaults.minPlayers)); merged.maxPlayers = Math.max(2, Math.min(100, Number(merged.maxPlayers) || defaults.maxPlayers)); if (merged.minPlayers > merged.maxPlayers) merged.minPlayers = merged.maxPlayers; merged.startTime = Math.max(30, Math.min(300, Number(merged.startTime) || defaults.startTime)); merged.timeBetweenRounds = Math.max(1, Math.min(10, Number(merged.timeBetweenRounds) || defaults.timeBetweenRounds)); merged.chooseTimeout = Math.max(10, Math.min(60, Number(merged.chooseTimeout) || defaults.chooseTimeout)); merged.prefix = String(merged.prefix || '+').slice(0, 5); merged.allowedRoleId = String(merged.allowedRoleId || ''); merged.channelId = String(merged.channelId || ''); return merged; }
loadSettings();
function getServerSettings(guildId) { if (!guildId) return { ...defaults }; const normalized = normalize(settings[guildId]); if (!settings[guildId]) { settings[guildId] = normalized; saveSettings(); } return { ...normalized }; }
function updateServerSettings(guildId, updates) { const current = getServerSettings(guildId); settings[guildId] = normalize({ ...current, ...updates }); saveSettings(); return { ...settings[guildId] }; }
function connectDB() { ensureStorage(); return Promise.resolve(true); }
module.exports = { connectDB, getServerSettings, updateServerSettings, defaults, settingsFile };
