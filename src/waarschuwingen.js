// Automatische waarschuwingen per set: profiel, DOT-leeftijd en tijd in voorraad.
const { instelling } = require('./db');

const STANDAARD = {
  profiel_wettelijk: 1.6,
  profiel_zomer: 3,
  profiel_winter: 4,     // geldt ook voor all-season
  dot_max_jaar: 6,
  voorraad_max_maanden: 12
};

let cache = null, cacheTijd = 0;
function grenzen() {
  if (cache && Date.now() - cacheTijd < 10000) return cache;
  const g = {};
  for (const [k, v] of Object.entries(STANDAARD)) {
    const w = parseFloat(String(instelling('grens_' + k, '')).replace(',', '.'));
    g[k] = Number.isFinite(w) ? w : v;
  }
  cache = g; cacheTijd = Date.now();
  return g;
}
function resetCache() { cache = null; }

// Productiedatum (maandag van de DOT-week, ongeveer).
function dotDatum(week, jaar) {
  if (!week || !jaar) return null;
  const jan4 = new Date(jaar, 0, 4);
  const maandag = new Date(jan4);
  maandag.setDate(jan4.getDate() - ((jan4.getDay() + 6) % 7) + (week - 1) * 7);
  return maandag;
}

function maandenSinds(datumTekst, nu = new Date()) {
  if (!datumTekst) return 0;
  const [j, m, d] = datumTekst.slice(0, 10).split('-').map(Number);
  let n = (nu.getFullYear() - j) * 12 + (nu.getMonth() + 1 - m);
  if (nu.getDate() < d) n--;
  return n;
}

const mm = x => String(x).replace('.', ',');

function bereken(s, nu = new Date()) {
  const g = grenzen();
  const lijst = [];
  const banden = s.type === 'banden' || s.type === 'wielen';
  const actief = s.status === 'voorraad' || s.status === 'gereserveerd';

  if (banden) {
    const pos = (s.posities || []).filter(p => p.profiel_mm != null);
    const wettelijk = pos.filter(p => p.profiel_mm < g.profiel_wettelijk);
    if (wettelijk.length) {
      lijst.push({ code: 'wettelijk', ernst: 'rood',
        tekst: `Profiel onder het wettelijk minimum (${mm(g.profiel_wettelijk)} mm): ${wettelijk.map(p => `${p.positie} ${mm(p.profiel_mm)} mm`).join(', ')}` });
    }
    const grens = s.seizoen === 'zomer' ? g.profiel_zomer : g.profiel_winter;
    const laag = pos.filter(p => p.profiel_mm >= g.profiel_wettelijk && p.profiel_mm < grens);
    if (laag.length) {
      const sz = s.seizoen === 'zomer' ? 'zomer' : s.seizoen === 'allseason' ? 'all-season' : 'winter';
      lijst.push({ code: 'profiel', ernst: 'oranje',
        tekst: `Profiel laag (< ${mm(grens)} mm ${s.seizoen ? sz : ''}): ${laag.map(p => `${p.positie} ${mm(p.profiel_mm)} mm`).join(', ')}`.replace('  ', ' ') });
    }
    const grensDatum = new Date(nu);
    grensDatum.setFullYear(grensDatum.getFullYear() - g.dot_max_jaar);
    const oud = (s.posities || []).filter(p => { const d = dotDatum(p.dot_week, p.dot_jaar); return d && d < grensDatum; });
    if (oud.length) {
      lijst.push({ code: 'dot', ernst: 'oranje',
        tekst: `Banden ouder dan ${g.dot_max_jaar} jaar: ${oud.map(p => `${p.positie} DOT ${String(p.dot_week).padStart(2, '0')}/${p.dot_jaar}`).join(', ')}` });
    }
  }
  if (actief) {
    const m = maandenSinds(s.in_voorraad_sinds, nu);
    if (m >= g.voorraad_max_maanden) lijst.push({ code: 'stock', ernst: 'oranje', tekst: `Al ${m} maanden in voorraad` });
  }
  return lijst;
}

module.exports = { bereken, grenzen, resetCache, STANDAARD, dotDatum };
