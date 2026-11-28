// Logica rond sets: lezen, zoeken, aanmaken, wijzigen, historiek.
const { db } = require('./db');
const waarschuwingen = require('./waarschuwingen');
const suggesties = require('./suggesties');

const TYPES = ['banden', 'velgen', 'wielen'];
const STATUSSEN = ['voorraad', 'gereserveerd', 'verkocht', 'gemonteerd', 'afgevoerd'];
const HERKOMST = ['inruil', 'stockwagen', 'aankoop', 'andere'];

// Velden op set-niveau die via de API mogen gewijzigd worden.
const SET_VELDEN = {
  type: 'tekst', aantal: 'int', locatie_rek: 'tekst', locatie_vak: 'tekst', status: 'tekst',
  herkomst: 'tekst', herkomst_ref: 'tekst', aankoopprijs: 'bedrag', verkoopprijs: 'bedrag',
  gemengd: 'bool', notities: 'tekst', schade: 'tekst',
  band_merk: 'tekst', band_model: 'tekst', seizoen: 'tekst', runflat: 'bool',
  velg_origineel: 'bool', velg_materiaal: 'tekst', velg_kleur: 'tekst', velg_afwerking: 'tekst',
  steekcirkel: 'tekst', naafgat: 'getal', tpms: 'bool', in_voorraad_sinds: 'tekst'
};
const AS_VELDEN = {
  band_breedte: 'int', band_hoogte: 'int', band_inch: 'int', band_c: 'bool',
  lastindex: 'tekst', snelheidsindex: 'tekst', xl: 'bool',
  velg_a_nummer: 'tekst', velg_diameter: 'int', velg_breedte: 'getal', velg_et: 'int'
};
const POS_VELDEN = { profiel_mm: 'getal', dot_week: 'int', dot_jaar: 'int' };

// Velden die niet-beheerders niet zien en niet mogen wijzigen.
const VERBORGEN = ['aankoopprijs', 'marge'];

const LABELS = {
  type: 'Type', aantal: 'Aantal', locatie_rek: 'Rek', locatie_vak: 'Vak', status: 'Status',
  herkomst: 'Herkomst', herkomst_ref: 'Herkomst ref.', aankoopprijs: 'Aankoopprijs', verkoopprijs: 'Verkoopprijs',
  gemengd: 'Gemengde maten', notities: 'Notities', schade: 'Schade', band_merk: 'Merk', band_model: 'Model',
  seizoen: 'Seizoen', runflat: 'Runflat', velg_origineel: 'Origineel MB', velg_materiaal: 'Materiaal',
  velg_kleur: 'Kleur', velg_afwerking: 'Afwerking', steekcirkel: 'Steekcirkel', naafgat: 'Naafgat',
  tpms: 'TPMS', in_voorraad_sinds: 'In voorraad sinds',
  band_breedte: 'Breedte', band_hoogte: 'Hoogte', band_inch: 'Inch', band_c: 'C-band',
  lastindex: 'Lastindex', snelheidsindex: 'Snelheidsindex', xl: 'XL',
  velg_a_nummer: 'A-nummer', velg_diameter: 'Velg inch', velg_breedte: 'Velg J', velg_et: 'ET',
  profiel_mm: 'Profiel', dot_week: 'DOT week', dot_jaar: 'DOT jaar', past_op: 'Past op'
};

function normaliseer(waarde, soort) {
  if (waarde === undefined) return undefined;
  if (waarde === null || waarde === '') return null;
  switch (soort) {
    case 'int': { const n = parseInt(String(waarde).replace(',', '.'), 10); return Number.isFinite(n) ? n : null; }
    case 'getal':
    case 'bedrag': {
      const n = parseFloat(String(waarde).replace(/\s/g, '').replace(',', '.'));
      if (!Number.isFinite(n)) return null;
      return soort === 'bedrag' ? Math.round(n * 100) / 100 : n;
    }
    case 'bool': return waarde === true || waarde === 1 || waarde === '1' || waarde === 'ja' || waarde === 'true' ? 1 : 0;
    default: { const t = String(waarde).trim(); return t === '' ? null : t; }
  }
}

