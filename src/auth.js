// Eenvoudige login: naam + pincode, sessie via cookie.
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { db } = require('./db');

const COOKIE = 'vag_sessie';
const SESSIE_DAGEN = 180; // telefoons in het magazijn blijven lang ingelogd

// Beperking tegen raden van pincodes: per naam max 8 pogingen per 10 min.
const pogingen = new Map();
function teVeelPogingen(naam) {
  const nu = Date.now();
  const lijst = (pogingen.get(naam) || []).filter(t => nu - t < 10 * 60 * 1000);
  pogingen.set(naam, lijst);
  return lijst.length >= 8;
}

function login(naam, pin) {
  naam = String(naam || '').trim();
  if (teVeelPogingen(naam.toLowerCase())) return { fout: 'Te veel pogingen. Probeer over 10 minuten opnieuw.' };
  const g = db.prepare('SELECT * FROM gebruikers WHERE naam = ? AND actief = 1').get(naam);
  if (!g || !bcrypt.compareSync(String(pin || ''), g.pin_hash)) {
    pogingen.get(naam.toLowerCase()).push(Date.now());
    return { fout: 'Naam of pincode klopt niet.' };
  }
  pogingen.delete(naam.toLowerCase());
  const token = crypto.randomBytes(32).toString('hex');
  db.prepare('INSERT INTO sessies (token, gebruiker_id) VALUES (?, ?)').run(token, g.id);
  return { token, gebruiker: publiek(g) };
}

function publiek(g) {
  return { id: g.id, naam: g.naam, rol: g.rol, beheerder: g.rol === 'beheerder' };
}

function geldigePin(pin) {
  return /^\d{4,8}$/.test(String(pin || ''));
}
function hashPin(pin) {
  return bcrypt.hashSync(String(pin), 10);
}

// Middleware: zet req.gebruiker als er een geldige sessie is.
function sessie(req, res, next) {
  const token = req.cookies[COOKIE];
  if (token) {
    const r = db.prepare(`SELECT g.* FROM sessies s JOIN gebruikers g ON g.id = s.gebruiker_id
                          WHERE s.token = ? AND g.actief = 1
                            AND s.laatst_gebruikt > datetime('now','localtime', ?)`)
      .get(token, `-${SESSIE_DAGEN} days`);
    if (r) {
      req.gebruiker = publiek(r);
      db.prepare(`UPDATE sessies SET laatst_gebruikt = datetime('now','localtime') WHERE token = ?`).run(token);
    }
  }
  next();
}

function vereist(req, res, next) {
  if (!req.gebruiker) return res.status(401).json({ fout: 'Niet ingelogd' });
  next();
}
function vereistBeheerder(req, res, next) {
  if (!req.gebruiker) return res.status(401).json({ fout: 'Niet ingelogd' });
  if (!req.gebruiker.beheerder) return res.status(403).json({ fout: 'Enkel voor beheerders' });
  next();
}

module.exports = { COOKIE, SESSIE_DAGEN, login, sessie, vereist, vereistBeheerder, geldigePin, hashPin, publiek };
