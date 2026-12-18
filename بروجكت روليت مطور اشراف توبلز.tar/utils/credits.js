'use strict';

const CREDITS = Object.freeze({
  developer: 'date',
  youtube: 'https://www.youtube.com/@BlackDev_0',
  discord: 'https://discord.com/invite/mQAWTNrcNQ',
  notice: 'جميع الحقوق محفوظة للمبرمج date.'
});

function buildCreditsText() {
  return [
    '© **حقوق البوت**',
    '',
    `👨‍💻 **المبرمج:** ${CREDITS.developer}`,
    `📺 **YouTube:** ${CREDITS.youtube}`,
    `💬 **Discord:** ${CREDITS.discord}`,
    '',
    `🔒 ${CREDITS.notice}`
  ].join('\n');
}

module.exports = { CREDITS, buildCreditsText };