// Posities op basis van het aantal stuks.
function positiesVoor(aantal) {
  if (aantal === 4) return ['LV', 'RV', 'LA', 'RA'];
  if (aantal === 5) return ['LV', 'RV', 'LA', 'RA', 'RES'];
  return Array.from({ length: Math.max(1, Math.min(aantal || 1, 8)) }, (_, i) => String(i + 1));
}
// Positie hoort bij vooras of achteras (voor gemengde maten).
function asVanPositie(p) {
  if (p === 'LV' || p === 'RV') return 'V';
  if (p === 'LA' || p === 'RA') return 'A';
  return null;
}

function bandMaat(a) {
  if (!a || !a.band_breedte) return '';
  return `${a.band_breedte}/${a.band_hoogte || '?'} R${a.band_inch || '?'}${a.band_c ? 'C' : ''}`;
}
function bandMaatVol(a) {
  const m = bandMaat(a);
  if (!m) return '';
  const idx = `${a.lastindex || ''}${a.snelheidsindex || ''}`;
  return [m, idx, a.xl ? 'XL' : ''].filter(Boolean).join(' ');
}
function velgMaat(a) {
  if (!a || (!a.velg_diameter && !a.velg_breedte)) return '';
  const j = a.velg_breedte != null ? String(a.velg_breedte).replace('.', ',') : '?';
  return `${j}J x ${a.velg_diameter || '?'}${a.velg_et != null ? ' ET' + a.velg_et : ''}`;
}

function heeftBanden(type) { return type === 'banden' || type === 'wielen'; }
function heeftVelgen(type) { return type === 'velgen' || type === 'wielen'; }

// ---------- Lezen ----------

function laadVolledig(id) {
  const s = db.prepare(`SELECT s.*, ga.naam AS aangemaakt_door_naam, gw.naam AS gewijzigd_door_naam
                        FROM sets s
                        LEFT JOIN gebruikers ga ON ga.id = s.aangemaakt_door
                        LEFT JOIN gebruikers gw ON gw.id = s.gewijzigd_door
                        WHERE s.id = ?`).get(id);
  if (!s) return null;
  const assen = db.prepare('SELECT * FROM assen WHERE set_id = ?').all(id);
  s.assen = {};
  for (const a of assen) { delete a.set_id; s.assen[a.as_code] = a; }
  s.posities = db.prepare('SELECT positie, profiel_mm, dot_week, dot_jaar FROM posities WHERE set_id = ? ORDER BY volgorde').all(id);
  s.fotos = db.prepare('SELECT id, bestand, volgorde FROM fotos WHERE set_id = ? ORDER BY volgorde, id').all(id);
  s.past_op = db.prepare('SELECT code FROM set_past_op WHERE set_id = ? ORDER BY code').all(id).map(r => r.code);
  verrijk(s);
  return s;
}

function verrijk(s) {
  const v = s.assen && s.assen.V, a = s.assen && s.assen.A;
  s.marge = (s.aankoopprijs != null && s.verkoopprijs != null) ? Math.round((s.verkoopprijs - s.aankoopprijs) * 100) / 100 : null;
  s.band_maat_v = heeftBanden(s.type) ? bandMaatVol(v) : '';
  s.band_maat_a = heeftBanden(s.type) ? bandMaatVol(a) : '';
  s.velg_maat_v = heeftVelgen(s.type) ? velgMaat(v) : '';
  s.velg_maat_a = heeftVelgen(s.type) ? velgMaat(a) : '';
  const profielen = (s.posities || []).map(p => p.profiel_mm).filter(x => x != null);
  s.profiel_min = profielen.length ? Math.min(...profielen) : null;
  s.omschrijving = omschrijving(s);
  s.waarschuwingen = waarschuwingen.bereken(s);
  return s;
}

