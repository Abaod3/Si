const { createCanvas, loadImage, GlobalFonts } = require('@napi-rs/canvas');
const fs = require('fs');
const path = require('path');

// Bundle deterministic font fallbacks: Noto Sans Arabic for Arabic names,
// Noto Sans for Latin/common scripts, Noto Symbols, and Noto Color Emoji.
// This avoids depending on whatever fonts happen to be installed on the host.
const bundledFontDir = path.join(__dirname, 'assets', 'fonts');
const fontFamilies = {
  arabic: 'RouletteArabic',
  general: 'RouletteSans',
  symbols: 'RouletteSymbols',
  emoji: 'RouletteEmoji',
};
const fontStack = '"RouletteArabic", "RouletteSans", "RouletteSymbols", "RouletteEmoji", Arial, sans-serif';

function registerFirstFont(candidates, family) {
  const file = candidates.find(candidate => fs.existsSync(candidate));
  if (!file) return false;
  try {
    GlobalFonts.registerFromPath(file, family);
    return true;
  } catch (error) {
    console.warn(`Unable to register roulette font ${file}: ${error.message}`);
    return false;
  }
}

const arabicFontFound = registerFirstFont([
  path.join(bundledFontDir, 'NotoSansArabic-Regular.ttf'),
  path.join(bundledFontDir, 'NotoNaskhArabic-Regular.ttf'),
  '/usr/share/fonts/truetype/noto/NotoSansArabic-Regular.ttf',
  '/usr/share/fonts/truetype/noto/NotoNaskhArabic-Regular.ttf',
], fontFamilies.arabic);
registerFirstFont([
  path.join(bundledFontDir, 'NotoSansArabic-Bold.ttf'),
  path.join(bundledFontDir, 'NotoNaskhArabic-Bold.ttf'),
  '/usr/share/fonts/truetype/noto/NotoSansArabic-Bold.ttf',
  '/usr/share/fonts/truetype/noto/NotoNaskhArabic-Bold.ttf',
], fontFamilies.arabic);
registerFirstFont([
  path.join(bundledFontDir, 'NotoSans-Regular.ttf'),
  '/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf',
  '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
], fontFamilies.general);
registerFirstFont([
  path.join(bundledFontDir, 'NotoSans-Bold.ttf'),
  '/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf',
  '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
], fontFamilies.general);
registerFirstFont([
  path.join(bundledFontDir, 'NotoSansSymbols2-Regular.ttf'),
  '/usr/share/fonts/truetype/noto/NotoSansSymbols2-Regular.ttf',
], fontFamilies.symbols);
registerFirstFont([
  path.join(bundledFontDir, 'NotoColorEmoji.ttf'),
  '/usr/share/fonts/truetype/noto/NotoColorEmoji.ttf',
], fontFamilies.emoji);

if (!arabicFontFound) console.warn('⚠️ Arabic roulette font was not found; bundled fonts/assets/fonts may be incomplete.');

const PALETTE = [
  ['#264653', '#2A9D8F'],
  ['#2A9D8F', '#E9C46A'],
  ['#E9C46A', '#F4A261'],
  ['#F4A261', '#E76F51'],
  ['#6C5CE7', '#00B894'],
  ['#0984E3', '#6C5CE7'],
  ['#00B894', '#0984E3'],
  ['#E84393', '#6C5CE7'],
  ['#00CEC9', '#0984E3'],
  ['#A29BFE', '#E84393']
];

