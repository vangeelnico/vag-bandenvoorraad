// VAG N.V. – Bandenvoorraad
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const cookieParser = require('cookie-parser');
const multer = require('multer');

const cfg = require('./src/config');
const { db, instelling, zetInstelling } = require('./src/db');
const auth = require('./src/auth');
const sets = require('./src/sets');
const backup = require('./src/backup');
const integraties = require('./src/integraties');
const labels = require('./src/labels');
const exporteer = require('./src/export');
const waarschuwingen = require('./src/waarschuwingen');
const suggesties = require('./src/suggesties');

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));
app.use(cookieParser());
app.use(auth.sessie);

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024, files: 2 } });
const api = express.Router();

// Fouten in async handlers netjes teruggeven.
const h = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// ---------- Login ----------

api.get('/status', (req, res) => {
  const n = db.prepare('SELECT COUNT(*) n FROM gebruikers').get().n;
  res.json({ ingesteld: n > 0, gebruiker: req.gebruiker || null, integraties: integraties.overzicht() });
});

// Namen tonen op het loginscherm (tikken i.p.v. typen).
api.get('/login-namen', (req, res) => {
  res.json(db.prepare('SELECT naam FROM gebruikers WHERE actief = 1 ORDER BY naam').all().map(r => r.naam));
});

function zetCookie(res, token) {
  res.cookie(auth.COOKIE, token, { httpOnly: true, sameSite: 'lax', maxAge: auth.SESSIE_DAGEN * 86400000 });
}

// Eerste opstart: eerste gebruiker wordt beheerder.
api.post('/eerste-gebruiker', (req, res) => {
  const n = db.prepare('SELECT COUNT(*) n FROM gebruikers').get().n;
  if (n > 0) return res.status(400).json({ fout: 'Er zijn al gebruikers.' });
  const { naam, pin } = req.body || {};
  if (!naam || !String(naam).trim()) return res.status(400).json({ fout: 'Geef een naam in.' });
  if (!auth.geldigePin(pin)) return res.status(400).json({ fout: 'Pincode moet 4 tot 8 cijfers zijn.' });
  db.prepare(`INSERT INTO gebruikers (naam, pin_hash, rol) VALUES (?, ?, 'beheerder')`).run(String(naam).trim(), auth.hashPin(pin));
  const r = auth.login(naam, pin);
  zetCookie(res, r.token);
  res.json({ gebruiker: r.gebruiker });
});

api.post('/login', (req, res) => {
  const r = auth.login(req.body?.naam, req.body?.pin);
  if (r.fout) return res.status(401).json({ fout: r.fout });
  zetCookie(res, r.token);
  res.json({ gebruiker: r.gebruiker });
});

api.post('/logout', (req, res) => {
  const t = req.cookies[auth.COOKIE];
  if (t) db.prepare('DELETE FROM sessies WHERE token = ?').run(t);
  res.clearCookie(auth.COOKIE);
  res.json({ ok: true });
});

// Vanaf hier: ingelogd.
api.use(auth.vereist);

api.post('/mijn-pin', (req, res) => {
  const { oud, nieuw } = req.body || {};
  const g = db.prepare('SELECT * FROM gebruikers WHERE id = ?').get(req.gebruiker.id);
  if (!require('bcryptjs').compareSync(String(oud || ''), g.pin_hash)) return res.status(400).json({ fout: 'Huidige pincode klopt niet.' });
  if (!auth.geldigePin(nieuw)) return res.status(400).json({ fout: 'Pincode moet 4 tot 8 cijfers zijn.' });
  db.prepare('UPDATE gebruikers SET pin_hash = ? WHERE id = ?').run(auth.hashPin(nieuw), g.id);
  res.json({ ok: true });
});

// ---------- Sets ----------

api.get('/snelkeuzes', (req, res) => res.json(sets.snelkeuzes()));
api.get('/modelreeksen', (req, res) => {
  res.json(db.prepare('SELECT code, naam, categorie, bouwjaren FROM modelreeksen WHERE actief = 1 ORDER BY volgorde, code').all());
});

