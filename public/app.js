/* Bandenvoorraad VAG N.V. – frontend (geen build-stap nodig) */
'use strict';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const app = $('#app');

const STATUS = { voorraad: 'In voorraad', gereserveerd: 'Gereserveerd', verkocht: 'Verkocht', gemonteerd: 'Gemonteerd', afgevoerd: 'Afgevoerd' };
const TYPE = { banden: 'Banden', velgen: 'Velgen', wielen: 'Complete wielen' };
const SEIZOEN = { zomer: 'Zomer', winter: 'Winter', allseason: 'All-season' };
const KORT = { wettelijk: '< 1,6 mm', profiel: 'profiel laag', dot: 'DOT oud', stock: 'lang in stock' };
const HERKOMST = { inruil: 'Inruil', stockwagen: 'Van stockwagen', aankoop: 'Aankoop', andere: 'Andere' };

const staat = { gebruiker: null, snelkeuzes: null, reeksen: null };

// ---------- Hulpfuncties ----------

function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function euro(n) {
  if (n == null || n === '') return '–';
  return '€ ' + Number(n).toLocaleString('nl-BE', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
}
function getal(n) { return n == null ? '' : String(n).replace('.', ','); }
function datum(t) {
  if (!t) return '';
  const [d, u] = t.split(' ');
  const [j, m, dd] = d.split('-');
  return `${dd}/${m}/${j}${u ? ' ' + u.slice(0, 5) : ''}`;
}
function heeftBanden(t) { return t === 'banden' || t === 'wielen'; }
function heeftVelgen(t) { return t === 'velgen' || t === 'wielen'; }
function positiesVoor(n) {
  if (n === 4) return ['LV', 'RV', 'LA', 'RA'];
  if (n === 5) return ['LV', 'RV', 'LA', 'RA', 'RES'];
  return Array.from({ length: Math.max(1, Math.min(n || 1, 8)) }, (_, i) => String(i + 1));
}
const POSNAAM = { LV: 'Links voor', RV: 'Rechts voor', LA: 'Links achter', RA: 'Rechts achter', RES: 'Reserve' };

function toast(tekst, fout = false) {
  const t = $('#toast');
  t.textContent = tekst;
  t.className = 'toast' + (fout ? ' fout' : '');
  t.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => (t.hidden = true), fout ? 5000 : 2500);
}

async function api(pad, opties = {}) {
  const o = { credentials: 'same-origin', ...opties };
  if (o.body && !(o.body instanceof FormData)) {
    o.headers = { 'Content-Type': 'application/json', ...(o.headers || {}) };
    o.body = JSON.stringify(o.body);
  }
  let r;
  try { r = await fetch('/api' + pad, o); }
  catch (e) { throw new Error('Geen verbinding met de server. Zit je op de wifi van de garage?'); }
  const data = await r.json().catch(() => ({}));
  if (r.status === 401 && !pad.startsWith('/login')) {
    staat.gebruiker = null;
    location.hash = '#/login';
    throw new Error(data.fout || 'Log opnieuw in.');
  }
  if (!r.ok) throw new Error(data.fout || `Fout ${r.status}`);
  return data;
}

// Pad-helpers voor geneste formulierwaarden, bv. "assen.V.band_breedte"
function haal(obj, pad) { return pad.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj); }
function zet(obj, pad, w) {
  const d = pad.split('.');
  let o = obj;
  for (let i = 0; i < d.length - 1; i++) o = o[d[i]] ??= {};
  o[d[d.length - 1]] = w;
}

function titel(t, terug = false) {
  $('#titel').textContent = t;
  $('#terug').hidden = !terug;
}

function fotoUrl(bestand, thumb = false) {
  if (!bestand) return '';
  return '/fotos/' + (thumb ? bestand.replace(/(\.[a-z]+)$/i, '_t$1') : bestand);
}

function bandMaat(a) {
  if (!a || !a.band_breedte) return '';
  return `${a.band_breedte}/${a.band_hoogte || '?'} R${a.band_inch || '?'}${a.band_c ? 'C' : ''}`;
}

// ---------- Foto's verkleinen op de gsm ----------

