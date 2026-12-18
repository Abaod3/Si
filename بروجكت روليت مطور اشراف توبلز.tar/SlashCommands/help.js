'use strict';

const { SlashCommandBuilder } = require('discord.js');

const text = [
  '### تبي تسوي روليت؟',
  '`-` +روليت',
  '### تبي توقف؟',
  '`-` +توقيف',
].join('\n');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('help')
    .setDescription('عرض مساعدة أوامر الرويلت'),
  async execute(interaction) {
    return interaction.reply({ content: text, ephemeral: true });
  }
};
