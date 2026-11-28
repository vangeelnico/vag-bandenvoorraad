// QR-labels 100x100 mm: als ZPL (rechtstreeks naar de Zebra) of als HTML (printen via de browser).
const net = require('net');
const QRCode = require('qrcode');
const cfg = require('./config');
const { instelling } = require('./db');
const { bandMaat, velgMaat, heeftBanden, heeftVelgen } = require('./sets');

const TYPE = { banden: 'Banden', velgen: 'Velgen', wielen: 'Complete wielen' };
const SEIZOEN = { zomer: 'Zomer', winter: 'Winter', allseason: 'All-season' };

function instellingen() {
  return {
    ip: (instelling('zebra_ip', '') || '').trim(),
    poort: Number(instelling('zebra_poort', 9100)) || 9100,
    dpi: Number(instelling('zebra_dpi', 203)) || 203,
    breedte: Number(instelling('label_breedte_mm', 100)) || 100,
    hoogte: Number(instelling('label_hoogte_mm', 100)) || 100
  };
}

function basisUrl(req) {
  const b = (instelling('basis_url', cfg.basisUrl) || '').trim().replace(/\/+$/, '');
  return b || `${req.protocol}://${req.get('host')}`;
}

// Tekstregels voor een label (gedeeld door ZPL en HTML).
function inhoud(s) {
  const V = s.assen.V || {}, A = s.assen.A || {};
  const regels = [];
  if (heeftBanden(s.type)) {
    const mv = bandMaat(V), ma = bandMaat(A);
    regels.push({ groot: true, t: s.gemengd && ma && ma !== mv ? `${mv} / ${ma}` : mv });
    const idx = [`${V.lastindex || ''}${V.snelheidsindex || ''}`, V.xl ? 'XL' : '', s.runflat ? 'RunFlat' : ''].filter(Boolean).join(' ');
    regels.push({ t: [s.band_merk, s.band_model, idx].filter(Boolean).join(' ') });
  }
  if (heeftVelgen(s.type)) {
    const vv = velgMaat(V), va = velgMaat(A);
    regels.push({ groot: !heeftBanden(s.type), t: (s.velg_origineel ? 'Orig. MB ' : '') + (s.gemengd && va && va !== vv ? `${vv} / ${va}` : vv) });
    const anr = [V.velg_a_nummer, s.gemengd && A.velg_a_nummer !== V.velg_a_nummer ? A.velg_a_nummer : null].filter(Boolean).join(' / ');
    if (anr) regels.push({ t: anr });
  }
  const profielen = (s.posities || []).map(p => p.profiel_mm).filter(x => x != null);
  const jaren = (s.posities || []).map(p => p.dot_jaar).filter(Boolean);
  return {
    setnr: s.setnr,
    kop: `${s.aantal}x ${TYPE[s.type]}${s.seizoen ? ' - ' + SEIZOEN[s.seizoen] : ''}`,
    regels,
    locatie: [s.locatie_rek, s.locatie_vak].filter(Boolean).join('-'),
    profiel: profielen.length ? `Profiel ${[...new Set([Math.min(...profielen), Math.max(...profielen)])].map(x => String(x).replace('.', ',')).join('-')} mm` : '',
    dot: jaren.length ? `DOT ${Math.min(...jaren) === Math.max(...jaren) ? jaren[0] : Math.min(...jaren) + '-' + Math.max(...jaren)}` : '',
    pastOp: (s.past_op || []).slice(0, 6).join(' ')
  };
}

// ---------- ZPL ----------

function zplTekst(t) {
  return String(t ?? '').replace(/[\^~\\]/g, ' ');
}

function zpl(sets, url) {
  const o = instellingen();
  const d = o.dpi / 25.4;           // dots per mm
  const mm = x => Math.round(x * d);
  const W = mm(o.breedte), H = mm(o.hoogte);
  const marge = 5;
  const breed = o.breedte - 2 * marge;

  return sets.map(s => {
    const i = inhoud(s);
    const r = [];
    r.push('^XA', '^CI28', `^PW${W}`, `^LL${H}`, '^LH0,0');
    // Setnummer groot, met balk eronder
    r.push(`^FO${mm(marge)},${mm(4)}^A0N,${mm(15)},${mm(13)}^FD${zplTekst(i.setnr)}^FS`);
    r.push(`^FO${mm(marge)},${mm(20.5)}^GB${mm(breed)},${mm(0.8)},${mm(0.8)}^FS`);
    let y = 23;
    r.push(`^FO${mm(marge)},${mm(y)}^A0N,${mm(5)},${mm(5)}^FB${mm(breed)},1,0,L^FD${zplTekst(i.kop)}^FS`); y += 7;
    for (const regel of i.regels) {
      const h = regel.groot ? 7 : 4.5;
      r.push(`^FO${mm(marge)},${mm(y)}^A0N,${mm(h)},${mm(h)}^FB${mm(breed)},1,0,L^FD${zplTekst(regel.t)}^FS`);
      y += h + 2;
    }
    // QR linksonder
    // QR (foutcorrectie M): een URL tot ±60 tekens = versie 4 = 33 modules. Grootte past zich aan de vrije ruimte aan.
    const qrY = Math.max(y + 1, o.hoogte - 46);
    const qrMm = Math.min(42, o.hoogte - qrY - 3);
    const qrMag = Math.max(2, Math.min(10, Math.floor(mm(qrMm) / 33)));
    r.push(`^FO${mm(marge) - 10},${mm(qrY)}^BQN,2,${qrMag}^FDMA,${zplTekst(url + '/s/' + s.setnr)}^FS`);
    // Rechts van de QR: locatie en extra info
    const x2 = marge + 46, b2 = o.breedte - x2 - marge;
    let y2 = qrY + 2;
    if (i.locatie) {
      r.push(`^FO${mm(x2)},${mm(y2)}^A0N,${mm(4)},${mm(4)}^FDLocatie^FS`); y2 += 5;
      r.push(`^FO${mm(x2)},${mm(y2)}^A0N,${mm(10)},${mm(9)}^FB${mm(b2)},1,0,L^FD${zplTekst(i.locatie)}^FS`); y2 += 12;
    }
    for (const t of [i.profiel, i.dot, i.pastOp]) {
      if (!t) continue;
      r.push(`^FO${mm(x2)},${mm(y2)}^A0N,${mm(4)},${mm(4)}^FB${mm(b2)},2,0,L^FD${zplTekst(t)}^FS`);
      y2 += t === i.pastOp ? 10 : 5.5;
    }
    r.push('^XZ');
    return r.join('\n');
  }).join('\n');
}

