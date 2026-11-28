// Database: schema, migraties en startgegevens.
const Database = require('better-sqlite3');
const cfg = require('./config');
const modelreeksen = require('./modelreeksen');

const db = new Database(cfg.dbPad);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

// Elke migratie draait één keer; nieuwe wijzigingen achteraan toevoegen.
const migraties = [
  `
  CREATE TABLE gebruikers (
    id            INTEGER PRIMARY KEY,
    naam          TEXT NOT NULL UNIQUE COLLATE NOCASE,
    pin_hash      TEXT NOT NULL,
    rol           TEXT NOT NULL DEFAULT 'gebruiker' CHECK (rol IN ('beheerder','gebruiker')),
    actief        INTEGER NOT NULL DEFAULT 1,
    aangemaakt_op TEXT NOT NULL DEFAULT (datetime('now','localtime'))
  );

  CREATE TABLE sessies (
    token           TEXT PRIMARY KEY,
    gebruiker_id    INTEGER NOT NULL REFERENCES gebruikers(id) ON DELETE CASCADE,
    aangemaakt_op   TEXT NOT NULL DEFAULT (datetime('now','localtime')),
    laatst_gebruikt TEXT NOT NULL DEFAULT (datetime('now','localtime'))
  );

  CREATE TABLE sets (
    id              INTEGER PRIMARY KEY,
    setnr           TEXT NOT NULL UNIQUE,
    type            TEXT NOT NULL CHECK (type IN ('banden','velgen','wielen')),
    aantal          INTEGER NOT NULL DEFAULT 4,
    locatie_rek     TEXT,
    locatie_vak     TEXT,
    status          TEXT NOT NULL DEFAULT 'voorraad'
                    CHECK (status IN ('voorraad','gereserveerd','verkocht','gemonteerd','afgevoerd')),
    herkomst        TEXT CHECK (herkomst IN ('inruil','stockwagen','aankoop','andere')),
    herkomst_ref    TEXT,
    aankoopprijs    REAL,
    verkoopprijs    REAL,
    gemengd         INTEGER NOT NULL DEFAULT 0,
    notities        TEXT,
    schade          TEXT,
    -- banden (geldt voor de hele set)
    band_merk       TEXT,
    band_model      TEXT,
    seizoen         TEXT CHECK (seizoen IN ('zomer','winter','allseason')),
    runflat         INTEGER,
    -- velgen (geldt voor de hele set)
    velg_origineel  INTEGER,
    velg_materiaal  TEXT CHECK (velg_materiaal IN ('alu','staal')),
    velg_kleur      TEXT,
    velg_afwerking  TEXT,
    steekcirkel     TEXT,
    naafgat         REAL,
    tpms            INTEGER,
    in_voorraad_sinds TEXT NOT NULL DEFAULT (date('now','localtime')),
    aangemaakt_door INTEGER REFERENCES gebruikers(id),
    aangemaakt_op   TEXT NOT NULL DEFAULT (datetime('now','localtime')),
    gewijzigd_door  INTEGER REFERENCES gebruikers(id),
    gewijzigd_op    TEXT
  );

  -- Maten per as: altijd twee rijen (V en A). Niet-gemengde set = twee gelijke rijen.
  CREATE TABLE assen (
    set_id          INTEGER NOT NULL REFERENCES sets(id) ON DELETE CASCADE,
    as_code         TEXT NOT NULL CHECK (as_code IN ('V','A')),
    band_breedte    INTEGER,
    band_hoogte     INTEGER,
    band_inch       INTEGER,
    band_c          INTEGER,           -- C = bestelwagenband (bv. 235/65 R16C)
    lastindex       TEXT,              -- tekst, want bv. "121/119" bij C-banden
    snelheidsindex  TEXT,
    xl              INTEGER,
    velg_a_nummer   TEXT,
    velg_diameter   INTEGER,
    velg_breedte    REAL,              -- J
    velg_et         INTEGER,
    PRIMARY KEY (set_id, as_code)
  );

  CREATE TABLE posities (
    set_id      INTEGER NOT NULL REFERENCES sets(id) ON DELETE CASCADE,
    positie     TEXT NOT NULL,         -- LV, RV, LA, RA, RES of 1, 2, ...
    volgorde    INTEGER NOT NULL,
    profiel_mm  REAL,
    dot_week    INTEGER,
    dot_jaar    INTEGER,
    PRIMARY KEY (set_id, positie)
  );

  CREATE TABLE fotos (
    id            INTEGER PRIMARY KEY,
    set_id        INTEGER NOT NULL REFERENCES sets(id) ON DELETE CASCADE,
    bestand       TEXT NOT NULL,
    volgorde      INTEGER NOT NULL DEFAULT 0,
    aangemaakt_door INTEGER REFERENCES gebruikers(id),
    aangemaakt_op TEXT NOT NULL DEFAULT (datetime('now','localtime'))
  );

  CREATE TABLE modelreeksen (
    code       TEXT PRIMARY KEY,
    naam       TEXT NOT NULL,
    categorie  TEXT NOT NULL CHECK (categorie IN ('PW','LCV')),
    bouwjaren  TEXT,
    volgorde   INTEGER NOT NULL DEFAULT 0,
    actief     INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE set_past_op (
    set_id  INTEGER NOT NULL REFERENCES sets(id) ON DELETE CASCADE,
    code    TEXT NOT NULL REFERENCES modelreeksen(code) ON UPDATE CASCADE,
    PRIMARY KEY (set_id, code)
  );

  -- Pastabel voor suggesties (fase 3). Elke rij start als 'na te kijken'.
  CREATE TABLE pastabel (
    id              INTEGER PRIMARY KEY,
    code            TEXT NOT NULL REFERENCES modelreeksen(code) ON UPDATE CASCADE,
    as_code         TEXT NOT NULL DEFAULT 'VA' CHECK (as_code IN ('V','A','VA')),
    velg_diameter   INTEGER,
    velg_breedte_min REAL,
    velg_breedte_max REAL,
    et_min          INTEGER,
    et_max          INTEGER,
    bandenmaten     TEXT,              -- komma-gescheiden, bv. "225/45 R18, 245/40 R18"
    steekcirkel     TEXT,
    naafgat         REAL,
    status          TEXT NOT NULL DEFAULT 'na_te_kijken' CHECK (status IN ('na_te_kijken','bevestigd')),
    bevestigd_door  INTEGER REFERENCES gebruikers(id),
    bevestigd_op    TEXT,
    opmerking       TEXT
  );

  CREATE TABLE historiek (
    id            INTEGER PRIMARY KEY,
    set_id        INTEGER NOT NULL REFERENCES sets(id) ON DELETE CASCADE,
    gebruiker_id  INTEGER REFERENCES gebruikers(id),
    tijdstip      TEXT NOT NULL DEFAULT (datetime('now','localtime')),
    actie         TEXT NOT NULL,
    details       TEXT                 -- JSON: [{veld, oud, nieuw}]
  );

  CREATE TABLE instellingen (
    sleutel TEXT PRIMARY KEY,
    waarde  TEXT
  );

  CREATE INDEX idx_sets_status ON sets(status);
  CREATE INDEX idx_sets_type   ON sets(type);
  CREATE INDEX idx_assen_maat  ON assen(band_breedte, band_hoogte, band_inch);
  CREATE INDEX idx_fotos_set   ON fotos(set_id, volgorde);
  CREATE INDEX idx_hist_set    ON historiek(set_id, tijdstip);
  `
];

