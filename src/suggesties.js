// Suggesties "mogelijk passend" op basis van de pastabel en het A-nummer.
// Altijd tonen als "mogelijk passend – controleer COC/EPC", nooit als zekerheid.
const { db } = require('./db');

const ET_TOLERANTIE = 3;    // mm buiten het ET-bereik nog aanvaarden
const J_TOLERANTIE = 0;     // velgbreedte moet binnen het bereik liggen

const heeftBanden = t => t === 'banden' || t === 'wielen';
const heeftVelgen = t => t === 'velgen' || t === 'wielen';

function normSteek(s) {
  return s ? String(s).toLowerCase().replace(/\s/g, '').replace(/[×*]/g, 'x').replace(',', '.') : null;
}
function normMaat(m) {
  // "225/45 R18", "225/45R18", "225/45 ZR18" → "225/45R18"; C-banden behouden de C
  return String(m || '').toUpperCase().replace(/\s/g, '').replace('ZR', 'R');
}
function maatVan(a) {
  if (!a || !a.band_breedte || !a.band_hoogte || !a.band_inch) return null;
  return `${a.band_breedte}/${a.band_hoogte}R${a.band_inch}${a.band_c ? 'C' : ''}`;
}
const num = v => (v === null || v === undefined || v === '' ? null : Number(String(v).replace(',', '.')));

function laadTabel() {
  const rijen = db.prepare(`SELECT p.*, m.naam AS reeks_naam FROM pastabel p
                            JOIN modelreeksen m ON m.code = p.code WHERE m.actief = 1
                            ORDER BY m.volgorde, p.velg_diameter, CASE p.as_code WHEN 'VA' THEN 0 WHEN 'V' THEN 1 ELSE 2 END`).all();
  const per = new Map();
  for (const r of rijen) {
    r.maten = (r.bandenmaten || '').split(',').map(normMaat).filter(Boolean);
    if (!per.has(r.code)) per.set(r.code, { code: r.code, naam: r.reeks_naam, rijen: [] });
    per.get(r.code).rijen.push(r);
  }
  return per;
}

// Past één as van de set op één tabelrij? Geeft null of een lijst opmerkingen terug.
function pastAs(set, as, rij) {
  const a = (set.assen && set.assen[as]) || {};
  const notities = [];
  if (heeftVelgen(set.type)) {
    const d = num(a.velg_diameter), j = num(a.velg_breedte), et = num(a.velg_et);
    if (!d || d !== rij.velg_diameter) return null;
    if (j != null && rij.velg_breedte_min != null && (j < rij.velg_breedte_min - J_TOLERANTIE || j > (rij.velg_breedte_max ?? rij.velg_breedte_min) + J_TOLERANTIE)) return null;
    if (et != null && rij.et_min != null) {
      const max = rij.et_max ?? rij.et_min;
      if (et < rij.et_min - ET_TOLERANTIE || et > max + ET_TOLERANTIE) return null;
      if (et < rij.et_min || et > max) notities.push(`ET${et} net buiten bereik ${rij.et_min}–${max}`);
    }
    if (j == null) notities.push('velgbreedte onbekend');
    if (et == null) notities.push('ET onbekend');
  }
  if (heeftBanden(set.type)) {
    const m = maatVan(a);
    if (!m) return null;
    if (!heeftVelgen(set.type) && Number(a.band_inch) !== rij.velg_diameter) return null;
    if (!heeftVelgen(set.type) && !rij.maten.length) return null;
    if (rij.maten.length && !rij.maten.includes(m)) {
      // C-band zonder C in de tabel (of omgekeerd) niet zomaar goedkeuren
      return null;
    }
  }
  return notities;
}

// Bereken suggesties voor een set (ook een nog niet opgeslagen set uit de wizard).
function voorSet(set, cache = {}) {
  if (!set || !set.type) return [];
  const tabel = cache.tabel || (cache.tabel = laadTabel());
  const steekSet = heeftVelgen(set.type) ? normSteek(set.steekcirkel) : null;
  const naafSet = heeftVelgen(set.type) ? num(set.naafgat) : null;
  const handmatig = new Set(set.past_op || []);
  const res = [];

  for (const reeks of tabel.values()) {
    let besteRijen = null, notities = [];
    // Velgen: steekcirkel en naafgat eerst
    const r0 = reeks.rijen[0];
    if (steekSet && r0.steekcirkel && normSteek(r0.steekcirkel) !== steekSet) continue;
    if (naafSet != null && r0.naafgat != null) {
      if (naafSet < r0.naafgat - 0.05) continue;
      if (naafSet > r0.naafgat + 0.05) notities.push(`naafgat ${naafSet} > ${r0.naafgat}: centreerringen nodig`);
    }
    const gemengd = !!set.gemengd;
    const kandidaten = [...new Set(reeks.rijen.map(r => r.velg_diameter))];
    for (const d of kandidaten) {
      const rijen = reeks.rijen.filter(r => r.velg_diameter === d);
      const voorRijen = rijen.filter(r => r.as_code === 'V' || r.as_code === 'VA');
      const achterRijen = rijen.filter(r => r.as_code === 'A' || r.as_code === 'VA');
      const zoek = (as, lijst) => { for (const r of lijst) { const n = pastAs(set, as, r); if (n) return { r, n }; } return null; };
      const v = zoek('V', voorRijen);
      const a = zoek(gemengd ? 'A' : 'V', achterRijen);
      if (v && a) { besteRijen = [...new Set([v.r, a.r])]; notities = [...notities, ...v.n, ...(a.r !== v.r ? a.n : [])]; break; }
    }
    if (!besteRijen) continue;
    res.push({
      code: reeks.code,
      naam: reeks.naam,
      bron: 'tabel',
      bevestigd: besteRijen.every(r => r.status === 'bevestigd'),
      reeds_aangeduid: handmatig.has(reeks.code),
      opmerkingen: [...new Set(notities)],
      rijen: besteRijen.map(r => r.id)
    });
  }

  // A-nummer: de 3 cijfers na de A wijzen op de modelreeks (bv. A206 401… → 206).
  if (heeftVelgen(set.type)) {
    const reeksen = cache.reeksen || (cache.reeksen = db.prepare('SELECT code, naam FROM modelreeksen WHERE actief = 1').all());
    for (const as of ['V', 'A']) {
      const nr = set.assen && set.assen[as] && set.assen[as].velg_a_nummer;
      const m = nr && String(nr).toUpperCase().replace(/\s/g, '').match(/^A?(\d{3})\d{3}\d{2}\d{2}/);
      if (!m) continue;
      for (const r of reeksen.filter(r => r.code.slice(1) === m[1])) {
        const bestaand = res.find(x => x.code === r.code);
        const tekst = `A-nummer wijst op reeks ${m[1]}`;
        if (bestaand) { if (!bestaand.opmerkingen.includes(tekst)) bestaand.opmerkingen.unshift(tekst); bestaand.anummer = true; }
        else res.push({ code: r.code, naam: r.naam, bron: 'anummer', bevestigd: false, reeds_aangeduid: handmatig.has(r.code), opmerkingen: [tekst], rijen: [], anummer: true });
      }
    }
  }
  // A-nummer-matches eerst, daarna bevestigde, daarna de rest.
  return res.sort((x, y) => (y.anummer ? 1 : 0) - (x.anummer ? 1 : 0) || (y.bevestigd ? 1 : 0) - (x.bevestigd ? 1 : 0));
}

module.exports = { voorSet, normSteek, normMaat };
