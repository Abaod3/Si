const { startRouletteGame } = require('../utils/rouletteService.js');
module.exports = {
  name: 'روليت',
  aliases: [],
  async execute(message) {
    return startRouletteGame(message);
  }
};