function migreer() {
  const versie = db.pragma('user_version', { simple: true });
  for (let i = versie; i < migraties.length; i++) {
    db.transaction(() => {
      db.exec(migraties[i]);
      db.pragma(`user_version = ${i + 1}`);
    })();
  }
  // Modelreeksen aanvullen (bestaande rijen blijven ongemoeid).
  const ins = db.prepare(`INSERT OR IGNORE INTO modelreeksen (code, naam, categorie, bouwjaren, volgorde)
                          VALUES (@code, @naam, @categorie, @bouwjaren, @volgorde)`);
  db.transaction(() => modelreeksen.forEach((m, i) => ins.run({ ...m, volgorde: i })))();

  // Pastabel eenmalig vullen met startgegevens (alles "na te kijken").
  const gevuld = db.prepare(`SELECT waarde FROM instellingen WHERE sleutel = 'pastabel_gevuld'`).get();
  if (!gevuld) {
    const start = require('./pastabel-start');
    const insP = db.prepare(`INSERT INTO pastabel (code, as_code, velg_diameter, velg_breedte_min, velg_breedte_max, et_min, et_max,
                               bandenmaten, steekcirkel, naafgat, status, opmerking)
                             SELECT @code, @as_code, @d, @jmin, @jmax, @etmin, @etmax, @maten, @steek, @naaf, 'na_te_kijken', @opm
                             WHERE EXISTS (SELECT 1 FROM modelreeksen WHERE code = @code)`);
    db.transaction(() => {
      for (const r of start) for (const [d, as_code, jmin, jmax, etmin, etmax, maten] of r.opties) {
        insP.run({ code: r.code, as_code, d, jmin, jmax, etmin, etmax, maten, steek: r.steek, naaf: r.naaf, opm: r.opmerking || null });
      }
      db.prepare(`INSERT INTO instellingen (sleutel, waarde) VALUES ('pastabel_gevuld', datetime('now','localtime'))`).run();
    })();
  }
}

migreer();

function instelling(sleutel, standaard = null) {
  const r = db.prepare('SELECT waarde FROM instellingen WHERE sleutel = ?').get(sleutel);
  return r ? r.waarde : standaard;
}
function zetInstelling(sleutel, waarde) {
  db.prepare(`INSERT INTO instellingen (sleutel, waarde) VALUES (?, ?)
              ON CONFLICT(sleutel) DO UPDATE SET waarde = excluded.waarde`).run(sleutel, waarde == null ? null : String(waarde));
}

module.exports = { db, instelling, zetInstelling };