function omschrijving(s) {
  const delen = [];
  const v = s.assen && s.assen.V, a = s.assen && s.assen.A;
  if (heeftBanden(s.type)) {
    const mv = bandMaat(v), ma = bandMaat(a);
    delen.push(s.gemengd && ma && ma !== mv ? `${mv} / ${ma}` : mv);
    if (s.band_merk) delen.push(s.band_merk + (s.band_model ? ' ' + s.band_model : ''));
    if (s.seizoen) delen.push({ zomer: 'zomer', winter: 'winter', allseason: 'all-season' }[s.seizoen]);
  }
  if (heeftVelgen(s.type)) {
    const vv = velgMaat(v), va = velgMaat(a);
    if (!heeftBanden(s.type) || !delen[0]) delen.push(s.gemengd && va && va !== vv ? `${vv} / ${va}` : vv);
    else delen.push(`velg ${v && v.velg_diameter ? v.velg_diameter + '"' : ''}`.trim());
    if (s.velg_origineel) delen.push('orig. MB');
  }
  return delen.filter(Boolean).join(' · ');
}

function voorGebruiker(s, gebruiker) {
  if (!s) return s;
  if (!gebruiker || !gebruiker.beheerder) for (const v of VERBORGEN) delete s[v];
  return s;
}

// Zoeken en filteren. Filters: q, type, seizoen, inch, maat, reeks, status, rek
function zoek(f, gebruiker) {
  const waar = [];
  const p = {};
  if (f.type && TYPES.includes(f.type)) { waar.push('s.type = @type'); p.type = f.type; }
  if (f.status === 'alle') {
    // geen filter
  } else if (f.status && STATUSSEN.includes(f.status)) {
    waar.push('s.status = @status'); p.status = f.status;
  } else if (f.status === 'actief' || !f.status) {
    waar.push(`s.status IN ('voorraad','gereserveerd')`);
  }
  if (f.seizoen) { waar.push('s.seizoen = @seizoen'); p.seizoen = f.seizoen; }
  if (f.rek) { waar.push('s.locatie_rek = @rek'); p.rek = f.rek; }
  if (f.inch) {
    waar.push('EXISTS (SELECT 1 FROM assen x WHERE x.set_id = s.id AND (x.band_inch = @inch OR x.velg_diameter = @inch))');
    p.inch = parseInt(f.inch, 10);
  }
  const maat = parseMaat(f.maat);
  if (maat) {
    waar.push(`EXISTS (SELECT 1 FROM assen x WHERE x.set_id = s.id AND x.band_breedte = @mb
               AND (@mh IS NULL OR x.band_hoogte = @mh) AND (@mi IS NULL OR x.band_inch = @mi))`);
    Object.assign(p, { mb: maat.b, mh: maat.h, mi: maat.i });
  }
  if (f.reeks && !f.suggesties) {
    waar.push('EXISTS (SELECT 1 FROM set_past_op po WHERE po.set_id = s.id AND po.code = @reeks)');
    p.reeks = f.reeks;
  }
  if (f.q && String(f.q).trim()) {
    const q = String(f.q).trim();
    const qMaat = parseMaat(q);
    const delen = [
      's.setnr LIKE @q', 's.band_merk LIKE @q', 's.band_model LIKE @q', 's.herkomst_ref LIKE @q',
      's.notities LIKE @q', 's.locatie_rek || s.locatie_vak LIKE @q',
      `EXISTS (SELECT 1 FROM assen x WHERE x.set_id = s.id AND replace(x.velg_a_nummer,' ','') LIKE @qa)`
    ];
    p.q = `%${q}%`;
    p.qa = `%${q.replace(/\s/g, '')}%`;
    // "17" of "B-17" → ook B-0017 vinden
    const nr = q.match(/^(?:b-?)?(\d{1,5})$/i);
    if (nr) { delen.push('s.setnr = @qnr'); p.qnr = 'B-' + nr[1].padStart(4, '0'); }
    if (qMaat) {
      delen.push(`EXISTS (SELECT 1 FROM assen x WHERE x.set_id = s.id AND x.band_breedte = @qb
                  AND (@qh IS NULL OR x.band_hoogte = @qh) AND (@qi IS NULL OR x.band_inch = @qi))`);
      Object.assign(p, { qb: qMaat.b, qh: qMaat.h, qi: qMaat.i });
    }
    waar.push('(' + delen.join(' OR ') + ')');
  }
  const sql = `SELECT s.* FROM sets s ${waar.length ? 'WHERE ' + waar.join(' AND ') : ''}
               ORDER BY s.id DESC LIMIT 5000`;
  const rijen = db.prepare(sql).all(p);
  if (!rijen.length) return [];

  // Gerelateerde gegevens in bulk ophalen.
  const ids = rijen.map(r => r.id);
  const lijst = `(${ids.join(',')})`;
  const assen = db.prepare(`SELECT * FROM assen WHERE set_id IN ${lijst}`).all();
  const pos = db.prepare(`SELECT set_id, positie, profiel_mm, dot_week, dot_jaar FROM posities WHERE set_id IN ${lijst} ORDER BY volgorde`).all();
  const fotos = db.prepare(`SELECT set_id, bestand FROM fotos WHERE set_id IN ${lijst} ORDER BY volgorde, id`).all();
  const past = db.prepare(`SELECT set_id, code FROM set_past_op WHERE set_id IN ${lijst} ORDER BY code`).all();
  const per = new Map(rijen.map(r => [r.id, Object.assign(r, { assen: {}, posities: [], past_op: [], foto: null, aantal_fotos: 0 })]));
  for (const a of assen) per.get(a.set_id).assen[a.as_code] = a;
  for (const x of pos) per.get(x.set_id).posities.push(x);
  for (const x of fotos) { const s = per.get(x.set_id); if (!s.foto) s.foto = x.bestand; s.aantal_fotos++; }
  for (const x of past) per.get(x.set_id).past_op.push(x.code);
  let resultaat = rijen.map(s => voorGebruiker(verrijk(s), gebruiker));
  if (f.reeks && f.suggesties) {
    // Handmatig aangeduid OF mogelijk passend volgens de pastabel / het A-nummer
    const cache = {};
    resultaat = resultaat.filter(s => {
      if (s.past_op.includes(f.reeks)) return true;
      const sug = suggesties.voorSet(s, cache).find(x => x.code === f.reeks);
      if (sug) s.suggestie = sug;
      return !!sug;
    });
  }
  if (f.waarschuwing) {
    resultaat = resultaat.filter(s => f.waarschuwing === 'alle' || f.waarschuwing === '1'
      ? s.waarschuwingen.length : s.waarschuwingen.some(w => w.code === f.waarschuwing));
  }
  return resultaat;
}