api.get('/sets', (req, res) => res.json(sets.zoek(req.query, req.gebruiker)));

// Laatste set van deze gebruiker (voor "kopieer vorige set").
api.get('/sets/vorige', (req, res) => {
  const r = db.prepare('SELECT id FROM sets WHERE aangemaakt_door = ? ORDER BY id DESC LIMIT 1').get(req.gebruiker.id)
         || db.prepare('SELECT id FROM sets ORDER BY id DESC LIMIT 1').get();
  if (!r) return res.status(404).json({ fout: 'Nog geen sets.' });
  res.json(sets.voorGebruiker(sets.laadVolledig(r.id), req.gebruiker));
});

function zoekId(param) {
  if (/^\d+$/.test(param)) return Number(param);
  const r = db.prepare('SELECT id FROM sets WHERE setnr = ?').get(String(param).toUpperCase());
  return r ? r.id : null;
}

api.get('/sets/:id', (req, res) => {
  const id = zoekId(req.params.id);
  const s = id && sets.laadVolledig(id);
  if (!s) return res.status(404).json({ fout: 'Set niet gevonden' });
  res.json(sets.voorGebruiker(s, req.gebruiker));
});

api.post('/sets', (req, res) => {
  const r = sets.maak(req.body || {}, req.gebruiker);
  if (r.fouten) return res.status(400).json({ fout: r.fouten.join(', ') });
  res.json(sets.voorGebruiker(sets.laadVolledig(r.id), req.gebruiker));
});

api.put('/sets/:id', (req, res) => {
  const id = zoekId(req.params.id);
  if (!id) return res.status(404).json({ fout: 'Set niet gevonden' });
  const r = sets.wijzig(id, req.body || {}, req.gebruiker);
  if (r.fouten) return res.status(400).json({ fout: r.fouten.join(', ') });
  if (r.fout) return res.status(r.code || 400).json({ fout: r.fout });
  res.json(sets.voorGebruiker(sets.laadVolledig(id), req.gebruiker));
});

api.post('/sets/:id/status', (req, res) => {
  const id = zoekId(req.params.id);
  if (!id) return res.status(404).json({ fout: 'Set niet gevonden' });
  const r = sets.wijzig(id, { status: req.body?.status }, req.gebruiker);
  if (r.fouten) return res.status(400).json({ fout: r.fouten.join(', ') });
  res.json(sets.voorGebruiker(sets.laadVolledig(id), req.gebruiker));
});

api.get('/sets/:id/historiek', (req, res) => {
  const id = zoekId(req.params.id);
  if (!id) return res.status(404).json({ fout: 'Set niet gevonden' });
  res.json(sets.historiek(id, req.gebruiker));
});

api.delete('/sets/:id', auth.vereistBeheerder, (req, res) => {
  const id = zoekId(req.params.id);
  if (!id) return res.status(404).json({ fout: 'Set niet gevonden' });
  db.prepare('DELETE FROM sets WHERE id = ?').run(id);
  fs.rmSync(path.join(cfg.fotoMap, String(id)), { recursive: true, force: true });
  res.json({ ok: true });
});

// ---------- Foto's ----------
// De gsm verkleint zelf: 'foto' (max ~1600 px) en 'thumb' (~400 px).

const TOEGELATEN = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' };

