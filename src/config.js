// Configuratie: standaardwaarden, overschreven door config.json (naast server.js).
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');

const standaard = {
  poort: 8080,
  dataMap: path.join(ROOT, 'data'),
  backupMap: '',          // bv. "C:\\Users\\nico\\OneDrive - VAG\\Back-ups\\Bandenvoorraad"
  backupUur: '02:00',
  backupBewaarDagen: 30,
  basisUrl: ''            // bv. "http://192.168.1.50:8080" – gebruikt voor QR-codes
};

function laad() {
  const bestand = process.env.BANDEN_CONFIG || path.join(ROOT, 'config.json');
  let eigen = {};
  if (fs.existsSync(bestand)) {
    eigen = JSON.parse(fs.readFileSync(bestand, 'utf8'));
  }
  const cfg = { ...standaard, ...eigen };
  if (process.env.BANDEN_DATA) cfg.dataMap = process.env.BANDEN_DATA;
  if (process.env.BANDEN_POORT) cfg.poort = Number(process.env.BANDEN_POORT);
  cfg.dataMap = path.resolve(ROOT, cfg.dataMap);
  cfg.fotoMap = path.join(cfg.dataMap, 'fotos');
  cfg.dbPad = path.join(cfg.dataMap, 'bandenvoorraad.db');
  fs.mkdirSync(cfg.fotoMap, { recursive: true });
  return cfg;
}

module.exports = laad();
