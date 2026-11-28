// Centrale plek voor externe koppelingen. De app vraagt hier op welke actief zijn.
const bbt = require('./bbt');
const wheelsize = require('./wheelsize');

module.exports = {
  bbt,
  wheelsize,
  overzicht: () => ({ bbt: bbt.actief, wheelsize: wheelsize.actief })
};
