// Nachtelijke back-up van de database en de foto's naar een map (bv. OneDrive).
const fs = require('fs');
const path = require('path');
const cron = require('node-cron');
const cfg = require('./config');
const { db, instelling, zetInstelling } = require('./db');

function backupMap() {
  return instelling('backup_map', cfg.backupMap) || '';
}

function stempel(d = new Date()) {
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}`;
}

// Kopieer enkel nieuwe of gewijzigde foto's (incrementeel).
function spiegelFotos(bron, doel) {
  let gekopieerd = 0;
  fs.mkdirSync(doel, { recursive: true });
  for (const e of fs.readdirSync(bron, { withFileTypes: true })) {
    const b = path.join(bron, e.name), d = path.join(doel, e.name);
    if (e.isDirectory()) { gekopieerd += spiegelFotos(b, d); continue; }
    const sb = fs.statSync(b);
    let kopieer = true;
    if (fs.existsSync(d)) {
      const sd = fs.statSync(d);
      kopieer = sd.size !== sb.size || sd.mtimeMs < sb.mtimeMs;
    }
    if (kopieer) { fs.copyFileSync(b, d); gekopieerd++; }
  }
  return gekopieerd;
}

async function maakBackup() {
  const map = backupMap();
  const start = Date.now();
  try {
    if (!map) throw new Error('Geen back-upmap ingesteld (Beheer → Back-up).');
    const dbMap = path.join(map, 'database');
    fs.mkdirSync(dbMap, { recursive: true });
    const doel = path.join(dbMap, `bandenvoorraad_${stempel()}.db`);
    await db.backup(doel); // veilige kopie, ook terwijl de app draait
    const fotos = spiegelFotos(cfg.fotoMap, path.join(map, 'fotos'));
    // Oude database-back-ups opruimen.
    const bewaar = Number(instelling('backup_bewaar_dagen', cfg.backupBewaarDagen)) || 30;
    const grens = Date.now() - bewaar * 86400000;
    for (const f of fs.readdirSync(dbMap)) {
      const fp = path.join(dbMap, f);
      if (/^bandenvoorraad_.*\.db$/.test(f) && fs.statSync(fp).mtimeMs < grens) fs.unlinkSync(fp);
    }
    const resultaat = { ok: true, tijdstip: new Date().toISOString(), bestand: doel, fotos, duur_ms: Date.now() - start };
    zetInstelling('backup_laatste', JSON.stringify(resultaat));
    console.log(`[back-up] OK → ${doel} (${fotos} nieuwe foto's)`);
    return resultaat;
  } catch (e) {
    const resultaat = { ok: false, tijdstip: new Date().toISOString(), fout: e.message };
    zetInstelling('backup_laatste', JSON.stringify(resultaat));
    console.error('[back-up] MISLUKT:', e.message);
    return resultaat;
  }
}

let taak = null;
function plan() {
  if (taak) taak.stop();
  const uur = instelling('backup_uur', cfg.backupUur) || '02:00';
  const [h, m] = uur.split(':').map(n => parseInt(n, 10));
  taak = cron.schedule(`${m || 0} ${h || 2} * * *`, () => { maakBackup(); });
  console.log(`[back-up] gepland elke dag om ${uur} → ${backupMap() || '(nog geen map ingesteld)'}`);
}

function status() {
  const laatste = instelling('backup_laatste');
  return {
    map: backupMap(),
    uur: instelling('backup_uur', cfg.backupUur),
    bewaar_dagen: Number(instelling('backup_bewaar_dagen', cfg.backupBewaarDagen)),
    laatste: laatste ? JSON.parse(laatste) : null
  };
}

module.exports = { maakBackup, plan, status };