function stuurNaarPrinter(data) {
  const o = instellingen();
  if (!o.ip) return Promise.reject(new Error('Geen IP-adres van de Zebra-printer ingesteld (Beheer → Labels).'));
  return new Promise((ok, nok) => {
    const sock = net.createConnection({ host: o.ip, port: o.poort });
    sock.setTimeout(6000);
    sock.on('connect', () => sock.end(data, 'utf8'));
    sock.on('close', fout => (fout ? null : ok()));
    sock.on('timeout', () => { sock.destroy(); nok(new Error(`Printer ${o.ip} antwoordt niet (time-out).`)); });
    sock.on('error', e => nok(new Error(`Printer ${o.ip} niet bereikbaar: ${e.message}`)));
  });
}

// ---------- HTML (printen via de browser) ----------

const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function html(sets, url) {
  const o = instellingen();
  const labels = await Promise.all(sets.map(async s => {
    const i = inhoud(s);
    const qr = await QRCode.toString(`${url}/s/${s.setnr}`, { type: 'svg', margin: 0, errorCorrectionLevel: 'M' });
    return `<section class="label">
      <div class="nr">${esc(i.setnr)}</div>
      <div class="kop">${esc(i.kop)}</div>
      ${i.regels.map(r => `<div class="${r.groot ? 'groot' : 'regel'}">${esc(r.t)}</div>`).join('')}
      <div class="onder">
        <div class="qr">${qr}</div>
        <div class="rechts">
          ${i.locatie ? `<div class="klein">Locatie</div><div class="loc">${esc(i.locatie)}</div>` : ''}
          ${[i.profiel, i.dot, i.pastOp].filter(Boolean).map(t => `<div class="klein">${esc(t)}</div>`).join('')}
        </div>
      </div>
    </section>`;
  }));
  return `<!doctype html><html lang="nl-BE"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Labels ${esc(sets.map(s => s.setnr).join(', '))}</title>
<style>
  @page { size: ${o.breedte}mm ${o.hoogte}mm; margin: 0; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: Arial, Helvetica, sans-serif; color: #000; background: #ddd; }
  .label { width: ${o.breedte}mm; height: ${o.hoogte}mm; padding: 4mm 5mm; background: #fff; overflow: hidden;
           display: flex; flex-direction: column; page-break-after: always; break-after: page; margin: 0 auto 6mm; }
  .nr { font-size: 14mm; font-weight: 900; line-height: 1; border-bottom: 0.8mm solid #000; padding-bottom: 1.5mm; }
  .kop { font-size: 5mm; font-weight: 700; margin-top: 2mm; }
  .groot { font-size: 7mm; font-weight: 900; margin-top: 1.5mm; white-space: nowrap; overflow: hidden; }
  .regel { font-size: 4.5mm; margin-top: 1mm; white-space: nowrap; overflow: hidden; }
  .onder { margin-top: auto; display: flex; gap: 4mm; align-items: flex-end; }
  .qr svg { width: 36mm; height: 36mm; display: block; }
  .rechts { flex: 1; min-width: 0; }
  .klein { font-size: 4mm; margin-top: 1mm; }
  .loc { font-size: 10mm; font-weight: 900; line-height: 1.05; }
  .balk { position: sticky; top: 0; background: #003a70; color: #fff; padding: 10px 16px; display: flex; gap: 10px; align-items: center; font-size: 16px; margin-bottom: 6mm; }
  .balk button { font-size: 16px; padding: 10px 16px; border: 0; border-radius: 8px; background: #ffc600; color: #003a70; font-weight: 700; }
  @media print { body { background: #fff; } .balk { display: none; } .label { margin: 0; } }
</style></head><body>
<div class="balk"><span style="flex:1">${sets.length} label${sets.length === 1 ? '' : 's'} · ${o.breedte}×${o.hoogte} mm</span>
  <button onclick="window.print()">Afdrukken</button></div>
${labels.join('\n')}
</body></html>`;
}

module.exports = { zpl, html, stuurNaarPrinter, basisUrl, instellingen };