// "225/45 R18", "2254518", "225/45", "225 45 18", "235/65R16C" → {b,h,i}
function parseMaat(t) {
  if (!t) return null;
  const s = String(t).trim();
  let m = s.match(/^(\d{3})\s*[\/\s-]?\s*(\d{2})\s*(?:z?r|[\/\s-])?\s*(\d{2})\s*c?$/i);
  if (m) return { b: +m[1], h: +m[2], i: +m[3] };
  m = s.match(/^(\d{3})\s*[\/\s-]\s*(\d{2})$/);
  if (m) return { b: +m[1], h: +m[2], i: null };
  m = s.match(/^(\d{3})(\d{2})(\d{2})c?$/i);
  if (m) return { b: +m[1], h: +m[2], i: +m[3] };
  return null;
}

// ---------- Schrijven ----------

function volgendSetnr() {
  const r = db.prepare(`SELECT MAX(CAST(substr(setnr, 3) AS INTEGER)) AS n FROM sets WHERE setnr LIKE 'B-%'`).get();
  return 'B-' + String((r.n || 0) + 1).padStart(4, '0');
}

function valideer(d) {
  const fouten = [];
  if (d.type !== undefined && !TYPES.includes(d.type)) fouten.push('Ongeldig type');
  if (d.status !== undefined && d.status !== null && !STATUSSEN.includes(d.status)) fouten.push('Ongeldige status');
  if (d.herkomst !== undefined && d.herkomst !== null && !HERKOMST.includes(d.herkomst)) fouten.push('Ongeldige herkomst');
  if (d.seizoen != null && !['zomer', 'winter', 'allseason'].includes(d.seizoen)) fouten.push('Ongeldig seizoen');
  if (d.velg_materiaal != null && !['alu', 'staal'].includes(d.velg_materiaal)) fouten.push('Ongeldig materiaal');
  if (d.aantal != null && (d.aantal < 1 || d.aantal > 8)) fouten.push('Aantal moet tussen 1 en 8 liggen');
  return fouten;
}