function hexToRgb(hex) {
  const s = String(hex || '#5865F2').replace('#', '');
  const normalized = s.length === 3 ? s.split('').map(x => x + x).join('') : s;
  const n = parseInt(normalized, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function roundPalette(roundNumber) {
  const index = Math.abs(Number(roundNumber) || 0) % PALETTE.length;
  return PALETTE[index];
}

function cleanLabel(value) {
  // Keep the actual Unicode display name. Strip Discord zero-width control
  // characters only; do not transliterate or turn names into player numbers.
  return String(value ?? 'لاعب')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim() || 'لاعب';
}

function wheelFont(size) {
  return `700 ${size}px ${fontStack}`;
}

function fitText(ctx, text, maxWidth, baseSize, minSize = 6, truncateByLength = false) {
  const value = cleanLabel(text);
  let size = Math.max(minSize, baseSize);

  // For 20-50 players we prefer a stable, readable font size and shorten
  // the display name to the width available inside its sector. This keeps
  // the wheel clean instead of shrinking every long name down to a tiny font.
  if (truncateByLength) {
    ctx.font = wheelFont(size);
    if (ctx.measureText(value).width <= maxWidth) return { text: value, size };

    const chars = Array.from(value);
    let lo = 1;
    let hi = chars.length;
    let best = '';
    while (lo <= hi) {
      const mid = Math.floor((lo + hi) / 2);
      const candidate = chars.slice(0, mid).join('') + '…';
      if (ctx.measureText(candidate).width <= maxWidth) {
        best = candidate;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return { text: best || '…', size };
  }

  while (size >= minSize) {
    ctx.font = wheelFont(size);
    if (ctx.measureText(value).width <= maxWidth) return { text: value, size };
    size -= 1;
  }
  ctx.font = wheelFont(minSize);
  if (ctx.measureText(value).width <= maxWidth) return { text: value, size: minSize };

  const chars = Array.from(value);
  let clipped = chars.join('');
  while (chars.length > 1 && ctx.measureText(`${clipped}…`).width > maxWidth) {
    chars.pop();
    clipped = chars.join('');
  }
  return { text: `${clipped}…`, size: minSize };
}

/**
 * Transparent roulette wheel.
 * The pointer is fixed at the RIGHT (0 radians), and the winner sector
 * CENTER is mathematically aligned to the pointer tip.
 */
async function createWheel(options, avatarUrl, roundNumber = 0, winnerIndex = 0) {
  const size = 1000;
  const cx = 500;
  const cy = 500;
  const radius = 405;
  const count = Math.max(1, options.length);
  const slice = (Math.PI * 2) / count;
  const safeWinnerIndex = Math.max(0, Math.min(Number(winnerIndex) || 0, count - 1));
  const rotation = -(safeWinnerIndex + 0.5) * slice;
  const [colorA, colorB] = roundPalette(roundNumber);

  const canvas = createCanvas(size, size);
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, size, size); // Transparent background by design.

  // Subtle transparent outer ring; no rectangular/background fill.
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, radius + 10, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(255,255,255,0.95)';
  ctx.lineWidth = 8;
  ctx.shadowColor = 'rgba(0,0,0,0.35)';
  ctx.shadowBlur = 14;
  ctx.stroke();
  ctx.restore();

  const a = hexToRgb(colorA);
  const b = hexToRgb(colorB);

  for (let i = 0; i < count; i++) {
    const start = rotation + i * slice;
    const end = start + slice;
    const t = count === 1 ? 0 : i / (count - 1);
    const r = Math.round(a[0] + (b[0] - a[0]) * t);
    const g = Math.round(a[1] + (b[1] - a[1]) * t);
    const bl = Math.round(a[2] + (b[2] - a[2]) * t);

    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, radius, start, end);
    ctx.closePath();
    ctx.fillStyle = `rgb(${r},${g},${bl})`;
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.78)';
    ctx.lineWidth = count > 100 ? 0.8 : count > 50 ? 1 : 2;
    ctx.stroke();

    // Names are the actual Discord display names. For high player counts,
    // labels become progressively smaller so Unicode names still render.
    const middle = start + slice / 2;
    const label = cleanLabel(options[i]?.label || options[i]?.user?.displayName || options[i]?.user?.username || 'لاعب');
    // 20-50 players: keep the font readable and shorten only the name
    // when it is too wide for the sector. Above 50, progressively reduce
    // the font because the sectors become too narrow for readable clipping.
    const isCompactNameRange = count >= 20 && count <= 50;
    const baseSize = count < 20 ? 25 : isCompactNameRange ? (count <= 35 ? 18 : 16) : count <= 80 ? 12 : count <= 120 ? 9 : 7;
    const minSize = isCompactNameRange ? baseSize : (count <= 80 ? 7 : 5);
    // The reference layout uses the EMPTY RADIAL SPACE of each wedge:
    // the name follows the radius (right side = horizontal, top/bottom =
    // vertical, diagonals = diagonal). This is intentionally NOT tangential
    // text. The text is centered inside the wedge and shortened according to
    // the available radial/chord space so 20-50 names remain readable.
    const labelRadius = radius * 0.70;
    const chordWidth = Math.max(18, 2 * labelRadius * Math.sin(slice / 2) * 0.84);
    const radialLength = radius - radius * 0.30;
    const availableWidth = Math.max(18, Math.min(chordWidth, radialLength));
    const fitted = fitText(ctx, label, availableWidth, baseSize, minSize, isCompactNameRange);

    ctx.save();
    ctx.translate(
      cx + Math.cos(middle) * labelRadius,
      cy + Math.sin(middle) * labelRadius
    );

    // Radial text: the baseline points from the hub toward the rim.
    // Flip the left half by 180° so the username is never upside down.
    let textRotation = middle;
    if (Math.cos(middle) < 0) textRotation += Math.PI;
    ctx.rotate(textRotation);

    ctx.fillStyle = '#FFFFFF';
    ctx.font = wheelFont(fitted.size);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = 'rgba(0,0,0,0.58)';
    ctx.shadowBlur = 3;
    ctx.fillText(fitted.text, 0, 0);
    ctx.restore();
  }

  // Center hub.
  ctx.beginPath();
  ctx.arc(cx, cy, 86, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(11,18,32,0.96)';
  ctx.fill();
  ctx.lineWidth = 7;
  ctx.strokeStyle = '#FFFFFF';
  ctx.stroke();

  if (avatarUrl) {
    try {
      const avatar = await loadImage(avatarUrl);
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, 70, 0, Math.PI * 2);
      ctx.clip();
      ctx.drawImage(avatar, cx - 70, cy - 70, 140, 140);
      ctx.restore();
    } catch (_) {}
  }

  // Fixed pointer on the RIGHT. The sharp tip is exactly on the wheel edge.
  const pointerTipX = cx + radius;
  const pointerY = cy;
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(pointerTipX, pointerY);
  ctx.lineTo(pointerTipX + 72, pointerY - 40);
  ctx.lineTo(pointerTipX + 72, pointerY + 40);
  ctx.closePath();
  ctx.fillStyle = '#FFFFFF';
  ctx.shadowColor = 'rgba(0,0,0,0.55)';
  ctx.shadowBlur = 10;
  ctx.fill();
  ctx.restore();

  ctx.beginPath();
  ctx.arc(pointerTipX, pointerY, 6, 0, Math.PI * 2);
  ctx.fillStyle = '#111827';
  ctx.fill();

  return canvas.toBuffer('image/png');
}

module.exports = { createWheel };
