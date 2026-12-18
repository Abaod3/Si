// Uploads the 4 icon PNGs in assets/emojis/ as application emojis (once
// per icon), and writes the resulting <:name:id> strings into
// utils/customEmojis.json so utils/emojis.js picks them up automatically.
//
// Called automatically from index.js right after the bot logs in, so it
// works on hosting panels where you only get a console (no shell) —
// no separate command needs to be run.
const fs = require('fs');
const path = require('path');

const ICONS = [
  { key: 'JOIN', name: 'roulette_join', file: 'join.png' },   // person-plus
  { key: 'LEAVE', name: 'roulette_leave', file: 'leave.png' }, // person-minus
  { key: 'SHOP', name: 'roulette_shop', file: 'shop.png' },   // storefront
  { key: 'BAG', name: 'roulette_bag', file: 'bag.png' },     // shopping bag
];

const CUSTOM_PATH = path.join(__dirname, 'customEmojis.json');

function readCustom() {
  try {
    return JSON.parse(fs.readFileSync(CUSTOM_PATH, 'utf8'));
  } catch (_) {
    return {};
  }
}

async function listRemoteEmojis(applicationId, token) {
  const res = await fetch(`https://discord.com/api/v10/applications/${applicationId}/emojis`, {
    headers: { Authorization: `Bot ${token}` },
  });
  if (!res.ok) return [];
  const data = await res.json().catch(() => ({}));
  return Array.isArray(data.items) ? data.items : [];
}

async function uploadIcon(applicationId, token, icon, dataUri) {
  return fetch(`https://discord.com/api/v10/applications/${applicationId}/emojis`, {
    method: 'POST',
    headers: { Authorization: `Bot ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: icon.name, image: dataUri }),
  });
}

async function ensureCustomEmojis(applicationId, token) {
  const existing = readCustom();
  const missing = ICONS.filter(icon => !existing[icon.key]);
  if (!missing.length) {
    console.log('🖼️  إيموجيات الروليت مرفوعة مسبقًا (utils/customEmojis.json).');
    return existing;
  }

  console.log(`🖼️  جارٍ رفع أيقونات الروليت (${missing.length}) كـ Application Emojis...`);
  const result = { ...existing };
  for (const icon of missing) {
    try {
      const filePath = path.join(__dirname, '..', 'assets', 'emojis', icon.file);
      if (!fs.existsSync(filePath)) {
        console.log(`❌ ${icon.name}: الملف غير موجود (${filePath})`);
        continue;
      }
      const buf = fs.readFileSync(filePath);
      const dataUri = `data:image/png;base64,${buf.toString('base64')}`;

      let res = await uploadIcon(applicationId, token, icon, dataUri);

      if (!res.ok) {
        const text = await res.text().catch(() => '');

        // The icon's image was changed locally, but an emoji with this
        // name already exists on Discord from a previous run (this can
        // happen even when customEmojis.json is empty/reset). Application
        // emoji images can't be edited in place, so delete the stale one
        // and re-upload the new image under the same name.
        let replaced = false;
        if (text.includes('APPLICATION_EMOJI_NAME_ALREADY_TAKEN')) {
          const remote = await listRemoteEmojis(applicationId, token);
          const stale = remote.find(e => e.name === icon.name);
          if (stale) {
            await fetch(`https://discord.com/api/v10/applications/${applicationId}/emojis/${stale.id}`, {
              method: 'DELETE',
              headers: { Authorization: `Bot ${token}` },
            }).catch(() => {});
            res = await uploadIcon(applicationId, token, icon, dataUri);
            replaced = res.ok;
          }
        }

        if (!res.ok) {
          const retryText = await res.text().catch(() => '');
          console.log(`❌ فشل رفع ${icon.name}: HTTP ${res.status} ${retryText || text}`);
          continue;
        }
        const created = await res.json();
        result[icon.key] = `<:${created.name}:${created.id}>`;
        console.log(`✅ ${icon.name} -> ${result[icon.key]}${replaced ? ' (تم استبدال الصورة القديمة)' : ''}`);
        continue;
      }
      const created = await res.json();
      result[icon.key] = `<:${created.name}:${created.id}>`;
      console.log(`✅ ${icon.name} -> ${result[icon.key]}`);
    } catch (err) {
      console.log(`❌ خطأ أثناء رفع ${icon.name}: ${err?.stack || err}`);
    }
  }

  try {
    fs.writeFileSync(CUSTOM_PATH, JSON.stringify(result, null, 2));
    console.log(`💾 تم الحفظ في ${CUSTOM_PATH}`);
  } catch (err) {
    console.log(`❌ تعذر حفظ ${CUSTOM_PATH}: ${err?.stack || err}`);
  }
  return result;
}

module.exports = { ensureCustomEmojis };
