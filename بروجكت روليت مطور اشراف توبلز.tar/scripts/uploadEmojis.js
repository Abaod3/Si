// Optional: only useful if you have real shell access to this project.
// Since the bot now uploads these automatically on startup (see index.js),
// you normally don't need to run this manually at all.
//   DISCORD_TOKEN=your_bot_token node scripts/uploadEmojis.js
const { ensureCustomEmojis } = require('../utils/emojiUploader.js');

const TOKEN = process.env.DISCORD_TOKEN;
if (!TOKEN) {
  console.error('Set DISCORD_TOKEN first, e.g.\n  DISCORD_TOKEN=your_bot_token node scripts/uploadEmojis.js');
  process.exit(1);
}

async function main() {
  const appRes = await fetch('https://discord.com/api/v10/applications/@me', {
    headers: { Authorization: `Bot ${TOKEN}` },
  });
  if (!appRes.ok) throw new Error(`Could not read application info: ${appRes.status} ${await appRes.text()}`);
  const app = await appRes.json();
  await ensureCustomEmojis(app.id, TOKEN);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
