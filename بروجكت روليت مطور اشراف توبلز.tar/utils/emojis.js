// Central place for every emoji used on the روليت lobby buttons.
//
// getEmojis() re-reads utils/customEmojis.json on every call (it's a tiny
// file) instead of caching it once — that way, the moment
// utils/emojiUploader.js finishes uploading your icons after the bot logs
// in, the very next lobby message already uses them, no restart needed.
//
// Until the upload has run, it falls back to a close node-emoji look-alike
// so the bot never breaks.
const path = require('path');
const fs = require('fs');
const emoji = require('node-emoji');

const FALLBACK = { JOIN: '👤', LEAVE: '🚪', SHOP: '🏪', BAG: '🎒' };
const CUSTOM_PATH = path.join(__dirname, 'customEmojis.json');

function libraryLookup(name, fallback) {
  try {
    const found = emoji.get(name);
    return found && found !== `:${name}:` ? found : fallback;
  } catch (_) {
    return fallback;
  }
}

function getEmojis() {
  let custom = {};
  try {
    custom = JSON.parse(fs.readFileSync(CUSTOM_PATH, 'utf8'));
  } catch (_) {}

  return {
    JOIN: custom.JOIN || libraryLookup('bust_in_silhouette', FALLBACK.JOIN),
    LEAVE: custom.LEAVE || libraryLookup('door', FALLBACK.LEAVE),
    SHOP: custom.SHOP || libraryLookup('convenience_store', FALLBACK.SHOP),
    BAG: custom.BAG || libraryLookup('school_satchel', FALLBACK.BAG),
  };
}

module.exports = getEmojis;