async function verklein(bestand, max, kwaliteit = 0.82) {
  const url = URL.createObjectURL(bestand);
  try {
    const img = await new Promise((ok, nok) => {
      const i = new Image();
      i.onload = () => ok(i);
      i.onerror = () => nok(new Error('Foto kon niet gelezen worden'));
      i.src = url;
    });
    const schaal = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * schaal);
    c.height = Math.round(img.naturalHeight * schaal);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return await new Promise(ok => c.toBlob(ok, 'image/jpeg', kwaliteit));
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function bereidFotoVoor(bestand) {
  const [groot, klein] = await Promise.all([verklein(bestand, 1600), verklein(bestand, 480, 0.75)]);
  return { groot, klein, url: URL.createObjectURL(klein) };
}

async function uploadFoto(setId, f) {
  const fd = new FormData();
  fd.append('foto', f.groot, 'foto.jpg');
  fd.append('thumb', f.klein, 'thumb.jpg');
  return api(`/sets/${setId}/fotos`, { method: 'POST', body: fd });
}

// ---------- Lightbox ----------

function openLightbox(urls, index = 0) {
  const lb = $('#lightbox');
  let i = index;
  const toon = () => {
    lb.innerHTML = `<button class="sluit" aria-label="Sluiten">✕</button>
      ${urls.length > 1 ? '<button class="vorige" aria-label="Vorige">‹</button><button class="volgende" aria-label="Volgende">›</button>' : ''}
      <img src="${esc(urls[i])}" alt="Foto ${i + 1}">`;
  };
  toon();
  lb.hidden = false;
  lb.onclick = e => {
    if (e.target.classList.contains('sluit')) { lb.hidden = true; lb.innerHTML = ''; return; }
    if (e.target.classList.contains('vorige')) { i = (i - 1 + urls.length) % urls.length; toon(); return; }
    if (e.target.classList.contains('volgende')) { i = (i + 1) % urls.length; toon(); return; }
    if (e.target.tagName === 'IMG') e.target.classList.toggle('zoom');
  };
}

// ---------- Router ----------

const routes = [
  [/^#\/login$/, schermLogin],
  [/^#\/?$/, schermLijst],
  [/^#\/nieuw(?:\?(.*))?$/, m => schermWizard(null, m[1])],
  [/^#\/set\/([^/?]+)\/bewerk(?:\?.*)?$/, m => schermWizard(decodeURIComponent(m[1]))],
  [/^#\/set\/([^/]+)$/, m => schermDetail(decodeURIComponent(m[1]))],
  [/^#\/beheer$/, schermBeheer],
  [/^#\/pastabel$/, schermPastabel],
  [/^#\/pastabel\/([^/]+)$/, m => schermPastabelReeks(decodeURIComponent(m[1]))]
];

async function router() {
  const hash = location.hash || '#/';
  if (!staat.gebruiker && hash !== '#/login') {
    staat.na_login = hash;
    location.hash = '#/login';
    return;
  }
  $('#nav').hidden = !staat.gebruiker;
  $('#wie').textContent = staat.gebruiker ? staat.gebruiker.naam : '';
  $('#nav-beheer').textContent = staat.gebruiker?.beheerder ? 'Beheer' : 'Profiel';
  const actief = hash.startsWith('#/nieuw') ? 'nieuw' : (hash.startsWith('#/beheer') || hash.startsWith('#/pastabel')) ? 'beheer' : 'lijst';
  $$('#nav a').forEach(a => a.classList.toggle('actief', a.dataset.nav === actief));
  window.scrollTo(0, 0);
  for (const [re, fn] of routes) {
    const m = hash.match(re);
    if (m) {
      try { await fn(m); }
      catch (e) { app.innerHTML = `<div class="leeg">${esc(e.message)}</div>`; }
      return;
    }
  }
  location.hash = '#/';
}

$('#terug').onclick = () => (history.length > 1 ? history.back() : (location.hash = '#/'));
window.addEventListener('hashchange', router);

async function laadBasis() {
  if (!staat.snelkeuzes) staat.snelkeuzes = await api('/snelkeuzes');
  if (!staat.reeksen) staat.reeksen = await api('/modelreeksen');
}

// ---------- Login ----------

async function schermLogin() {
  titel('Aanmelden');
  $('#nav').hidden = true;
  const st = await api('/status');
  if (st.gebruiker) { staat.gebruiker = st.gebruiker; location.hash = staat.na_login || '#/'; return; }

  if (!st.ingesteld) {
    app.innerHTML = `<div class="login blok">
      <h2>Eerste opstart</h2>
      <p>Maak de eerste gebruiker aan. Die wordt beheerder en kan daarna collega's toevoegen.</p>
      <div class="veld"><label for="n">Naam</label><input id="n" autocomplete="off"></div>
      <div class="veld"><label for="p">Pincode (4–8 cijfers)</label><input id="p" type="password" inputmode="numeric" pattern="[0-9]*"></div>
      <button class="knop primair vol" id="ok">Aanmaken en aanmelden</button></div>`;
    $('#ok').onclick = async () => {
      try {
        const r = await api('/eerste-gebruiker', { method: 'POST', body: { naam: $('#n').value, pin: $('#p').value } });
        staat.gebruiker = r.gebruiker; location.hash = '#/';
      } catch (e) { toast(e.message, true); }
    };
    return;
  }

  const namen = await api('/login-namen');
  let naam = localStorage.getItem('laatste_naam');
  if (!namen.includes(naam)) naam = null;
  let pin = '';

  const teken = () => {
    if (!naam) {
      app.innerHTML = `<div class="login"><h2>Wie ben je?</h2>
        <div class="namen">${namen.map(n => `<button data-naam="${esc(n)}">${esc(n)}</button>`).join('')}</div></div>`;
      $$('[data-naam]').forEach(b => (b.onclick = () => { naam = b.dataset.naam; pin = ''; teken(); }));
      return;
    }
    app.innerHTML = `<div class="login">
      <h2>Hallo ${esc(naam)}</h2><p>Geef je pincode in.</p>
      <div class="pinvak" id="pv">${'•'.repeat(pin.length) || '&nbsp;'}</div>
      <div class="pinpad">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => `<button data-c="${n}">${n}</button>`).join('')}
        <button data-c="w" aria-label="Wissen">⌫</button><button data-c="0">0</button><button data-c="ok" class="ok">OK</button></div>
      <p style="text-align:center;margin-top:18px"><a href="" id="ander">Niet ${esc(naam)}? Kies een andere naam</a></p></div>`;
    $('#ander').onclick = e => { e.preventDefault(); naam = null; teken(); };
    $$('.pinpad button').forEach(b => (b.onclick = () => druk(b.dataset.c)));
  };
  const druk = async c => {
    if (c === 'w') pin = pin.slice(0, -1);
    else if (c === 'ok') return probeer();
    else if (pin.length < 8) pin += c;
    $('#pv').innerHTML = '•'.repeat(pin.length) || '&nbsp;';
  };
  const probeer = async () => {
    try {
      const r = await api('/login', { method: 'POST', body: { naam, pin } });
      staat.gebruiker = r.gebruiker;
      localStorage.setItem('laatste_naam', naam);
      location.hash = staat.na_login && staat.na_login !== '#/login' ? staat.na_login : '#/';
      staat.na_login = null;
    } catch (e) { pin = ''; $('#pv').innerHTML = '&nbsp;'; toast(e.message, true); }
  };
  document.onkeydown = e => {
    if (location.hash !== '#/login' || !naam) return;
    if (/^\d$/.test(e.key)) druk(e.key);
    else if (e.key === 'Backspace') druk('w');
    else if (e.key === 'Enter') druk('ok');
  };
  teken();
}

// ---------- Lijst ----------

const FILTER_SLEUTEL = 'filters_v1';
function laadFilters() {
  try { return JSON.parse(localStorage.getItem(FILTER_SLEUTEL)) || {}; } catch { return {}; }
}

async function schermLijst() {
  titel('Bandenvoorraad');
  await laadBasis();
  const f = { status: 'actief', ...laadFilters() };
  let open = false;
  const sk = staat.snelkeuzes;

  app.innerHTML = `
    <div class="zoekbalk">
      <input type="search" id="q" placeholder="Zoek nr, merk, maat, A-nr…" value="${esc(f.q || '')}" enterkeyhint="search" autocomplete="off">
      <button class="knop" id="fknop" aria-label="Filters">Filter<span class="badge" id="fbadge" hidden></span></button>
    </div>
    <div class="blok" id="fpaneel" hidden>
      <div class="filters">
        ${sel('type', 'Type', { '': 'Alle', ...TYPE })}
        ${sel('seizoen', 'Seizoen', { '': 'Alle', ...SEIZOEN })}
        ${sel('inch', 'Inch', { '': 'Alle', ...Object.fromEntries(sk.inch.map(i => [i, i + '"'])) })}
        <div class="veld"><label for="f-maat">Bandenmaat</label><input id="f-maat" list="maten" placeholder="bv. 225/45 R18" value="${esc(f.maat || '')}"></div>
        ${sel('reeks', 'Past op', { '': 'Alle', ...Object.fromEntries(staat.reeksen.map(r => [r.code, `${r.code} ${r.naam}`])) })}
        ${sel('suggesties', 'Bij "past op"', { '': 'Enkel aangeduid', '1': '+ mogelijk passend' })}
        ${sel('status', 'Status', { actief: 'Voorraad + gereserveerd', alle: 'Alle', ...STATUS })}
        ${sel('rek', 'Rek', { '': 'Alle', ...Object.fromEntries(sk.rekken.map(r => [r, r])) })}
        ${sel('waarschuwing', 'Waarschuwing', { '': 'Alle sets', alle: 'Met waarschuwing', wettelijk: 'Profiel < 1,6 mm', profiel: 'Profiel laag', dot: 'DOT ouder dan 6 jaar', stock: 'Lang in voorraad' })}
      </div>
      <datalist id="maten">${sk.maten.map(m => `<option value="${esc(m)}">`).join('')}</datalist>
      <div class="knoprij" style="margin-top:12px"><button class="knop" id="fwis">Filters wissen</button></div>
      <h3 style="margin:16px 0 8px">Deze lijst</h3>
      <div class="knoprij">
        <a class="knop" id="exp-xlsx">⬇ Excel</a>
        <a class="knop" id="exp-csv">⬇ CSV</a>
        <a class="knop" id="lbl-lijst" target="_blank">🏷 Labels afdrukken</a>
      </div>
    </div>
    <div class="telling" id="telling"></div>
    <div class="kaarten" id="kaarten"><p class="laden">Laden…</p></div>`;

  function sel(naam, label, opties) {
    return `<div class="veld"><label for="f-${naam}">${label}</label><select id="f-${naam}" data-f="${naam}">
      ${Object.entries(opties).map(([k, v]) => `<option value="${esc(k)}" ${String(f[naam] ?? '') === String(k) ? 'selected' : ''}>${esc(v)}</option>`).join('')}
    </select></div>`;
  }

  const badge = () => {
    const n = ['type', 'seizoen', 'inch', 'maat', 'reeks', 'rek', 'waarschuwing'].filter(k => f[k]).length + (f.status && f.status !== 'actief' ? 1 : 0);
    $('#fbadge').hidden = !n; $('#fbadge').textContent = n;
  };
  const bewaar = () => { localStorage.setItem(FILTER_SLEUTEL, JSON.stringify(f)); badge(); laad(); };

  $('#fknop').onclick = () => { open = !open; $('#fpaneel').hidden = !open; };
  $$('[data-f]').forEach(s => (s.onchange = () => { f[s.dataset.f] = s.value; bewaar(); }));
  $('#f-maat').onchange = e => { f.maat = e.target.value.trim(); bewaar(); };
  let tq;
  $('#q').oninput = e => { clearTimeout(tq); tq = setTimeout(() => { f.q = e.target.value; bewaar(); }, 250); };
  $('#fwis').onclick = () => { for (const k of Object.keys(f)) delete f[k]; f.status = 'actief'; localStorage.removeItem(FILTER_SLEUTEL); schermLijst(); };
  badge();

  let volgnr = 0;
  async function laad() {
    const mijn = ++volgnr;
    const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v)).toString();
    $('#exp-xlsx').href = '/api/export?formaat=xlsx&' + qs;
    $('#exp-csv').href = '/api/export?formaat=csv&' + qs;
    $('#lbl-lijst').href = '/labels?' + qs;
    let lijst;
    try { lijst = await api('/sets?' + qs); } catch (e) { $('#kaarten').innerHTML = `<div class="leeg">${esc(e.message)}</div>`; return; }
    if (mijn !== volgnr) return;
    const totaalVerkoop = lijst.reduce((s, x) => s + (x.verkoopprijs || 0), 0);
    const totaalAankoop = lijst.reduce((s, x) => s + (x.aankoopprijs || 0), 0);
    const metW = lijst.filter(x => x.waarschuwingen.length).length;
    $('#telling').innerHTML = esc(`${lijst.length} set${lijst.length === 1 ? '' : 's'}`)
      + (totaalVerkoop ? ` · verkoop ${euro(totaalVerkoop)}` : '')
      + (staat.gebruiker.beheerder && totaalAankoop ? ` · aankoop ${euro(totaalAankoop)}` : '')
      + (metW && !f.waarschuwing ? ` · <a href="" id="toonW">⚠ ${metW} met waarschuwing</a>` : '');
    const tw = $('#toonW');
    if (tw) tw.onclick = e => { e.preventDefault(); f.waarschuwing = 'alle'; $('#f-waarschuwing').value = 'alle'; bewaar(); };
    if (!lijst.length) {
      $('#kaarten').innerHTML = `<div class="leeg" style="grid-column:1/-1">Geen sets gevonden.<br><br><a class="knop geel" href="#/nieuw">＋ Nieuwe set</a></div>`;
      return;
    }
    $('#kaarten').innerHTML = lijst.map(kaart).join('');
  }
  laad();
}

function kaart(s) {
  const maat = heeftBanden(s.type)
    ? (s.gemengd && s.band_maat_a && bandMaat(s.assen.A) !== bandMaat(s.assen.V) ? `${bandMaat(s.assen.V)} / ${bandMaat(s.assen.A)}` : bandMaat(s.assen.V))
    : (s.velg_maat_v || '');
  const sub = [
    heeftBanden(s.type) ? s.band_merk : (s.velg_origineel ? 'Origineel MB' : s.velg_kleur),
    heeftBanden(s.type) && s.profiel_min != null ? `min. ${getal(s.profiel_min)} mm` : '',
    heeftBanden(s.type) && heeftVelgen(s.type) && s.assen.V?.velg_diameter ? `velg ${s.assen.V.velg_diameter}"` : ''
  ].filter(Boolean).join(' · ');
  const loc = [s.locatie_rek, s.locatie_vak].filter(Boolean).join('-');
  return `<a class="kaart" href="#/set/${esc(s.setnr)}">
    <div class="beeld">${s.foto ? `<img loading="lazy" src="${esc(fotoUrl(s.foto, true))}" alt="">` : '◎'}<span class="nr">${esc(s.setnr)}</span></div>
    <div class="info">
      <div class="maat">${esc(maat || TYPE[s.type])}</div>
      <div class="sub">${esc(sub || TYPE[s.type])}</div>
      <div class="chips" style="gap:4px">
        <span class="tag type">${s.aantal}× ${esc(TYPE[s.type])}</span>
        ${s.seizoen ? `<span class="tag ${s.seizoen}">${esc(SEIZOEN[s.seizoen])}</span>` : ''}
        ${s.status !== 'voorraad' ? `<span class="tag st-${s.status}">${esc(STATUS[s.status])}</span>` : ''}
        ${s.suggestie ? `<span class="tag mogelijk" title="Mogelijk passend – controleer COC/EPC">mogelijk ${esc(s.suggestie.code)}</span>` : ''}
        ${s.waarschuwingen.length ? `<span class="tag w-${s.waarschuwingen.some(w => w.ernst === 'rood') ? 'rood' : 'oranje'}" title="${esc(s.waarschuwingen.map(w => w.tekst).join('\n'))}">⚠ ${esc(KORT[s.waarschuwingen[0].code])}${s.waarschuwingen.length > 1 ? ' +' + (s.waarschuwingen.length - 1) : ''}</span>` : ''}
      </div>
      <div class="onder"><span>${loc ? '📍 ' + esc(loc) : ''}</span><span class="prijs">${s.verkoopprijs != null ? euro(s.verkoopprijs) : ''}</span></div>
    </div></a>`;
}

// ---------- Detail ----------

async function schermDetail(nr) {
  titel(nr, true);
  const s = await api('/sets/' + encodeURIComponent(nr));
  const b = staat.gebruiker.beheerder;
  const V = s.assen.V || {}, A = s.assen.A || {};
  const gem = !!s.gemengd;
  const urls = s.fotos.map(f => fotoUrl(f.bestand));

  const rij = (l, w) => (w === null || w === undefined || w === '' ? '' : `<dt>${esc(l)}</dt><dd>${esc(w)}</dd>`);
  const jaNee = w => (w == null ? null : w ? 'ja' : 'nee');

  const bandInfo = heeftBanden(s.type) ? `<div class="blok"><h3>Banden</h3><dl class="info">
      ${rij('Merk', [s.band_merk, s.band_model].filter(Boolean).join(' '))}
      ${rij(gem ? 'Maat vooras' : 'Maat', s.band_maat_v)}
      ${gem ? rij('Maat achteras', s.band_maat_a) : ''}
      ${rij('Seizoen', SEIZOEN[s.seizoen])}
      ${rij('Runflat', jaNee(s.runflat))}
    </dl>
    <table class="profiel" style="margin-top:10px"><tr><th></th><th>Profiel</th><th>DOT</th></tr>
      ${s.posities.map(p => `<tr><th>${esc(p.positie)}</th><td>${p.profiel_mm != null ? getal(p.profiel_mm) + ' mm' : '–'}</td>
        <td>${p.dot_week ? String(p.dot_week).padStart(2, '0') + '/' + p.dot_jaar : (p.dot_jaar || '–')}</td></tr>`).join('')}
    </table></div>` : '';

  const velgInfo = heeftVelgen(s.type) ? `<div class="blok"><h3>Velgen</h3><dl class="info">
      ${rij('Origineel MB', jaNee(s.velg_origineel))}
      ${rij(gem ? 'A-nummer voor' : 'A-nummer', V.velg_a_nummer)}
      ${gem ? rij('A-nummer achter', A.velg_a_nummer) : ''}
      ${rij(gem ? 'Maat vooras' : 'Maat', s.velg_maat_v)}
      ${gem ? rij('Maat achteras', s.velg_maat_a) : ''}
      ${rij('Steekcirkel', s.steekcirkel)}
      ${rij('Naafgat', s.naafgat != null ? getal(s.naafgat) + ' mm' : null)}
      ${rij('Materiaal', s.velg_materiaal === 'alu' ? 'Aluminium' : s.velg_materiaal === 'staal' ? 'Staal' : null)}
      ${rij('Kleur', s.velg_kleur)}
      ${rij('Afwerking', s.velg_afwerking)}
      ${rij('TPMS-sensoren', jaNee(s.tpms))}
    </dl></div>` : '';

  const lblInst = await api('/labels/instellingen').catch(() => ({ zebra: false }));
  const reeksNaam = c => { const r = staat.reeksen?.find(x => x.code === c); return r ? `${c} ${r.naam}` : c; };
  await laadBasis();

  app.innerHTML = `
    ${urls.length ? `<div class="galerij">${urls.map((u, i) => `<img src="${esc(fotoUrl(s.fotos[i].bestand, true))}" data-i="${i}" alt="Foto ${i + 1}">`).join('')}</div>`
                  : `<div class="blok leeg">Nog geen foto's. <a href="#/set/${esc(s.setnr)}/bewerk?stap=fotos">Foto's toevoegen</a></div>`}
    <div class="kop-detail"><span class="setnr">${esc(s.setnr)}</span>
      <span class="tag type">${s.aantal}× ${esc(TYPE[s.type])}</span>
      <span class="tag st-${s.status}">${esc(STATUS[s.status])}</span>
      ${s.seizoen ? `<span class="tag ${s.seizoen}">${esc(SEIZOEN[s.seizoen])}</span>` : ''}
    </div>
    <p class="omschr">${esc(s.omschrijving)}</p>
    ${s.waarschuwingen.map(w => `<div class="waarsch ${w.ernst}">⚠ ${esc(w.tekst)}</div>`).join('')}

    <div class="blok"><dl class="info">
      ${rij('Locatie', [s.locatie_rek && 'rek ' + s.locatie_rek, s.locatie_vak && 'vak ' + s.locatie_vak].filter(Boolean).join(', ') || '–')}
      ${rij('Verkoopprijs', euro(s.verkoopprijs) + ' excl. btw')}
      ${b ? rij('Aankoopprijs', euro(s.aankoopprijs) + ' excl. btw') : ''}
      ${b ? rij('Marge', s.marge != null ? euro(s.marge) : '–') : ''}
      ${rij('Herkomst', [HERKOMST[s.herkomst], s.herkomst_ref].filter(Boolean).join(' – '))}
      ${rij('In voorraad sinds', datum(s.in_voorraad_sinds))}
    </dl></div>

    ${bandInfo}${velgInfo}

    <div class="blok"><h3>Past op</h3>
      ${s.past_op.length ? `<div class="chips">${s.past_op.map(c => `<span class="chip klein aan">${esc(reeksNaam(c))}</span>`).join('')}</div>` : '<p class="hint">Nog niets aangeduid.</p>'}
      <div id="sug"></div>
    </div>

    ${s.notities || s.schade ? `<div class="blok">
      ${s.schade ? `<h3>Schade</h3><p style="white-space:pre-wrap">${esc(s.schade)}</p>` : ''}
      ${s.notities ? `<h3>Notities</h3><p style="white-space:pre-wrap">${esc(s.notities)}</p>` : ''}</div>` : ''}

    <div class="blok"><h3>Status wijzigen</h3>
      <div class="statusknoppen">${Object.entries(STATUS).map(([k, v]) => `<button data-status="${k}" class="${s.status === k ? 'aan' : ''}">${v}</button>`).join('')}</div>
    </div>

    <div class="knoprij">
      <a class="knop primair" href="#/set/${esc(s.setnr)}/bewerk">✎ Bewerken</a>
      <a class="knop" href="#/nieuw?kopie=${s.id}">⧉ Kopieer naar nieuwe set</a>
    </div>
    <div class="knoprij" style="margin-top:10px">
      ${lblInst.zebra ? `<button class="knop geel" id="zebra">🏷 Label afdrukken (Zebra)</button>` : ''}
      <a class="knop ${lblInst.zebra ? '' : 'geel'}" href="/labels?ids=${s.id}" target="_blank">🏷 Label${lblInst.zebra ? ' via browser' : ' afdrukken'}</a>
    </div>

    <div class="blok"><h3>Geschiedenis</h3>
      <p class="hint">Aangemaakt door ${esc(s.aangemaakt_door_naam || '?')} op ${datum(s.aangemaakt_op)}${s.gewijzigd_op ? ` · laatst gewijzigd door ${esc(s.gewijzigd_door_naam || '?')} op ${datum(s.gewijzigd_op)}` : ''}</p>
      <ul class="hist" id="hist"><li class="hint">Laden…</li></ul>
    </div>
    ${b ? `<div class="knoprij" style="margin:20px 0"><button class="knop gevaar" id="verwijder">Set definitief verwijderen</button></div>` : ''}`;

  $$('.galerij img').forEach(img => (img.onclick = () => openLightbox(urls, Number(img.dataset.i))));
  $$('[data-status]').forEach(btn => (btn.onclick = async () => {
    try {
      await api(`/sets/${s.id}/status`, { method: 'POST', body: { status: btn.dataset.status } });
      toast(`Status: ${STATUS[btn.dataset.status]}`);
      schermDetail(nr);
    } catch (e) { toast(e.message, true); }
  }));
  const zb = $('#zebra');
  if (zb) zb.onclick = async () => {
    zb.disabled = true;
    try { await api('/labels/print', { method: 'POST', body: { ids: [s.id] } }); toast('Label verstuurd naar de printer'); }
    catch (e) { toast(e.message, true); }
    zb.disabled = false;
  };
  const vw = $('#verwijder');
  if (vw) vw.onclick = async () => {
    if (!confirm(`Set ${s.setnr} en alle foto's definitief verwijderen?\n\nTip: zet de status liever op "Afgevoerd", dan blijft de geschiedenis bewaard.`)) return;
    try { await api(`/sets/${s.id}`, { method: 'DELETE' }); toast('Set verwijderd'); location.hash = '#/'; }
    catch (e) { toast(e.message, true); }
  };

  api(`/sets/${s.id}/suggesties`).then(lijst => {
    const el = $('#sug'); if (!el) return;
    el.innerHTML = suggestieHtml(lijst.filter(x => !x.reeds_aangeduid), true);
    $$('[data-voegtoe]', el).forEach(btn => (btn.onclick = async () => {
      try {
        await api(`/sets/${s.id}`, { method: 'PUT', body: { past_op: [...s.past_op, btn.dataset.voegtoe] } });
        toast(`${btn.dataset.voegtoe} toegevoegd aan "past op"`); schermDetail(nr);
      } catch (e) { toast(e.message, true); }
    }));
  }).catch(() => {});

  const hist = await api(`/sets/${s.id}/historiek`);
  $('#hist').innerHTML = hist.map(h => `<li><div><b>${esc(h.gebruiker || '?')}</b> – ${esc(h.actie === 'status' ? 'status gewijzigd' : h.actie)}
      <span class="wanneer">· ${datum(h.tijdstip)}</span></div>
      ${h.details.length ? `<ul>${h.details.map(d => `<li>${esc(d.label)}: ${esc(toonWaarde(d.veld, d.oud))} → ${esc(toonWaarde(d.veld, d.nieuw))}</li>`).join('')}</ul>` : ''}</li>`).join('')
    || '<li class="hint">Geen wijzigingen.</li>';
}

// Lijst "mogelijk passend". Nooit als zekerheid tonen.
function suggestieHtml(lijst, knoppen) {
  if (!lijst.length) return '';
  return `<div class="sugblok">
    <div class="sugkop">Mogelijk passend – controleer COC/EPC</div>
    ${lijst.map(x => `<div class="sugrij">
      <div><b>${esc(x.code)}</b> ${esc(x.naam)}
        ${x.bevestigd ? '<span class="tag st-voorraad">tabel bevestigd</span>' : x.bron === 'tabel' ? '<span class="tag st-gereserveerd">tabel na te kijken</span>' : ''}
        ${x.anummer ? '<span class="tag type">A-nummer</span>' : ''}
        ${x.opmerkingen.filter(o => !o.startsWith('A-nummer')).length ? `<div class="hint" style="margin:2px 0 0">${esc(x.opmerkingen.filter(o => !o.startsWith('A-nummer')).join(' · '))}</div>` : ''}
      </div>
      ${knoppen ? `<button class="chip klein" data-voegtoe="${esc(x.code)}">＋ past op</button>` : ''}
    </div>`).join('')}
  </div>`;
}

function toonWaarde(veld, w) {
  if (w === null || w === undefined || w === '') return '–';
  if (veld === 'status') return STATUS[w] || w;
  if (veld === 'type') return TYPE[w] || w;
  if (veld === 'seizoen') return SEIZOEN[w] || w;
  if (veld === 'herkomst') return HERKOMST[w] || w;
  if (/prijs$/.test(veld)) return euro(w);
  if (/^(gemengd|runflat|tpms|velg_origineel)$|\.(xl|band_c)$/.test(veld)) return w ? 'ja' : 'nee';
  return getal(w);
}

// ---------- Wizard (nieuw + bewerken) ----------

function legeSet() {
  return {
    type: null, aantal: 4, gemengd: 0, status: 'voorraad', herkomst: null,
    assen: { V: {}, A: {} }, posities: [], past_op: [], steekcirkel: '5x112', naafgat: 66.6
  };
}

// Neem een bestaande set over als vertrekpunt voor een nieuwe ("kopieer vorige set").
function kopieVan(s) {
  const k = legeSet();
  for (const veld of ['type', 'aantal', 'gemengd', 'herkomst', 'band_merk', 'band_model', 'seizoen', 'runflat',
    'velg_origineel', 'velg_materiaal', 'velg_kleur', 'velg_afwerking', 'steekcirkel', 'naafgat', 'tpms',
    'locatie_rek', 'verkoopprijs', 'aankoopprijs']) if (s[veld] != null) k[veld] = s[veld];
  for (const as of ['V', 'A']) {
    const a = { ...(s.assen[as] || {}) };
    delete a.as_code;
    k.assen[as] = a;
  }
  k.past_op = [...(s.past_op || [])];
  // Profiel en DOT bewust NIET kopiëren: die verschillen per set.
  k.posities = positiesVoor(k.aantal).map(p => ({ positie: p }));
  return k;
}

async function schermWizard(nr, query) {
  await laadBasis();
  const params = new URLSearchParams(query || (location.hash.split('?')[1] || ''));
  const bewerk = !!nr;
  let s, bestaand = null;
  if (bewerk) {
    bestaand = await api('/sets/' + encodeURIComponent(nr));
    s = JSON.parse(JSON.stringify(bestaand));
    titel(`${bestaand.setnr} bewerken`, true);
  } else if (params.get('kopie')) {
    const id = params.get('kopie');
    s = kopieVan(await api(id === 'vorige' ? '/sets/vorige' : '/sets/' + id));
    titel('Nieuwe set (kopie)', true);
  } else {
    s = legeSet();
    titel('Nieuwe set', false);
  }
  s.assen ??= { V: {}, A: {} };
  s.assen.V ??= {}; s.assen.A ??= {};
  stapLocatie.zoek = '';
  const nieuweFotos = []; // enkel bij nieuwe set: worden geüpload na opslaan
  const sk = staat.snelkeuzes;
  const b = staat.gebruiker.beheerder;

  const stappenVoor = () => [
    ['type', 'Type'], ['fotos', "Foto's"], ['maten', 'Maten'],
    ...(heeftBanden(s.type) ? [['profiel', 'Profiel/DOT']] : []),
    ['locatie', 'Locatie & info']
  ];
  let stap = params.get('stap') || (bewerk ? 'maten' : (s.type ? 'fotos' : 'type'));

  function teken() {
    const stappen = stappenVoor();
    if (!stappen.find(x => x[0] === stap)) stap = stappen[0][0];
    const idx = stappen.findIndex(x => x[0] === stap);
    app.innerHTML = `
      <div class="stappen">${stappen.map(([k, l], i) => `<button data-stap="${k}" class="${k === stap ? 'aan' : i < idx ? 'klaar' : ''}" ${!s.type && k !== 'type' ? 'disabled' : ''}>${i + 1}. ${l}</button>`).join('')}</div>
      <div id="inhoud">${({ type: stapType, fotos: stapFotos, maten: stapMaten, profiel: stapProfiel, locatie: stapLocatie })[stap]()}</div>
      <div class="wizard-onder">
        ${idx > 0 ? `<button class="knop" id="vorige">‹ Vorige</button>` : ''}
        ${idx < stappen.length - 1
          ? `<button class="knop primair" id="volgende" ${!s.type ? 'disabled' : ''}>Volgende ›</button>`
          : ''}
        ${idx === stappen.length - 1 || bewerk ? `<button class="knop geel" id="opslaan">${bewerk ? 'Opslaan' : '✓ Set opslaan'}</button>` : ''}
      </div>`;
    koppel();
  }

  const ga = k => { stap = k; teken(); window.scrollTo(0, 0); };

  // --- Stap 1: type ---
  function stapType() {
    const t = (k, ico, l, sub) => `<button data-set="type" data-val='"${k}"' class="${s.type === k ? 'aan' : ''}"><span class="ico">${ico}</span><span>${l}<small>${sub}</small></span></button>`;
    return `
      ${!bewerk ? `<div class="knoprij" style="margin-bottom:14px"><button class="knop" id="kopieer">⧉ Kopieer vorige set</button></div>` : ''}
      <div class="typekeuze">
        ${t('banden', '◯', 'Banden', 'Enkel banden, zonder velg')}
        ${t('velgen', '✲', 'Velgen', 'Enkel velgen, zonder band')}
        ${t('wielen', '◉', 'Complete wielen', 'Banden op velg')}
      </div>
      <div class="veld"><span class="lbl">Aantal stuks</span>
        <div class="seg">${[1, 2, 4, 5].map(n => `<button data-set="aantal" data-val="${n}" class="${s.aantal === n ? 'aan' : ''}">${n === 5 ? '4 + reserve' : n}</button>`).join('')}</div>
      </div>`;
  }

  // --- Stap 2: foto's ---
  function stapFotos() {
    const bestaandeF = bewerk ? s.fotos : [];
    const items = [
      ...bestaandeF.map((f, i) => ({ url: fotoUrl(f.bestand, true), id: f.id, i })),
      ...nieuweFotos.map((f, i) => ({ url: f.url, nieuw: i, i: bestaandeF.length + i }))
    ];
    return `<p class="hint" style="margin-top:0">Neem eerst een foto die het design van de velg/band goed toont – de eerste foto wordt de hoofdfoto.</p>
      <div class="fotogrid">
        ${items.map(f => `<div class="foto"><img src="${esc(f.url)}" alt="">
          ${f.i === 0 ? '<span class="eerste">HOOFDFOTO</span>' : `<button class="naar-voor" data-voor="${f.id ?? 'n' + f.nieuw}">★ hoofdfoto</button>`}
          <button class="x" data-wegfoto="${f.id ?? 'n' + f.nieuw}" aria-label="Verwijder">✕</button></div>`).join('')}
        <label class="fotoknop"><div><span>📷</span>Foto nemen</div><input type="file" accept="image/*" capture="environment" id="camera"></label>
        <label class="fotoknop"><div><span>🖼</span>Uit galerij</div><input type="file" accept="image/*" multiple id="galerij"></label>
      </div>
      <p class="hint" id="fotostatus"></p>`;
  }

  // --- Stap 3: maten ---
  function asBlokBanden(as) {
    const a = s.assen[as];
    const huidig = bandMaat(a);
    // Achteras bij gemengde maten: enkel snelkeuzes met dezelfde inch als vooras tonen.
    const inchV = s.assen.V.band_inch;
    const maten = as === 'A' && inchV ? sk.maten.filter(m => m.includes(' R' + inchV)) : sk.maten;
    return `
      ${s.gemengd ? `<span class="as-kop">${as === 'V' ? 'VOORAS' : 'ACHTERAS'}</span>` : ''}
      <div class="veld"><span class="lbl">Bandenmaat – snelkeuze</span>
        <div class="chips">${maten.map(m => `<button class="chip ${m === huidig ? 'aan' : ''}" data-maat="${as}" data-val="${esc(m)}">${esc(m)}</button>`).join('')}</div>
      </div>
      <div class="rij rij3">
        <div class="veld"><label>Breedte</label><input inputmode="numeric" data-bind="assen.${as}.band_breedte" value="${esc(a.band_breedte ?? '')}" placeholder="225"></div>
        <div class="veld"><label>Hoogte</label><input inputmode="numeric" data-bind="assen.${as}.band_hoogte" value="${esc(a.band_hoogte ?? '')}" placeholder="45"></div>
        <div class="veld"><label>Inch</label><input inputmode="numeric" data-bind="assen.${as}.band_inch" value="${esc(a.band_inch ?? '')}" placeholder="18"></div>
      </div>
      <div class="rij">
        <div class="veld"><label>Lastindex</label><input inputmode="numeric" data-bind="assen.${as}.lastindex" value="${esc(a.lastindex ?? '')}" placeholder="95 of 121/119"></div>
        <div class="veld"><label>Snelheid</label><input data-bind="assen.${as}.snelheidsindex" value="${esc(a.snelheidsindex ?? '')}" placeholder="Y" style="text-transform:uppercase" maxlength="2"></div>
      </div>
      <div class="chips" style="margin-bottom:10px">${sk.snelheidsindex.map(x => `<button class="chip klein ${a.snelheidsindex === x ? 'aan' : ''}" data-set="assen.${as}.snelheidsindex" data-val='"${x}"'>${x}</button>`).join('')}</div>
      ${toggle(`assen.${as}.xl`, 'XL (extra load)')}
      ${toggle(`assen.${as}.band_c`, 'C-band (bestelwagen)')}`;
  }
  function asBlokVelgen(as) {
    const a = s.assen[as];
    return `
      ${s.gemengd ? `<span class="as-kop">${as === 'V' ? 'VOORAS' : 'ACHTERAS'}</span>` : ''}
      ${s.velg_origineel ? `<div class="veld"><label>A-nummer${s.gemengd ? (as === 'V' ? ' voor' : ' achter') : ''}</label>
        <input data-bind="assen.${as}.velg_a_nummer" value="${esc(a.velg_a_nummer ?? '')}" placeholder="A2054012300" autocapitalize="characters" autocomplete="off"></div>` : ''}
      <div class="veld"><span class="lbl">Diameter (inch)</span>
        <div class="chips">${sk.inch.map(i => `<button class="chip ${a.velg_diameter === i ? 'aan' : ''}" data-set="assen.${as}.velg_diameter" data-val="${i}">${i}"</button>`).join('')}</div></div>
      <div class="veld"><span class="lbl">Breedte (J)</span>
        <div class="chips">${sk.velgbreedte.map(i => `<button class="chip ${Number(a.velg_breedte) === i ? 'aan' : ''}" data-set="assen.${as}.velg_breedte" data-val="${i}">${getal(i)}J</button>`).join('')}</div></div>
      <div class="rij">
        <div class="veld"><label>ET (offset)</label><input inputmode="numeric" data-bind="assen.${as}.velg_et" value="${esc(a.velg_et ?? '')}" placeholder="43"></div>
        <div class="veld"><label>Andere breedte</label><input inputmode="decimal" data-bind="assen.${as}.velg_breedte" value="${esc(getal(a.velg_breedte))}" placeholder="8,5"></div>
      </div>`;
  }

  function stapMaten() {
    const metB = heeftBanden(s.type), metV = heeftVelgen(s.type);
    const assen = s.gemengd ? ['V', 'A'] : ['V'];
    return `
      ${toggle('gemengd', 'Verschillende maat voor en achter')}
      ${metB ? `<div class="blok"><h2>Banden</h2>
        <div class="veld"><span class="lbl">Merk</span>
          <div class="chips">${sk.merken.map(m => `<button class="chip ${s.band_merk === m ? 'aan' : ''}" data-set="band_merk" data-val='${esc(JSON.stringify(m))}'>${esc(m)}</button>`).join('')}</div></div>
        <div class="rij">
          <div class="veld"><label>Ander merk</label><input data-bind="band_merk" value="${esc(s.band_merk ?? '')}"></div>
          <div class="veld"><label>Model</label><input data-bind="band_model" value="${esc(s.band_model ?? '')}" placeholder="bv. Pilot Sport 4"></div>
        </div>
        <div class="veld"><span class="lbl">Seizoen</span>
          <div class="seg">${Object.entries(SEIZOEN).map(([k, v]) => `<button data-set="seizoen" data-val='"${k}"' class="${s.seizoen === k ? 'aan' : ''}">${v}</button>`).join('')}</div></div>
        ${toggle('runflat', 'Runflat')}
        ${assen.map(as => `<div style="margin-top:14px">${asBlokBanden(as)}</div>`).join('')}
      </div>` : ''}
      ${metV ? `<div class="blok"><h2>Velgen</h2>
        ${toggle('velg_origineel', 'Origineel Mercedes-Benz')}
        <div class="veld"><span class="lbl">Materiaal</span>
          <div class="seg">${[['alu', 'Aluminium'], ['staal', 'Staal']].map(([k, v]) => `<button data-set="velg_materiaal" data-val='"${k}"' class="${s.velg_materiaal === k ? 'aan' : ''}">${v}</button>`).join('')}</div></div>
        ${assen.map(as => `<div style="margin-top:14px">${asBlokVelgen(as)}</div>`).join('')}
        <div class="rij" style="margin-top:6px">
          <div class="veld"><label>Steekcirkel</label><input data-bind="steekcirkel" value="${esc(s.steekcirkel ?? '')}" placeholder="5x112"></div>
          <div class="veld"><label>Naafgat (mm)</label><input inputmode="decimal" data-bind="naafgat" value="${esc(getal(s.naafgat))}" placeholder="66,6"></div>
        </div>
        <div class="chips" style="margin-bottom:10px">
          <button class="chip klein" data-steek="5x112|66.6">5x112 · 66,6</button>
          <button class="chip klein" data-steek="6x130|84.1">6x130 · 84,1 (Sprinter)</button>
        </div>
        <div class="veld"><span class="lbl">Kleur</span>
          <div class="chips">${sk.kleuren.map(k => `<button class="chip klein ${s.velg_kleur === k ? 'aan' : ''}" data-set="velg_kleur" data-val='${esc(JSON.stringify(k))}'>${esc(k)}</button>`).join('')}</div></div>
        <div class="rij">
          <div class="veld"><label>Andere kleur</label><input data-bind="velg_kleur" value="${esc(s.velg_kleur ?? '')}"></div>
          <div class="veld"><label>Afwerking</label><input data-bind="velg_afwerking" value="${esc(s.velg_afwerking ?? '')}" placeholder="bv. glanzend gedraaid"></div>
        </div>
        ${toggle('tpms', 'TPMS-sensoren aanwezig')}
      </div>` : ''}`;
  }

  // --- Stap 4: profiel & DOT ---
  function stapProfiel() {
    const namen = positiesVoor(s.aantal);
    const map = new Map((s.posities || []).map(p => [String(p.positie), p]));
    s.posities = namen.map(n => ({ positie: n, ...(map.get(n) || {}) }));
    return `<p class="hint" style="margin-top:0">Profiel in mm (bv. 6,5). DOT: de laatste 4 cijfers op de band, week + jaar (bv. <b>1223</b> = week 12 van 2023).</p>
      <div class="posrij" style="font-weight:700;color:var(--tekst-2);font-size:14px"><span></span><span>Profiel (mm)</span><span>DOT (WWJJ)</span></div>
      ${s.posities.map((p, i) => `<div class="posrij">
        <span class="pos" title="${esc(POSNAAM[p.positie] || '')}">${esc(p.positie)}</span>
        <input inputmode="decimal" data-pos="${i}" data-veld="profiel_mm" value="${esc(getal(p.profiel_mm))}" placeholder="mm">
        <input inputmode="numeric" maxlength="4" data-pos="${i}" data-veld="dot" value="${p.dot_week ? String(p.dot_week).padStart(2, '0') + String(p.dot_jaar % 100).padStart(2, '0') : ''}" placeholder="WWJJ">
      </div>`).join('')}
      <div class="knoprij" style="margin-top:8px"><button class="knop" id="zelfde">Waarden van ${esc(s.posities[0].positie)} overnemen voor alle</button></div>`;
  }

  // --- Stap 5: locatie & info ---
  function stapLocatie() {
    const zoekReeks = stapLocatie.zoek || '';
    const reeksen = staat.reeksen.filter(r => !zoekReeks || (r.code + ' ' + r.naam).toLowerCase().includes(zoekReeks.toLowerCase()));
    return `
      <div class="blok"><h2>Locatie in het magazijn</h2>
        ${sk.rekken.length ? `<div class="chips" style="margin-bottom:8px">${sk.rekken.map(r => `<button class="chip ${s.locatie_rek === r ? 'aan' : ''}" data-set="locatie_rek" data-val='${esc(JSON.stringify(r))}'>Rek ${esc(r)}</button>`).join('')}</div>` : ''}
        <div class="rij">
          <div class="veld"><label>Rek</label><input data-bind="locatie_rek" value="${esc(s.locatie_rek ?? '')}" placeholder="bv. A" autocapitalize="characters"></div>
          <div class="veld"><label>Vak</label><input data-bind="locatie_vak" value="${esc(s.locatie_vak ?? '')}" placeholder="bv. 3" inputmode="text"></div>
        </div>
      </div>
      <div class="blok"><h2>Status & herkomst</h2>
        <div class="veld"><span class="lbl">Status</span>
          <div class="chips">${Object.entries(STATUS).map(([k, v]) => `<button class="chip ${s.status === k ? 'aan' : ''}" data-set="status" data-val='"${k}"'>${v}</button>`).join('')}</div></div>
        <div class="veld"><span class="lbl">Herkomst</span>
          <div class="chips">${Object.entries(HERKOMST).map(([k, v]) => `<button class="chip ${s.herkomst === k ? 'aan' : ''}" data-set="herkomst" data-val='"${k}"'>${v}</button>`).join('')}</div></div>
        ${s.herkomst ? `<div class="veld"><label>${s.herkomst === 'stockwagen' ? 'Chassisnummer of stocknummer' : s.herkomst === 'inruil' ? 'Inruil van (klant / nummerplaat / chassis)' : s.herkomst === 'aankoop' ? 'Leverancier / factuur' : 'Omschrijving'}</label>
          <input data-bind="herkomst_ref" value="${esc(s.herkomst_ref ?? '')}" autocomplete="off"></div>` : ''}
      </div>
      <div class="blok"><h2>Prijzen <span class="verborgen-info">(excl. btw)</span></h2>
        <div class="rij">
          ${b ? `<div class="veld"><label>Aankoopprijs €</label><input inputmode="decimal" data-bind="aankoopprijs" value="${esc(getal(s.aankoopprijs))}"></div>` : ''}
          <div class="veld"><label>Verkoopprijs €</label><input inputmode="decimal" data-bind="verkoopprijs" value="${esc(getal(s.verkoopprijs))}"></div>
        </div>
        ${b ? `<p class="hint" id="marge">${margeTekst()}</p>` : ''}
      </div>
      <div class="blok"><h2>Past op</h2>
        <p class="hint" style="margin-top:0">Duid de modelreeksen aan waarop deze set past.</p>
        <div id="wsug"></div>
        <input type="search" class="zoekreeks" id="zoekreeks" placeholder="Zoek reeks, bv. W206 of GLC" value="${esc(zoekReeks)}">
        <div class="reeksen">${reeksen.map(r => `<button data-reeks="${esc(r.code)}" class="${s.past_op.includes(r.code) ? 'aan' : ''}"><b>${esc(r.code)}</b>${esc(r.naam)}</button>`).join('')}</div>
      </div>
      <div class="blok">
        <div class="veld"><label>Schade</label><textarea data-bind="schade" placeholder="bv. stoeprandschade velg LV">${esc(s.schade ?? '')}</textarea></div>
        <div class="veld"><label>Notities</label><textarea data-bind="notities">${esc(s.notities ?? '')}</textarea></div>
      </div>`;
  }

  function margeTekst() {
    const a = parseFloat(String(s.aankoopprijs ?? '').replace(',', '.')), v = parseFloat(String(s.verkoopprijs ?? '').replace(',', '.'));
    if (!isFinite(a) || !isFinite(v)) return 'Marge: vul beide prijzen in.';
    const m = v - a;
    return `Marge: <b>${euro(m)}</b>${a > 0 ? ` (${Math.round((m / a) * 100)}% op aankoop)` : ''}`;
  }

  function toggle(pad, label) {
    const aan = !!haal(s, pad);
    return `<div class="veld"><button type="button" class="toggle ${aan ? 'aan' : ''}" data-toggle="${pad}"><span>${label}</span><span class="sw"></span></button></div>`;
  }

  // --- Events ---
  function koppel() {
    $$('[data-stap]').forEach(x => (x.onclick = () => ga(x.dataset.stap)));
    const stappen = stappenVoor();
    const idx = stappen.findIndex(x => x[0] === stap);
    if ($('#vorige')) $('#vorige').onclick = () => ga(stappen[idx - 1][0]);
    if ($('#volgende')) $('#volgende').onclick = () => ga(stappen[idx + 1][0]);
    if ($('#opslaan')) $('#opslaan').onclick = opslaan;

    $$('[data-set]').forEach(x => (x.onclick = () => {
      const pad = x.dataset.set, w = JSON.parse(x.dataset.val);
      const nieuw = haal(s, pad) === w && pad !== 'type' && pad !== 'aantal' && pad !== 'status' ? null : w; // tweede tik = wissen
      zet(s, pad, nieuw);
      if (pad === 'type' && !bewerk && stap === 'type') { teken(); return; }
      teken();
    }));
    $$('[data-toggle]').forEach(x => (x.onclick = () => { zet(s, x.dataset.toggle, haal(s, x.dataset.toggle) ? 0 : 1); teken(); }));
    $$('[data-bind]').forEach(x => (x.oninput = () => {
      zet(s, x.dataset.bind, x.value);
      if (x.dataset.bind.endsWith('prijs') && $('#marge')) $('#marge').innerHTML = margeTekst();
    }));
    $$('[data-maat]').forEach(x => (x.onclick = () => {
      const m = x.dataset.val.match(/^(\d+)\/(\d+) R(\d+)(C?)$/);
      const a = s.assen[x.dataset.maat];
      Object.assign(a, { band_breedte: +m[1], band_hoogte: +m[2], band_inch: +m[3], band_c: m[4] ? 1 : 0 });
      if (heeftVelgen(s.type) && !a.velg_diameter) a.velg_diameter = +m[3];
      teken();
    }));
    $$('[data-steek]').forEach(x => (x.onclick = () => {
      const [sc, ng] = x.dataset.steek.split('|');
      s.steekcirkel = sc; s.naafgat = Number(ng); teken();
    }));
    $$('[data-reeks]').forEach(x => (x.onclick = () => {
      const c = x.dataset.reeks;
      s.past_op = s.past_op.includes(c) ? s.past_op.filter(y => y !== c) : [...s.past_op, c];
      x.classList.toggle('aan');
    }));
    const ws = $('#wsug');
    if (ws) api('/suggesties', { method: 'POST', body: s }).then(lijst => {
      lijst = lijst.filter(x => !s.past_op.includes(x.code));
      if (!$('#wsug')) return;
      $('#wsug').innerHTML = suggestieHtml(lijst, true);
      $$('#wsug [data-voegtoe]').forEach(btn => (btn.onclick = () => {
        if (!s.past_op.includes(btn.dataset.voegtoe)) s.past_op.push(btn.dataset.voegtoe);
        teken();
      }));
    }).catch(() => {});
    const zr = $('#zoekreeks');
    if (zr) zr.oninput = () => {
      stapLocatie.zoek = zr.value;
      const pos = zr.selectionStart;
      teken();
      const n = $('#zoekreeks'); n.focus(); n.setSelectionRange(pos, pos);
    };
    $$('[data-pos]').forEach(x => (x.oninput = () => {
      const p = s.posities[+x.dataset.pos];
      if (x.dataset.veld === 'dot') {
        const d = x.value.replace(/\D/g, '');
        if (d.length === 4) { p.dot_week = +d.slice(0, 2); p.dot_jaar = 2000 + +d.slice(2); }
        else { p.dot_week = null; p.dot_jaar = null; }
        if (d.length === 4) volgendVeld(x);
      } else {
        p.profiel_mm = x.value;
      }
    }));
    const zelfde = $('#zelfde');
    if (zelfde) zelfde.onclick = () => {
      const eerste = s.posities[0];
      s.posities = s.posities.map((p, i) => (i === 0 ? p : { ...p, profiel_mm: eerste.profiel_mm, dot_week: eerste.dot_week, dot_jaar: eerste.dot_jaar }));
      teken();
    };
    const kop = $('#kopieer');
    if (kop) kop.onclick = async () => {
      try {
        const vorige = await api('/sets/vorige');
        s = kopieVan(vorige);
        toast(`Gegevens van ${vorige.setnr} overgenomen. Profiel, DOT en foto's niet.`);
        ga('fotos');
      } catch (e) { toast(e.message, true); }
    };
    for (const id of ['camera', 'galerij']) {
      const inp = $('#' + id);
      if (inp) inp.onchange = () => voegFotosToe([...inp.files]);
    }
    $$('[data-wegfoto]').forEach(x => (x.onclick = () => verwijderFoto(x.dataset.wegfoto)));
    $$('[data-voor]').forEach(x => (x.onclick = () => maakHoofdfoto(x.dataset.voor)));
  }

  function volgendVeld(el) {
    const velden = $$('[data-pos]');
    const i = velden.indexOf(el);
    if (velden[i + 1]) velden[i + 1].focus();
  }

  async function voegFotosToe(bestanden) {
    const st = $('#fotostatus');
    for (let i = 0; i < bestanden.length; i++) {
      if (st) st.textContent = `Foto ${i + 1} van ${bestanden.length} verwerken…`;
      try {
        const f = await bereidFotoVoor(bestanden[i]);
        if (bewerk) {
          const r = await uploadFoto(s.id, f);
          s.fotos.push({ id: r.id, bestand: r.bestand, volgorde: r.volgorde });
          URL.revokeObjectURL(f.url);
        } else {
          nieuweFotos.push(f);
        }
      } catch (e) { toast(e.message, true); }
    }
    teken();
  }

  async function verwijderFoto(sleutel) {
    if (sleutel.startsWith('n')) { nieuweFotos.splice(+sleutel.slice(1), 1); teken(); return; }
    if (!confirm('Deze foto verwijderen?')) return;
    try {
      await api('/fotos/' + sleutel, { method: 'DELETE' });
      s.fotos = s.fotos.filter(f => String(f.id) !== sleutel);
      teken();
    } catch (e) { toast(e.message, true); }
  }

  async function maakHoofdfoto(sleutel) {
    if (sleutel.startsWith('n')) {
      const [f] = nieuweFotos.splice(+sleutel.slice(1), 1);
      nieuweFotos.unshift(f); teken(); return;
    }
    const i = s.fotos.findIndex(f => String(f.id) === sleutel);
    const [f] = s.fotos.splice(i, 1);
    s.fotos.unshift(f);
    try { await api(`/sets/${s.id}/fotos/volgorde`, { method: 'POST', body: { ids: s.fotos.map(x => x.id) } }); }
    catch (e) { toast(e.message, true); }
    teken();
  }

  function controleer() {
    const fout = [];
    if (!s.type) fout.push('Kies een type.');
    if (heeftBanden(s.type)) {
      for (const as of s.gemengd ? ['V', 'A'] : ['V']) {
        const a = s.assen[as];
        if (!a.band_breedte || !a.band_hoogte || !a.band_inch) fout.push(`Vul de bandenmaat in${s.gemengd ? (as === 'V' ? ' (vooras)' : ' (achteras)') : ''}.`);
      }
      for (const p of s.posities || []) {
        const mm = parseFloat(String(p.profiel_mm ?? '').replace(',', '.'));
        if (isFinite(mm) && (mm < 0 || mm > 20)) fout.push(`Profiel ${p.positie} lijkt niet te kloppen (${p.profiel_mm} mm).`);
        if (p.dot_week && (p.dot_week < 1 || p.dot_week > 53)) fout.push(`DOT-week ${p.positie} moet tussen 01 en 53 liggen.`);
      }
    }
    if (heeftVelgen(s.type)) {
      for (const as of s.gemengd ? ['V', 'A'] : ['V']) {
        const a = s.assen[as];
        if (!a.velg_diameter) fout.push(`Kies de velgdiameter${s.gemengd ? (as === 'V' ? ' (vooras)' : ' (achteras)') : ''}.`);
        if (s.velg_origineel && a.velg_a_nummer && !/^A?\s*\d{3}\s*\d{3}\s*\d{2}\s*\d{2}/i.test(a.velg_a_nummer))
          fout.push(`A-nummer ${a.velg_a_nummer} lijkt niet te kloppen (verwacht bv. A2054012300).`);
      }
    }
    return fout;
  }

  async function opslaan() {
    const fout = controleer();
    if (fout.length) { toast(fout[0], true); return; }
    const knop = $('#opslaan');
    knop.disabled = true;
    const body = { ...s };
    for (const k of ['id', 'setnr', 'fotos', 'marge', 'omschrijving', 'band_maat_v', 'band_maat_a', 'velg_maat_v', 'velg_maat_a',
      'profiel_min', 'aangemaakt_door', 'aangemaakt_door_naam', 'aangemaakt_op', 'gewijzigd_door', 'gewijzigd_door_naam', 'gewijzigd_op']) delete body[k];
    if (heeftBanden(s.type)) body.posities = positiesVoor(s.aantal).map(n => (s.posities || []).find(p => p.positie === n) || { positie: n });
    try {
      let res;
      if (bewerk) {
        res = await api('/sets/' + s.id, { method: 'PUT', body });
        toast('Opgeslagen');
      } else {
        res = await api('/sets', { method: 'POST', body });
        for (let i = 0; i < nieuweFotos.length; i++) {
          knop.textContent = `Foto ${i + 1}/${nieuweFotos.length} uploaden…`;
          try { await uploadFoto(res.id, nieuweFotos[i]); }
          catch (e) { toast(`Foto ${i + 1} niet geüpload: ${e.message}`, true); }
        }
        toast(`Set ${res.setnr} opgeslagen`);
        staat.snelkeuzes = null; // nieuwe merken/rekken/maten meenemen
      }
      location.hash = '#/set/' + res.setnr;
    } catch (e) {
      knop.disabled = false;
      toast(e.message, true);
    }
  }

  teken();
}

// ---------- Beheer / profiel ----------

async function schermBeheer() {
  const b = staat.gebruiker.beheerder;
  titel(b ? 'Beheer' : 'Profiel');
  let html = `<div class="blok"><h2>${esc(staat.gebruiker.naam)}</h2>
    <p class="hint" style="margin-top:0">${b ? 'Beheerder' : 'Gebruiker'}</p>
    <div class="rij"><div class="veld"><label>Huidige pincode</label><input type="password" inputmode="numeric" id="p-oud"></div>
    <div class="veld"><label>Nieuwe pincode</label><input type="password" inputmode="numeric" id="p-nieuw"></div></div>
    <div class="knoprij"><button class="knop" id="p-wijzig">Pincode wijzigen</button><button class="knop gevaar" id="afmelden">Afmelden</button></div></div>`;

  html += `<div class="blok"><h2>Pastabel</h2>
    <p class="hint" style="margin-top:0">Toegelaten velg- en bandenmaten per modelreeks. Hiermee stelt de app voor op welke wagens een set mogelijk past.</p>
    <a class="knop" href="#/pastabel">Pastabel openen</a></div>`;
  if (b) {
    const [gebruikers, inst] = await Promise.all([api('/gebruikers'), api('/instellingen')]);
    const l = inst.backup.laatste;
    html += `
      <div class="blok"><h2>Gebruikers</h2>
        <table class="tabel">${gebruikers.map(g => `<tr>
          <td><b>${esc(g.naam)}</b><br><span class="hint">${g.rol === 'beheerder' ? 'Beheerder' : 'Gebruiker'}${g.actief ? '' : ' · inactief'}</span></td>
          <td style="text-align:right"><button class="chip klein" data-g="${g.id}" data-act="pin">Pincode</button>
            <button class="chip klein" data-g="${g.id}" data-act="rol" data-rol="${g.rol}">${g.rol === 'beheerder' ? '→ gebruiker' : '→ beheerder'}</button>
            <button class="chip klein" data-g="${g.id}" data-act="actief" data-actief="${g.actief}">${g.actief ? 'Deactiveren' : 'Activeren'}</button></td></tr>`).join('')}</table>
        <h3 style="margin-top:16px">Nieuwe gebruiker</h3>
        <div class="rij"><div class="veld"><label>Naam</label><input id="g-naam" autocomplete="off"></div>
          <div class="veld"><label>Pincode</label><input id="g-pin" inputmode="numeric" autocomplete="off"></div></div>
        ${''}<div class="veld"><button type="button" class="toggle" id="g-beheer"><span>Beheerder (ziet aankoopprijs en marge)</span><span class="sw"></span></button></div>
        <button class="knop primair" id="g-maak">Gebruiker toevoegen</button>
      </div>

      <div class="blok"><h2>Back-up</h2>
        <div class="veld"><label>Back-upmap (bv. je OneDrive-map)</label><input id="b-map" value="${esc(inst.backup.map)}" placeholder="C:\\Users\\...\\OneDrive - VAG\\Back-ups\\Bandenvoorraad"></div>
        <div class="rij"><div class="veld"><label>Tijdstip</label><input id="b-uur" value="${esc(inst.backup.uur)}" placeholder="02:00"></div>
          <div class="veld"><label>Bewaar (dagen)</label><input id="b-dagen" inputmode="numeric" value="${esc(inst.backup.bewaar_dagen)}"></div></div>
        <p class="hint">${l ? (l.ok ? `✔ Laatste back-up: ${new Date(l.tijdstip).toLocaleString('nl-BE')} (${l.fotos} nieuwe foto's)` : `✖ Laatste back-up MISLUKT op ${new Date(l.tijdstip).toLocaleString('nl-BE')}: ${esc(l.fout)}`) : 'Nog geen back-up gemaakt.'}</p>
        <div class="knoprij"><button class="knop primair" id="b-bewaar">Instellingen bewaren</button><button class="knop" id="b-nu">Nu back-up maken</button></div>
      </div>

      <div class="blok"><h2>Adres van de app</h2>
        <div class="veld"><label>Basisadres (voor QR-labels)</label><input id="basis" value="${esc(inst.basis_url)}" placeholder="${esc(inst.adressen[0] || 'http://192.168.1.50:8080')}"></div>
        <p class="hint">Gevonden adressen van deze pc: ${inst.adressen.map(esc).join(', ') || '–'}. Laat in de router een vast IP-adres instellen voor deze pc.</p>
        <button class="knop" id="basis-bewaar">Bewaren</button>
      </div>

      <div class="blok"><h2>Labels (Zebra)</h2>
        <div class="rij"><div class="veld"><label>IP-adres printer</label><input id="z-ip" value="${esc(inst.zebra_ip)}" placeholder="bv. 192.168.1.60 (leeg = via browser)" inputmode="decimal"></div>
          <div class="veld"><label>Resolutie</label><select id="z-dpi">${[203, 300, 600].map(d => `<option ${inst.zebra_dpi === d ? 'selected' : ''}>${d}</option>`).join('')}</select></div></div>
        <div class="rij"><div class="veld"><label>Labelbreedte (mm)</label><input id="z-b" inputmode="numeric" value="${esc(inst.label_breedte_mm)}"></div>
          <div class="veld"><label>Labelhoogte (mm)</label><input id="z-h" inputmode="numeric" value="${esc(inst.label_hoogte_mm)}"></div></div>
        <p class="hint">Met een IP-adres stuurt de pc het label rechtstreeks naar de Zebra (poort 9100). Zonder IP druk je af via het printvenster van de browser.</p>
        <button class="knop primair" id="z-bewaar">Bewaren</button>
      </div>

      <div class="blok"><h2>Waarschuwingen</h2>
        <div class="rij">
          <div class="veld"><label>Wettelijk min. (mm)</label><input id="g-profiel_wettelijk" inputmode="decimal" value="${esc(getal(inst.grenzen.profiel_wettelijk))}"></div>
          <div class="veld"><label>Zomer onder (mm)</label><input id="g-profiel_zomer" inputmode="decimal" value="${esc(getal(inst.grenzen.profiel_zomer))}"></div>
          <div class="veld"><label>Winter/all-season onder (mm)</label><input id="g-profiel_winter" inputmode="decimal" value="${esc(getal(inst.grenzen.profiel_winter))}"></div>
          <div class="veld"><label>DOT ouder dan (jaar)</label><input id="g-dot_max_jaar" inputmode="numeric" value="${esc(inst.grenzen.dot_max_jaar)}"></div>
          <div class="veld"><label>In voorraad langer dan (maanden)</label><input id="g-voorraad_max_maanden" inputmode="numeric" value="${esc(inst.grenzen.voorraad_max_maanden)}"></div>
        </div>
        <button class="knop primair" id="g-bewaar">Bewaren</button>
      </div>`;
  }
  app.innerHTML = html;

  $('#afmelden').onclick = async () => { await api('/logout', { method: 'POST' }).catch(() => {}); staat.gebruiker = null; location.hash = '#/login'; };
  $('#p-wijzig').onclick = async () => {
    try { await api('/mijn-pin', { method: 'POST', body: { oud: $('#p-oud').value, nieuw: $('#p-nieuw').value } }); toast('Pincode gewijzigd'); $('#p-oud').value = $('#p-nieuw').value = ''; }
    catch (e) { toast(e.message, true); }
  };
  if (!b) return;

  let nieuwBeheer = false;
  $('#g-beheer').onclick = e => { nieuwBeheer = !nieuwBeheer; e.currentTarget.classList.toggle('aan', nieuwBeheer); };
  $('#g-maak').onclick = async () => {
    try {
      await api('/gebruikers', { method: 'POST', body: { naam: $('#g-naam').value, pin: $('#g-pin').value, rol: nieuwBeheer ? 'beheerder' : 'gebruiker' } });
      toast('Gebruiker toegevoegd'); schermBeheer();
    } catch (e) { toast(e.message, true); }
  };
  $$('[data-g]').forEach(x => (x.onclick = async () => {
    const id = x.dataset.g, act = x.dataset.act;
    let body;
    if (act === 'pin') { const p = prompt('Nieuwe pincode (4–8 cijfers):'); if (!p) return; body = { pin: p }; }
    if (act === 'rol') body = { rol: x.dataset.rol === 'beheerder' ? 'gebruiker' : 'beheerder' };
    if (act === 'actief') body = { actief: x.dataset.actief === '1' ? 0 : 1 };
    try { await api('/gebruikers/' + id, { method: 'PUT', body }); toast('Aangepast'); schermBeheer(); }
    catch (e) { toast(e.message, true); }
  }));
  $('#b-bewaar').onclick = async () => {
    try {
      await api('/instellingen', { method: 'PUT', body: { backup_map: $('#b-map').value, backup_uur: $('#b-uur').value, backup_bewaar_dagen: $('#b-dagen').value } });
      toast('Back-upinstellingen bewaard');
    } catch (e) { toast(e.message, true); }
  };
  $('#b-nu').onclick = async e => {
    e.target.disabled = true; e.target.textContent = 'Bezig…';
    try { const r = await api('/backup/nu', { method: 'POST' }); toast(r.ok ? 'Back-up gelukt' : 'Back-up mislukt: ' + r.fout, !r.ok); }
    catch (err) { toast(err.message, true); }
    schermBeheer();
  };
  $('#z-bewaar').onclick = async () => {
    try {
      await api('/instellingen', { method: 'PUT', body: { zebra_ip: $('#z-ip').value, zebra_dpi: $('#z-dpi').value, label_breedte_mm: $('#z-b').value, label_hoogte_mm: $('#z-h').value } });
      toast('Labelinstellingen bewaard');
    } catch (e) { toast(e.message, true); }
  };
  $('#g-bewaar').onclick = async () => {
    const grenzen = {};
    for (const k of ['profiel_wettelijk', 'profiel_zomer', 'profiel_winter', 'dot_max_jaar', 'voorraad_max_maanden']) grenzen[k] = $('#g-' + k).value;
    try { await api('/instellingen', { method: 'PUT', body: { grenzen } }); toast('Grenzen bewaard'); }
    catch (e) { toast(e.message, true); }
  };
  $('#basis-bewaar').onclick = async () => {
    try { await api('/instellingen', { method: 'PUT', body: { basis_url: $('#basis').value } }); toast('Bewaard'); }
    catch (e) { toast(e.message, true); }
  };
}

// ---------- Pastabel ----------

async function schermPastabel() {
  titel('Pastabel', true);
  const lijst = await api('/pastabel/overzicht');
  const b = staat.gebruiker.beheerder;
  const nate = lijst.reduce((t, r) => t + (r.rijen - (r.bevestigd || 0)), 0);
  app.innerHTML = `
    <div class="waarsch">Startgegevens zijn richtwaarden. Kijk elke rij na met COC/EPC en bevestig ze. Nog ${nate} rij${nate === 1 ? '' : 'en'} na te kijken.</div>
    <div class="blok"><table class="tabel">
      ${['PW', 'LCV'].map(cat => `<tr><th colspan="2">${cat === 'PW' ? 'Personenwagens' : 'Bestelwagens'}</th></tr>
        ${lijst.filter(r => r.categorie === cat).map(r => `<tr class="klikrij" data-code="${esc(r.code)}">
          <td><b>${esc(r.code)}</b> ${esc(r.naam)}${r.actief ? '' : ' <span class="hint">(inactief)</span>'}<br><span class="hint">${esc(r.bouwjaren || '')}</span></td>
          <td style="text-align:right;white-space:nowrap">${!r.rijen ? '<span class="hint">geen maten</span>'
            : r.bevestigd === r.rijen ? '<span class="tag st-voorraad">bevestigd</span>'
            : `<span class="tag st-gereserveerd">${r.rijen - (r.bevestigd || 0)} na te kijken</span>`} ›</td></tr>`).join('')}`).join('')}
    </table></div>
    ${b ? `<div class="blok"><h2>Modelreeks toevoegen</h2>
      <div class="rij"><div class="veld"><label>Code</label><input id="m-code" placeholder="bv. W177" autocapitalize="characters"></div>
        <div class="veld"><label>Naam</label><input id="m-naam" placeholder="bv. A-Klasse"></div></div>
      <div class="rij"><div class="veld"><label>Categorie</label><select id="m-cat"><option value="PW">Personenwagen</option><option value="LCV">Bestelwagen</option></select></div>
        <div class="veld"><label>Bouwjaren</label><input id="m-jaar" placeholder="bv. 2018–"></div></div>
      <button class="knop primair" id="m-maak">Toevoegen</button></div>` : ''}`;
  $$('[data-code]').forEach(r => (r.onclick = () => (location.hash = '#/pastabel/' + encodeURIComponent(r.dataset.code))));
  const mk = $('#m-maak');
  if (mk) mk.onclick = async () => {
    try {
      await api('/modelreeksen', { method: 'POST', body: { code: $('#m-code').value, naam: $('#m-naam').value, categorie: $('#m-cat').value, bouwjaren: $('#m-jaar').value } });
      staat.reeksen = null; toast('Modelreeks toegevoegd'); schermPastabel();
    } catch (e) { toast(e.message, true); }
  };
}

async function schermPastabelReeks(code) {
  titel('Pastabel ' + code, true);
  const [overzicht, rijen] = await Promise.all([api('/pastabel/overzicht'), api('/pastabel?code=' + encodeURIComponent(code))]);
  const reeks = overzicht.find(r => r.code === code);
  if (!reeks) throw new Error('Modelreeks niet gevonden');
  const b = staat.gebruiker.beheerder;
  const AS = { VA: 'voor + achter', V: 'vooras', A: 'achteras' };
  let bewerk = null; // id of 'nieuw'

  const veld = (id, label, w, extra = '') => `<div class="veld"><label>${label}</label><input id="${id}" value="${esc(w ?? '')}" ${extra}></div>`;
  const form = r => `<div class="blok bewerkrij">
      <div class="veld"><span class="lbl">As</span><div class="seg" id="r-as">${Object.entries(AS).map(([k, v]) => `<button data-as="${k}" class="${(r.as_code || 'VA') === k ? 'aan' : ''}">${v}</button>`).join('')}</div></div>
      <div class="rij rij3">${veld('r-d', 'Inch', r.velg_diameter, 'inputmode="numeric"')}${veld('r-jmin', 'J min', getal(r.velg_breedte_min), 'inputmode="decimal"')}${veld('r-jmax', 'J max', getal(r.velg_breedte_max), 'inputmode="decimal"')}</div>
      <div class="rij">${veld('r-etmin', 'ET min', r.et_min, 'inputmode="numeric"')}${veld('r-etmax', 'ET max', r.et_max, 'inputmode="numeric"')}</div>
      ${veld('r-maten', 'Bandenmaten (komma-gescheiden)', r.bandenmaten, 'placeholder="225/45 R18, 245/40 R18"')}
      <div class="rij">${veld('r-steek', 'Steekcirkel', r.steekcirkel ?? rijen[0]?.steekcirkel ?? '5x112')}${veld('r-naaf', 'Naafgat', getal(r.naafgat ?? rijen[0]?.naafgat ?? 66.6), 'inputmode="decimal"')}</div>
      ${veld('r-opm', 'Opmerking', r.opmerking)}
      <div class="knoprij"><button class="knop" id="r-annuleer">Annuleren</button><button class="knop" id="r-bewaar">Bewaren</button><button class="knop primair" id="r-bevestig">Bewaren + bevestigen</button></div>
      ${b && r.id ? `<div class="knoprij" style="margin-top:8px"><button class="knop gevaar" id="r-weg">Rij verwijderen</button></div>` : ''}
    </div>`;

  function teken() {
    const nate = rijen.filter(r => r.status !== 'bevestigd').length;
    app.innerHTML = `
      <div class="kop-detail"><span class="setnr">${esc(code)}</span><span>${esc(reeks.naam)}</span></div>
      <p class="hint">Mogelijke suggesties blijven altijd "mogelijk passend – controleer COC/EPC", ook als een rij bevestigd is.</p>
      ${rijen.length && nate ? `<div class="knoprij"><button class="knop geel" id="alles">✓ Alle ${nate} rijen bevestigen</button></div>` : ''}
      ${rijen.map(r => bewerk === r.id ? form(r) : `<div class="blok">
        <div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start">
          <div><b style="font-size:18px">${r.velg_diameter}"</b> · ${AS[r.as_code]}<br>
            ${r.velg_breedte_min != null ? `${getal(r.velg_breedte_min)}${r.velg_breedte_max != null && r.velg_breedte_max !== r.velg_breedte_min ? '–' + getal(r.velg_breedte_max) : ''}J` : 'J ?'}
            · ET ${r.et_min ?? '?'}${r.et_max != null && r.et_max !== r.et_min ? '–' + r.et_max : ''}
            · ${esc(r.steekcirkel || '?')} / ${esc(getal(r.naafgat) || '?')}
            <div style="font-weight:700;margin-top:4px">${esc(r.bandenmaten || 'geen bandenmaten')}</div>
            ${r.opmerking ? `<div class="hint">${esc(r.opmerking)}</div>` : ''}
            <div class="hint">${r.status === 'bevestigd' ? `✔ bevestigd door ${esc(r.bevestigd_door_naam || '?')} op ${datum(r.bevestigd_op)}` : 'na te kijken'}</div>
          </div>
          <span class="tag ${r.status === 'bevestigd' ? 'st-voorraad' : 'st-gereserveerd'}">${r.status === 'bevestigd' ? 'bevestigd' : 'na te kijken'}</span>
        </div>
        <div class="knoprij" style="margin-top:10px">
          <button class="knop" data-bewerk="${r.id}">✎ Wijzigen</button>
          ${r.status !== 'bevestigd' ? `<button class="knop primair" data-bevestig="${r.id}">✓ Bevestigen</button>` : ''}
        </div></div>`).join('')}
      ${bewerk === 'nieuw' ? form({}) : `<div class="knoprij"><button class="knop" id="nieuwrij">＋ Maat toevoegen</button></div>`}
      ${b ? `<div class="blok" style="margin-top:20px"><h3>Modelreeks</h3>
        <div class="rij">${veld('m-naam', 'Naam', reeks.naam)}${veld('m-jaar', 'Bouwjaren', reeks.bouwjaren)}</div>
        <div class="knoprij"><button class="knop" id="m-bewaar">Bewaren</button>
          <button class="knop ${reeks.actief ? 'gevaar' : ''}" id="m-actief">${reeks.actief ? 'Verbergen (inactief)' : 'Terug activeren'}</button></div></div>` : ''}`;
    koppel();
  }

  async function herlaad() { rijen.splice(0, rijen.length, ...(await api('/pastabel?code=' + encodeURIComponent(code)))); bewerk = null; teken(); }

  function koppel() {
    $$('[data-bewerk]').forEach(x => (x.onclick = () => { bewerk = Number(x.dataset.bewerk); teken(); }));
    $$('[data-bevestig]').forEach(x => (x.onclick = async () => {
      try { await api(`/pastabel/${x.dataset.bevestig}/bevestig`, { method: 'POST' }); toast('Bevestigd'); herlaad(); } catch (e) { toast(e.message, true); }
    }));
    const al = $('#alles');
    if (al) al.onclick = async () => {
      if (!confirm(`Heb je alle rijen van ${code} nagekeken met COC/EPC?`)) return;
      try { const r = await api(`/pastabel/reeks/${encodeURIComponent(code)}/bevestig`, { method: 'POST' }); toast(`${r.aantal} rijen bevestigd`); herlaad(); } catch (e) { toast(e.message, true); }
    };
    const nr = $('#nieuwrij'); if (nr) nr.onclick = () => { bewerk = 'nieuw'; teken(); };
    if ($('#r-as')) {
      let as = $('#r-as .aan').dataset.as;
      $$('#r-as button').forEach(x => (x.onclick = () => { as = x.dataset.as; $$('#r-as button').forEach(y => y.classList.toggle('aan', y === x)); }));
      const body = bevestig => ({ code, as_code: as, velg_diameter: $('#r-d').value, velg_breedte_min: $('#r-jmin').value, velg_breedte_max: $('#r-jmax').value,
        et_min: $('#r-etmin').value, et_max: $('#r-etmax').value, bandenmaten: $('#r-maten').value, steekcirkel: $('#r-steek').value,
        naafgat: $('#r-naaf').value, opmerking: $('#r-opm').value, bevestig });
      const bewaar = async bevestig => {
        try {
          if (bewerk === 'nieuw') {
            const r = await api('/pastabel', { method: 'POST', body: body(false) });
            if (bevestig) await api(`/pastabel/${r.id}/bevestig`, { method: 'POST' });
          } else await api('/pastabel/' + bewerk, { method: 'PUT', body: body(bevestig) });
          toast(bevestig ? 'Bewaard en bevestigd' : 'Bewaard – staat op "na te kijken"'); herlaad();
        } catch (e) { toast(e.message, true); }
      };
      $('#r-bewaar').onclick = () => bewaar(false);
      $('#r-bevestig').onclick = () => bewaar(true);
      $('#r-annuleer').onclick = () => { bewerk = null; teken(); };
      const weg = $('#r-weg');
      if (weg) weg.onclick = async () => {
        if (!confirm('Deze rij verwijderen?')) return;
        try { await api('/pastabel/' + bewerk, { method: 'DELETE' }); herlaad(); } catch (e) { toast(e.message, true); }
      };
    }
    const mb = $('#m-bewaar');
    if (mb) mb.onclick = async () => {
      try { await api('/modelreeksen/' + encodeURIComponent(code), { method: 'PUT', body: { naam: $('#m-naam').value, bouwjaren: $('#m-jaar').value } }); staat.reeksen = null; toast('Bewaard'); }
      catch (e) { toast(e.message, true); }
    };
    const ma = $('#m-actief');
    if (ma) ma.onclick = async () => {
      try { await api('/modelreeksen/' + encodeURIComponent(code), { method: 'PUT', body: { actief: !reeks.actief } }); staat.reeksen = null; reeks.actief = !reeks.actief; toast('Aangepast'); teken(); }
      catch (e) { toast(e.message, true); }
    };
  }
  teken();
}

// ---------- Start ----------

(async function start() {
  try {
    const st = await api('/status');
    staat.gebruiker = st.gebruiker;
  } catch (e) { /* router toont login */ }
  // Service worker enkel in een beveiligde context (https of localhost).
  if ('serviceWorker' in navigator && window.isSecureContext) navigator.serviceWorker.register('sw.js').catch(() => {});
  router();
})();
