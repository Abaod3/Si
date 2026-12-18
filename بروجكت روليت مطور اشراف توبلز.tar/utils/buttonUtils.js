const { ActionRowBuilder, ButtonBuilder } = require('discord.js');
const MAX = 5;
function createActionRowFromButtons(buttons) { const rows = []; for (let i = 0; i < buttons.length; i += MAX) rows.push(new ActionRowBuilder().addComponents(buttons.slice(i, i + MAX))); return rows.slice(0, 5); }
function createButtonRows(buttons) { return createActionRowFromButtons(buttons); }
function paginateButtons(buttons, buttonsType, page = 0, disabled = false) {
  const perPage = 15;
  const totalPages = Math.max(1, Math.ceil(buttons.length / perPage));
  const safe = Math.max(0, Math.min(page, totalPages - 1));
  const pageButtons = buttons.slice(safe * perPage, (safe + 1) * perPage);
  const rows = [];
  for (let i = 0; i < pageButtons.length; i += 5) rows.push(new ActionRowBuilder().addComponents(pageButtons.slice(i, i + 5)));
  if (totalPages > 1) {
    const { ButtonBuilder, ButtonStyle } = require('discord.js');
    rows.push(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`paginate_${buttonsType}_previous_${safe}`).setLabel('السابق').setStyle(ButtonStyle.Primary).setDisabled(disabled || safe === 0),
      new ButtonBuilder().setCustomId(`paginate_${buttonsType}_next_${safe}`).setLabel('التالي').setStyle(ButtonStyle.Primary).setDisabled(disabled || safe === totalPages - 1),
      new ButtonBuilder().setCustomId(`paginate_${buttonsType}_page_${safe}`).setLabel(`${safe + 1}/${totalPages}`).setStyle(ButtonStyle.Secondary).setDisabled(true)
    ));
  }
  return { rows, page: safe, totalPages };
}
module.exports = { createButtonRows, paginateButtons, createActionRowFromButtons };


function disabledComponents(rows) {
  return (rows || []).map(row => {
    const components = (row.components || []).map(component => {
      try {
        return ButtonBuilder.from(component).setDisabled(true);
      } catch {
        return component;
      }
    });
    return new ActionRowBuilder().addComponents(components);
  });
}

module.exports.disabledComponents = disabledComponents;