// Maak een vlakke weergave voor het vergelijken (historiek).
function vlak(s) {
  const o = {};
  for (const k of Object.keys(SET_VELDEN)) o[k] = s[k] ?? null;
  for (const as of ['V', 'A']) {
    const a = (s.assen && s.assen[as]) || {};
    for (const k of Object.keys(AS_VELDEN)) o[`${as}.${k}`] = a[k] ?? null;
  }
  for (const p of s.posities || []) for (const k of Object.keys(POS_VELDEN)) o[`${p.positie}.${k}`] = p[k] ?? null;
  o.past_op = (s.past_op || []).join(', ') || null;
  return o;
}

function verschil(oud, nieuw) {
  const a = vlak(oud), b = vlak(nieuw);
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  const r = [];
  for (const k of keys) if ((a[k] ?? null) !== (b[k] ?? null)) r.push({ veld: k, oud: a[k] ?? null, nieuw: b[k] ?? null });
  return r;
}

function logHistoriek(setId, gebruikerId, actie, details) {
  db.prepare('INSERT INTO historiek (set_id, gebruiker_id, actie, details) VALUES (?, ?, ?, ?)')
    .run(setId, gebruikerId, actie, details ? JSON.stringify(details) : null);
}

// Schrijf assen, posities en past_op voor een set (volledig vervangen).
function schrijfOnderdelen(setId, d, bestaand) {
  const type = d.type ?? bestaand?.type;
  const gemengd = d.gemengd ?? bestaand?.gemengd ?? 0;

  if (d.assen !== undefined) {
    const V = {}, A = {};
    const inV = (d.assen && d.assen.V) || {}, inA = (d.assen && d.assen.A) || {};
    for (const [k, soort] of Object.entries(AS_VELDEN)) {
      V[k] = normaliseer(inV[k], soort) ?? null;
      A[k] = gemengd ? (normaliseer(inA[k], soort) ?? null) : V[k];
    }
    // Velden die niet bij het type horen leegmaken.
    for (const obj of [V, A]) {
      if (!heeftBanden(type)) for (const k of ['band_breedte', 'band_hoogte', 'band_inch', 'band_c', 'lastindex', 'snelheidsindex', 'xl']) obj[k] = null;
      if (!heeftVelgen(type)) for (const k of ['velg_a_nummer', 'velg_diameter', 'velg_breedte', 'velg_et']) obj[k] = null;
      if (obj.velg_a_nummer) obj.velg_a_nummer = obj.velg_a_nummer.toUpperCase().replace(/\s+/g, '');
      if (obj.snelheidsindex) obj.snelheidsindex = obj.snelheidsindex.toUpperCase();
    }
    db.prepare('DELETE FROM assen WHERE set_id = ?').run(setId);
    const ins = db.prepare(`INSERT INTO assen (set_id, as_code, ${Object.keys(AS_VELDEN).join(', ')})
                            VALUES (@set_id, @as_code, ${Object.keys(AS_VELDEN).map(k => '@' + k).join(', ')})`);
    ins.run({ set_id: setId, as_code: 'V', ...V });
    ins.run({ set_id: setId, as_code: 'A', ...A });
  }

  if (d.posities !== undefined || d.aantal !== undefined) {
    const aantal = d.aantal ?? bestaand?.aantal ?? 4;
    const namen = positiesVoor(aantal);
    const invoer = new Map((d.posities ?? bestaand?.posities ?? []).map(p => [String(p.positie), p]));
    db.prepare('DELETE FROM posities WHERE set_id = ?').run(setId);
    const ins = db.prepare(`INSERT INTO posities (set_id, positie, volgorde, profiel_mm, dot_week, dot_jaar)
                            VALUES (?, ?, ?, ?, ?, ?)`);
    namen.forEach((naam, i) => {
      const p = invoer.get(naam) || {};
      let jaar = normaliseer(p.dot_jaar, 'int');
      if (jaar != null && jaar < 100) jaar += 2000;
      const band = heeftBanden(type);
      ins.run(setId, naam, i,
        band ? normaliseer(p.profiel_mm, 'getal') : null,
        band ? normaliseer(p.dot_week, 'int') : null,
        band ? jaar : null);
    });
  }

  if (d.past_op !== undefined) {
    db.prepare('DELETE FROM set_past_op WHERE set_id = ?').run(setId);
    const ins = db.prepare('INSERT OR IGNORE INTO set_past_op (set_id, code) SELECT ?, code FROM modelreeksen WHERE code = ?');
    for (const c of d.past_op || []) ins.run(setId, String(c));
  }
}