api.post('/sets/:id/fotos', upload.fields([{ name: 'foto', maxCount: 1 }, { name: 'thumb', maxCount: 1 }]), (req, res) => {
  const id = zoekId(req.params.id);
  if (!id) return res.status(404).json({ fout: 'Set niet gevonden' });
  const foto = req.files?.foto?.[0];
  if (!foto) return res.status(400).json({ fout: 'Geen foto ontvangen' });
  const ext = TOEGELATEN[foto.mimetype];
  if (!ext) return res.status(400).json({ fout: 'Enkel JPG, PNG of WebP' });
  const map = path.join(cfg.fotoMap, String(id));
  fs.mkdirSync(map, { recursive: true });
  const naam = `${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  fs.writeFileSync(path.join(map, naam + ext), foto.buffer);
  const thumb = req.files?.thumb?.[0];
  fs.writeFileSync(path.join(map, naam + '_t' + ext), thumb && TOEGELATEN[thumb.mimetype] ? thumb.buffer : foto.buffer);
  const volgorde = db.prepare('SELECT COALESCE(MAX(volgorde), -1) + 1 v FROM fotos WHERE set_id = ?').get(id).v;
  const r = db.prepare('INSERT INTO fotos (set_id, bestand, volgorde, aangemaakt_door) VALUES (?, ?, ?, ?)')
    .run(id, `${id}/${naam}${ext}`, volgorde, req.gebruiker.id);
  sets.logHistoriek(id, req.gebruiker.id, 'foto toegevoegd', null);
  res.json({ id: r.lastInsertRowid, bestand: `${id}/${naam}${ext}`, volgorde });
});

api.delete('/fotos/:id', (req, res) => {
  const f = db.prepare('SELECT * FROM fotos WHERE id = ?').get(req.params.id);
  if (!f) return res.status(404).json({ fout: 'Foto niet gevonden' });
  db.prepare('DELETE FROM fotos WHERE id = ?').run(f.id);
  const p = path.join(cfg.fotoMap, f.bestand);
  for (const x of [p, thumbPad(p)]) fs.rmSync(x, { force: true });
  sets.logHistoriek(f.set_id, req.gebruiker.id, 'foto verwijderd', null);
  res.json({ ok: true });
});

api.post('/sets/:id/fotos/volgorde', (req, res) => {
  const id = zoekId(req.params.id);
  const ids = (req.body?.ids || []).map(Number);
  const upd = db.prepare('UPDATE fotos SET volgorde = ? WHERE id = ? AND set_id = ?');
  db.transaction(() => ids.forEach((fid, i) => upd.run(i, fid, id)))();
  res.json({ ok: true });
});

function thumbPad(p) { return p.replace(/(\.[a-z]+)$/i, '_t$1'); }

// ---------- Suggesties & pastabel ----------

api.post('/suggesties', (req, res) => res.json(suggesties.voorSet(req.body || {})));
api.get('/sets/:id/suggesties', (req, res) => {
  const id = zoekId(req.params.id);
  const s = id && sets.laadVolledig(id);
  if (!s) return res.status(404).json({ fout: 'Set niet gevonden' });
  res.json(suggesties.voorSet(s));
});

api.get('/pastabel/overzicht', (req, res) => {
  res.json(db.prepare(`SELECT m.code, m.naam, m.categorie, m.bouwjaren, m.actief,
                         COUNT(p.id) AS rijen, SUM(p.status = 'bevestigd') AS bevestigd
                       FROM modelreeksen m LEFT JOIN pastabel p ON p.code = m.code
                       GROUP BY m.code ORDER BY m.volgorde, m.code`).all());
});

api.get('/pastabel', (req, res) => {
  res.json(db.prepare(`SELECT p.*, g.naam AS bevestigd_door_naam FROM pastabel p
                       LEFT JOIN gebruikers g ON g.id = p.bevestigd_door
                       WHERE p.code = ? ORDER BY p.velg_diameter, CASE p.as_code WHEN 'VA' THEN 0 WHEN 'V' THEN 1 ELSE 2 END`).all(String(req.query.code || '')));
});

function pastabelVelden(b) {
  const n = v => (v === '' || v == null ? null : Number(String(v).replace(',', '.')));
  const o = {
    as_code: ['V', 'A', 'VA'].includes(b.as_code) ? b.as_code : 'VA',
    velg_diameter: n(b.velg_diameter), velg_breedte_min: n(b.velg_breedte_min), velg_breedte_max: n(b.velg_breedte_max),
    et_min: n(b.et_min), et_max: n(b.et_max),
    bandenmaten: String(b.bandenmaten || '').split(/[,;\n]/).map(x => x.trim()).filter(Boolean).join(', ') || null,
    steekcirkel: (String(b.steekcirkel || '').trim() || null), naafgat: n(b.naafgat),
    opmerking: (String(b.opmerking || '').trim() || null)
  };
  if (!o.velg_diameter) return { fout: 'Vul de velgdiameter in.' };
  for (const k of ['velg_diameter', 'velg_breedte_min', 'velg_breedte_max', 'et_min', 'et_max', 'naafgat']) {
    if (o[k] != null && !Number.isFinite(o[k])) return { fout: `Ongeldige waarde voor ${k}` };
  }
  return { o };
}

api.post('/pastabel', (req, res) => {
  const b = req.body || {};
  if (!db.prepare('SELECT 1 FROM modelreeksen WHERE code = ?').get(b.code)) return res.status(400).json({ fout: 'Onbekende modelreeks' });
  const { o, fout } = pastabelVelden(b);
  if (fout) return res.status(400).json({ fout });
  const r = db.prepare(`INSERT INTO pastabel (code, as_code, velg_diameter, velg_breedte_min, velg_breedte_max, et_min, et_max, bandenmaten, steekcirkel, naafgat, opmerking)
                        VALUES (@code, @as_code, @velg_diameter, @velg_breedte_min, @velg_breedte_max, @et_min, @et_max, @bandenmaten, @steekcirkel, @naafgat, @opmerking)`)
    .run({ ...o, code: b.code });
  res.json({ id: r.lastInsertRowid });
});

// Wijzigen zet de rij terug op "na te kijken", tenzij meteen bevestigd wordt.
api.put('/pastabel/:id', (req, res) => {
  const { o, fout } = pastabelVelden(req.body || {});
  if (fout) return res.status(400).json({ fout });
  const bevestig = !!req.body.bevestig;
  const r = db.prepare(`UPDATE pastabel SET as_code=@as_code, velg_diameter=@velg_diameter, velg_breedte_min=@velg_breedte_min,
                          velg_breedte_max=@velg_breedte_max, et_min=@et_min, et_max=@et_max, bandenmaten=@bandenmaten,
                          steekcirkel=@steekcirkel, naafgat=@naafgat, opmerking=@opmerking,
                          status=@status, bevestigd_door=@door, bevestigd_op=CASE WHEN @door IS NULL THEN NULL ELSE datetime('now','localtime') END
                        WHERE id=@id`)
    .run({ ...o, id: req.params.id, status: bevestig ? 'bevestigd' : 'na_te_kijken', door: bevestig ? req.gebruiker.id : null });
  if (!r.changes) return res.status(404).json({ fout: 'Rij niet gevonden' });
  res.json({ ok: true });
});

api.post('/pastabel/:id/bevestig', (req, res) => {
  const r = db.prepare(`UPDATE pastabel SET status='bevestigd', bevestigd_door=?, bevestigd_op=datetime('now','localtime') WHERE id=?`)
    .run(req.gebruiker.id, req.params.id);
  if (!r.changes) return res.status(404).json({ fout: 'Rij niet gevonden' });
  res.json({ ok: true });
});

api.post('/pastabel/reeks/:code/bevestig', (req, res) => {
  const r = db.prepare(`UPDATE pastabel SET status='bevestigd', bevestigd_door=?, bevestigd_op=datetime('now','localtime')
                        WHERE code=? AND status='na_te_kijken'`).run(req.gebruiker.id, req.params.code);
  res.json({ ok: true, aantal: r.changes });
});

api.delete('/pastabel/:id', auth.vereistBeheerder, (req, res) => {
  db.prepare('DELETE FROM pastabel WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

api.post('/modelreeksen', auth.vereistBeheerder, (req, res) => {
  const b = req.body || {};
  const code = String(b.code || '').trim().toUpperCase();
  if (!/^[A-Z]\d{3}[A-Z]?$/.test(code)) return res.status(400).json({ fout: 'Code zoals W206, X254 of W907.' });
  if (!String(b.naam || '').trim()) return res.status(400).json({ fout: 'Geef een naam.' });
  try {
    const v = db.prepare('SELECT COALESCE(MAX(volgorde), 0) + 1 v FROM modelreeksen').get().v;
    db.prepare('INSERT INTO modelreeksen (code, naam, categorie, bouwjaren, volgorde) VALUES (?, ?, ?, ?, ?)')
      .run(code, String(b.naam).trim(), b.categorie === 'LCV' ? 'LCV' : 'PW', String(b.bouwjaren || '').trim() || null, v);
  } catch (e) { return res.status(400).json({ fout: 'Die modelreeks bestaat al.' }); }
  res.json({ ok: true });
});

api.put('/modelreeksen/:code', auth.vereistBeheerder, (req, res) => {
  const m = db.prepare('SELECT * FROM modelreeksen WHERE code = ?').get(req.params.code);
  if (!m) return res.status(404).json({ fout: 'Modelreeks niet gevonden' });
  const b = req.body || {};
  db.prepare('UPDATE modelreeksen SET naam = ?, categorie = ?, bouwjaren = ?, actief = ? WHERE code = ?').run(
    b.naam !== undefined ? String(b.naam).trim() || m.naam : m.naam,
    b.categorie !== undefined ? (b.categorie === 'LCV' ? 'LCV' : 'PW') : m.categorie,
    b.bouwjaren !== undefined ? (String(b.bouwjaren).trim() || null) : m.bouwjaren,
    b.actief !== undefined ? (b.actief ? 1 : 0) : m.actief, m.code);
  res.json({ ok: true });
});

// ---------- Labels & export ----------

// Sets kiezen via ?ids=1,2,B-0003 of anders via de lijstfilters (max 200 voor labels).
function kiesSets(req, max) {
  if (req.query.ids) {
    return String(req.query.ids).split(',').map(x => zoekId(x.trim())).filter(Boolean)
      .map(id => sets.laadVolledig(id)).filter(Boolean).slice(0, max);
  }
  return sets.zoek(req.query, req.gebruiker).slice(0, max);
}

api.get('/labels/instellingen', (req, res) => {
  const o = labels.instellingen();
  res.json({ zebra: !!o.ip, breedte: o.breedte, hoogte: o.hoogte });
});

api.get('/labels.zpl', (req, res) => {
  const lijst = kiesSets(req, 200);
  if (!lijst.length) return res.status(404).json({ fout: 'Geen sets gekozen' });
  res.setHeader('Content-Type', 'application/octet-stream');
  res.setHeader('Content-Disposition', `attachment; filename="labels_${lijst.length === 1 ? lijst[0].setnr : lijst.length + '_sets'}.zpl"`);
  res.send(labels.zpl(lijst, labels.basisUrl(req)));
});

api.post('/labels/print', h(async (req, res) => {
  const ids = (req.body?.ids || []).map(x => zoekId(String(x))).filter(Boolean);
  const lijst = ids.map(id => sets.laadVolledig(id)).filter(Boolean).slice(0, 200);
  if (!lijst.length) return res.status(400).json({ fout: 'Geen sets gekozen' });
  try {
    await labels.stuurNaarPrinter(labels.zpl(lijst, labels.basisUrl(req)));
  } catch (e) {
    return res.status(502).json({ fout: e.message });
  }
  for (const s of lijst) sets.logHistoriek(s.id, req.gebruiker.id, 'label afgedrukt', null);
  res.json({ ok: true, aantal: lijst.length });
}));

api.get('/export', h(async (req, res) => {
  const lijst = sets.zoek(req.query, req.gebruiker);
  const b = req.gebruiker.beheerder;
  const filterTekst = Object.entries(req.query).filter(([k, v]) => v && k !== 'formaat').map(([k, v]) => `${k}: ${v}`).join(', ');
  const stamp = new Date().toISOString().slice(0, 10);
  if (req.query.formaat === 'csv') {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="bandenvoorraad_${stamp}.csv"`);
    return res.send(exporteer.csv(lijst, b));
  }
  const buf = await exporteer.xlsx(lijst, b, filterTekst);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="bandenvoorraad_${stamp}.xlsx"`);
  res.send(Buffer.from(buf));
}));

// ---------- Beheer ----------

api.get('/gebruikers', auth.vereistBeheerder, (req, res) => {
  res.json(db.prepare('SELECT id, naam, rol, actief, aangemaakt_op FROM gebruikers ORDER BY naam').all());
});

api.post('/gebruikers', auth.vereistBeheerder, (req, res) => {
  const { naam, pin, rol } = req.body || {};
  if (!naam || !String(naam).trim()) return res.status(400).json({ fout: 'Geef een naam in.' });
  if (!auth.geldigePin(pin)) return res.status(400).json({ fout: 'Pincode moet 4 tot 8 cijfers zijn.' });
  try {
    db.prepare('INSERT INTO gebruikers (naam, pin_hash, rol) VALUES (?, ?, ?)')
      .run(String(naam).trim(), auth.hashPin(pin), rol === 'beheerder' ? 'beheerder' : 'gebruiker');
  } catch (e) {
    return res.status(400).json({ fout: 'Die naam bestaat al.' });
  }
  res.json({ ok: true });
});

api.put('/gebruikers/:id', auth.vereistBeheerder, (req, res) => {
  const g = db.prepare('SELECT * FROM gebruikers WHERE id = ?').get(req.params.id);
  if (!g) return res.status(404).json({ fout: 'Gebruiker niet gevonden' });
  const { pin, rol, actief } = req.body || {};
  const nieuweRol = rol === undefined ? g.rol : (rol === 'beheerder' ? 'beheerder' : 'gebruiker');
  const nieuwActief = actief === undefined ? g.actief : (actief ? 1 : 0);
  // Laatste beheerder niet weghalen.
  if (g.rol === 'beheerder' && (nieuweRol !== 'beheerder' || !nieuwActief)) {
    const n = db.prepare(`SELECT COUNT(*) n FROM gebruikers WHERE rol = 'beheerder' AND actief = 1 AND id != ?`).get(g.id).n;
    if (n === 0) return res.status(400).json({ fout: 'Er moet minstens één actieve beheerder blijven.' });
  }
  if (pin !== undefined && pin !== '') {
    if (!auth.geldigePin(pin)) return res.status(400).json({ fout: 'Pincode moet 4 tot 8 cijfers zijn.' });
    db.prepare('UPDATE gebruikers SET pin_hash = ? WHERE id = ?').run(auth.hashPin(pin), g.id);
  }
  db.prepare('UPDATE gebruikers SET rol = ?, actief = ? WHERE id = ?').run(nieuweRol, nieuwActief, g.id);
  if (!nieuwActief) db.prepare('DELETE FROM sessies WHERE gebruiker_id = ?').run(g.id);
  res.json({ ok: true });
});

api.get('/backup', auth.vereistBeheerder, (req, res) => res.json(backup.status()));
api.post('/backup/nu', auth.vereistBeheerder, h(async (req, res) => res.json(await backup.maakBackup())));

api.put('/instellingen', auth.vereistBeheerder, (req, res) => {
  const b = req.body || {};
  if (b.backup_map !== undefined) {
    const map = String(b.backup_map).trim();
    if (map) {
      try { fs.mkdirSync(map, { recursive: true }); fs.accessSync(map, fs.constants.W_OK); }
      catch (e) { return res.status(400).json({ fout: `Kan niet schrijven naar die map: ${e.message}` }); }
    }
    zetInstelling('backup_map', map);
  }
  if (b.backup_uur !== undefined) {
    if (!/^([01]?\d|2[0-3]):[0-5]\d$/.test(b.backup_uur)) return res.status(400).json({ fout: 'Uur als UU:MM, bv. 02:00' });
    zetInstelling('backup_uur', b.backup_uur);
  }
  if (b.backup_bewaar_dagen !== undefined) zetInstelling('backup_bewaar_dagen', Math.max(1, parseInt(b.backup_bewaar_dagen, 10) || 30));
  if (b.basis_url !== undefined) zetInstelling('basis_url', String(b.basis_url).trim().replace(/\/+$/, ''));
  if (b.zebra_ip !== undefined) {
    const ip = String(b.zebra_ip).trim();
    if (ip && !/^[a-z0-9.-]+$/i.test(ip)) return res.status(400).json({ fout: 'Ongeldig IP-adres of hostnaam voor de printer.' });
    zetInstelling('zebra_ip', ip);
  }
  if (b.zebra_dpi !== undefined) zetInstelling('zebra_dpi', [203, 300, 600].includes(Number(b.zebra_dpi)) ? Number(b.zebra_dpi) : 203);
  for (const k of ['label_breedte_mm', 'label_hoogte_mm']) {
    if (b[k] !== undefined) zetInstelling(k, Math.min(200, Math.max(30, parseInt(b[k], 10) || 100)));
  }
  if (b.grenzen) {
    for (const k of Object.keys(waarschuwingen.STANDAARD)) {
      if (b.grenzen[k] === undefined) continue;
      const w = parseFloat(String(b.grenzen[k]).replace(',', '.'));
      zetInstelling('grens_' + k, Number.isFinite(w) && w >= 0 ? w : '');
    }
    waarschuwingen.resetCache();
  }
  backup.plan();
  res.json({ ok: true, backup: backup.status(), basis_url: instelling('basis_url', cfg.basisUrl) });
});

api.get('/instellingen', auth.vereistBeheerder, (req, res) => {
  const l = labels.instellingen();
  res.json({
    backup: backup.status(), basis_url: instelling('basis_url', cfg.basisUrl) || '', adressen: lokaleAdressen(),
    zebra_ip: l.ip, zebra_dpi: l.dpi, label_breedte_mm: l.breedte, label_hoogte_mm: l.hoogte,
    grenzen: waarschuwingen.grenzen()
  });
});

// ---------- Integraties (later) ----------
api.get('/wagen', h(async (req, res) => {
  res.json(await integraties.bbt.zoekWagen({ nummerplaat: req.query.plaat, chassisnummer: req.query.vin }));
}));

api.use((req, res) => res.status(404).json({ fout: 'Onbekende API-route' }));
app.use('/api', api);

// Foto's enkel voor ingelogde gebruikers.
app.use('/fotos', auth.vereist, express.static(cfg.fotoMap, { maxAge: '30d', immutable: true }));

// Labels als printbare HTML-pagina (100x100 mm per pagina).
app.get('/labels', h(async (req, res) => {
  if (!req.gebruiker) return res.redirect('/#/login');
  const lijst = kiesSets(req, 200);
  if (!lijst.length) return res.status(404).send('Geen sets gekozen.');
  res.type('html').send(await labels.html(lijst, labels.basisUrl(req)));
}));

// QR-code van een set → open de set in de app.
app.get('/s/:setnr', (req, res) => res.redirect(`/#/set/${encodeURIComponent(req.params.setnr.toUpperCase())}`));

app.use(express.static(path.join(__dirname, 'public'), {
  setHeaders: (res, p) => { if (/\.(html|js|css|webmanifest)$/.test(p)) res.setHeader('Cache-Control', 'no-cache'); }
}));

app.use((err, req, res, next) => {
  console.error(err);
  if (err instanceof multer.MulterError) return res.status(400).json({ fout: `Upload mislukt: ${err.message}` });
  res.status(500).json({ fout: 'Er liep iets mis op de server.' });
});

function lokaleAdressen() {
  const r = [];
  for (const lijst of Object.values(os.networkInterfaces())) {
    for (const a of lijst || []) if (a.family === 'IPv4' && !a.internal) r.push(`http://${a.address}:${cfg.poort}`);
  }
  return r;
}

if (require.main === module) {
  app.listen(cfg.poort, '0.0.0.0', () => {
    console.log(`Bandenvoorraad VAG N.V. draait op poort ${cfg.poort}`);
    console.log(`  Op deze pc:     http://localhost:${cfg.poort}`);
    for (const a of lokaleAdressen()) console.log(`  Via het netwerk: ${a}`);
    console.log(`  Data:           ${cfg.dataMap}`);
    backup.plan();
  });
}

module.exports = app;