function setVelden(d, gebruiker, bestaand) {
  const o = {};
  for (const [k, soort] of Object.entries(SET_VELDEN)) {
    if (d[k] === undefined) continue;
    if (VERBORGEN.includes(k) && !gebruiker.beheerder) continue; // aankoopprijs enkel door beheerder
    o[k] = normaliseer(d[k], soort);
  }
  const type = o.type ?? bestaand?.type;
  if (type && !heeftBanden(type)) Object.assign(o, { band_merk: null, band_model: null, seizoen: null, runflat: null });
  if (type && !heeftVelgen(type)) Object.assign(o, {
    velg_origineel: null, velg_materiaal: null, velg_kleur: null, velg_afwerking: null, steekcirkel: null, naafgat: null, tpms: null
  });
  return o;
}

const maak = db.transaction((d, gebruiker) => {
  const fouten = valideer(d);
  if (!d.type) fouten.push('Kies een type');
  if (fouten.length) return { fouten };
  const v = setVelden(d, gebruiker, null);
  v.setnr = volgendSetnr();
  v.aantal = v.aantal ?? 4;
  v.status = v.status ?? 'voorraad';
  v.aangemaakt_door = gebruiker.id;
  if (heeftVelgen(d.type)) {
    v.steekcirkel = v.steekcirkel ?? '5x112';
    v.naafgat = v.naafgat ?? 66.6;
  }
  const kolommen = Object.keys(v).filter(k => v[k] !== undefined);
  const r = db.prepare(`INSERT INTO sets (${kolommen.join(', ')}) VALUES (${kolommen.map(k => '@' + k).join(', ')})`).run(v);
  const id = r.lastInsertRowid;
  schrijfOnderdelen(id, { assen: d.assen || {}, posities: d.posities || [], past_op: d.past_op || [], aantal: v.aantal, type: d.type, gemengd: v.gemengd }, null);
  logHistoriek(id, gebruiker.id, 'aangemaakt', null);
  return { id };
});

const wijzig = db.transaction((id, d, gebruiker) => {
  const oud = laadVolledig(id);
  if (!oud) return { fout: 'Set niet gevonden', code: 404 };
  const fouten = valideer(d);
  if (fouten.length) return { fouten };
  const v = setVelden(d, gebruiker, oud);
  if (Object.keys(v).length) {
    const sets = Object.keys(v).map(k => `${k} = @${k}`).join(', ');
    db.prepare(`UPDATE sets SET ${sets} WHERE id = @id`).run({ ...v, id });
  }
  // Bij wijzigen van type of gemengd moeten assen opnieuw geschreven worden.
  const onderdelen = { ...d };
  if ((d.type !== undefined || d.gemengd !== undefined) && d.assen === undefined) onderdelen.assen = oud.assen;
  if (d.type !== undefined && d.posities === undefined) onderdelen.posities = oud.posities;
  schrijfOnderdelen(id, onderdelen, oud);
  const nieuw = laadVolledig(id);
  let diff = verschil(oud, nieuw);
  if (!diff.length) return { id, ongewijzigd: true };
  db.prepare(`UPDATE sets SET gewijzigd_door = ?, gewijzigd_op = datetime('now','localtime') WHERE id = ?`).run(gebruiker.id, id);
  const statusWissel = diff.length === 1 && diff[0].veld === 'status';
  logHistoriek(id, gebruiker.id, statusWissel ? 'status' : 'gewijzigd', diff);
  return { id };
});

function historiek(id, gebruiker) {
  const rijen = db.prepare(`SELECT h.tijdstip, h.actie, h.details, g.naam AS gebruiker
                            FROM historiek h LEFT JOIN gebruikers g ON g.id = h.gebruiker_id
                            WHERE h.set_id = ? ORDER BY h.id DESC`).all(id);
  return rijen.map(r => {
    let details = r.details ? JSON.parse(r.details) : [];
    if (!gebruiker.beheerder) details = details.filter(x => !VERBORGEN.includes(x.veld));
    details = details.map(x => ({ ...x, label: labelVoor(x.veld) }));
    return { ...r, details };
  }).filter(r => r.actie !== 'gewijzigd' || r.details.length);
}

function labelVoor(veld) {
  const m = veld.match(/^([A-Z0-9]+)\.(.+)$/);
  if (m) {
    const pre = m[1] === 'V' ? 'Vooras' : m[1] === 'A' ? 'Achteras' : m[1];
    return `${pre} – ${LABELS[m[2]] || m[2]}`;
  }
  return LABELS[veld] || veld;
}

// Snelkeuzes: meest gebruikte waarden + vaste standaardlijst.
const STANDAARD_MATEN = [
  '205/55 R16', '205/60 R16', '225/45 R17', '225/50 R17', '205/50 R17', '225/40 R18', '225/45 R18', '245/40 R18',
  '245/45 R18', '255/40 R18', '235/60 R18', '245/40 R19', '275/35 R19', '235/55 R19', '255/45 R19', '255/40 R20',
  '255/45 R20', '275/40 R20', '285/35 R20', '205/65 R16C', '225/55 R17C', '235/65 R16C', '235/60 R17C', '245/45 R18C'
];
const STANDAARD_MERKEN = ['Michelin', 'Continental', 'Pirelli', 'Bridgestone', 'Goodyear', 'Dunlop', 'Hankook', 'Vredestein', 'Nokian', 'Falken'];

function snelkeuzes() {
  const maten = db.prepare(`SELECT band_breedte b, band_hoogte h, band_inch i, band_c c, COUNT(*) n FROM assen
                            WHERE band_breedte IS NOT NULL GROUP BY b, h, i, c ORDER BY n DESC LIMIT 16`).all()
    .map(r => `${r.b}/${r.h} R${r.i}${r.c ? 'C' : ''}`);
  const merken = db.prepare(`SELECT band_merk m, COUNT(*) n FROM sets WHERE band_merk IS NOT NULL GROUP BY m ORDER BY n DESC LIMIT 12`).all().map(r => r.m);
  const rekken = db.prepare(`SELECT locatie_rek r, COUNT(*) n FROM sets WHERE locatie_rek IS NOT NULL GROUP BY r ORDER BY r`).all().map(r => r.r);
  const kleuren = db.prepare(`SELECT velg_kleur k, COUNT(*) n FROM sets WHERE velg_kleur IS NOT NULL GROUP BY k ORDER BY n DESC LIMIT 10`).all().map(r => r.k);
  const uniek = a => [...new Set(a)];
  return {
    maten: uniek([...maten, ...STANDAARD_MATEN]).slice(0, 28),
    merken: uniek([...merken, ...STANDAARD_MERKEN]).slice(0, 14),
    rekken,
    kleuren: uniek([...kleuren, 'zilver', 'zwart', 'antraciet', 'bicolor zwart/glanzend', 'bicolor grijs/glanzend']).slice(0, 10),
    snelheidsindex: ['H', 'V', 'W', 'Y', 'T', 'R'],
    inch: [15, 16, 17, 18, 19, 20, 21, 22],
    velgbreedte: [6.5, 7, 7.5, 8, 8.5, 9, 9.5, 10, 10.5]
  };
}

module.exports = {
  TYPES, STATUSSEN, HERKOMST, positiesVoor, asVanPositie, parseMaat,
  laadVolledig, zoek, heeftBanden, heeftVelgen, voorGebruiker, maak, wijzig, historiek, logHistoriek, snelkeuzes, bandMaat, velgMaat
};
