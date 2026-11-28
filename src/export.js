// Export van de (gefilterde) lijst naar Excel of CSV, met totale voorraadwaarde.
const ExcelJS = require('exceljs');

const TYPE = { banden: 'Banden', velgen: 'Velgen', wielen: 'Complete wielen' };
const STATUS = { voorraad: 'In voorraad', gereserveerd: 'Gereserveerd', verkocht: 'Verkocht', gemonteerd: 'Gemonteerd', afgevoerd: 'Afgevoerd' };
const SEIZOEN = { zomer: 'Zomer', winter: 'Winter', allseason: 'All-season' };
const HERKOMST = { inruil: 'Inruil', stockwagen: 'Van stockwagen', aankoop: 'Aankoop', andere: 'Andere' };
const jn = v => (v == null ? '' : v ? 'ja' : 'nee');

function kolommen(beheerder) {
  const pos = p => s => (s.posities || []).find(x => x.positie === p) || {};
  const k = [
    ['Setnr', 10, s => s.setnr],
    ['Type', 15, s => TYPE[s.type]],
    ['Aantal', 7, s => s.aantal],
    ['Status', 13, s => STATUS[s.status]],
    ['Rek', 6, s => s.locatie_rek || ''],
    ['Vak', 6, s => s.locatie_vak || ''],
    ['Merk', 13, s => s.band_merk || ''],
    ['Model', 18, s => s.band_model || ''],
    ['Seizoen', 10, s => SEIZOEN[s.seizoen] || ''],
    ['Bandenmaat voor', 20, s => s.band_maat_v || ''],
    ['Bandenmaat achter', 20, s => (s.gemengd ? s.band_maat_a : '') || ''],
    ['Runflat', 8, s => jn(s.runflat)],
    ['Velg voor', 16, s => s.velg_maat_v || ''],
    ['Velg achter', 16, s => (s.gemengd ? s.velg_maat_a : '') || ''],
    ['Orig. MB', 8, s => jn(s.velg_origineel)],
    ['A-nr voor', 14, s => s.assen?.V?.velg_a_nummer || ''],
    ['A-nr achter', 14, s => (s.gemengd ? s.assen?.A?.velg_a_nummer : '') || ''],
    ['Steekcirkel', 10, s => s.steekcirkel || ''],
    ['Kleur', 12, s => s.velg_kleur || ''],
    ['TPMS', 6, s => jn(s.tpms)],
    ...['LV', 'RV', 'LA', 'RA'].map(p => [`Profiel ${p}`, 9, s => pos(p)(s).profiel_mm ?? '']),
    ['Profiel min', 10, s => s.profiel_min ?? ''],
    ['DOT oudste', 10, s => {
      const d = (s.posities || []).filter(p => p.dot_jaar).sort((a, b) => a.dot_jaar - b.dot_jaar || (a.dot_week || 0) - (b.dot_week || 0))[0];
      return d ? `${String(d.dot_week || '').padStart(2, '0')}/${d.dot_jaar}` : '';
    }],
    ['Past op', 20, s => (s.past_op || []).join(', ')],
    ['Herkomst', 14, s => HERKOMST[s.herkomst] || ''],
    ['Herkomst ref.', 18, s => s.herkomst_ref || ''],
  ];
  if (beheerder) k.push(['Aankoopprijs', 12, s => s.aankoopprijs ?? '', 'euro']);
  k.push(['Verkoopprijs', 12, s => s.verkoopprijs ?? '', 'euro']);
  if (beheerder) k.push(['Marge', 11, s => s.marge ?? '', 'euro']);
  k.push(
    ['In voorraad sinds', 13, s => s.in_voorraad_sinds || ''],
    ['Waarschuwingen', 40, s => (s.waarschuwingen || []).map(w => w.tekst).join(' | ')],
    ['Schade', 25, s => s.schade || ''],
    ['Notities', 30, s => s.notities || '']
  );
  return k;
}

function totalen(lijst) {
  const som = veld => Math.round(lijst.reduce((t, s) => t + (s[veld] || 0), 0) * 100) / 100;
  return {
    aantal: lijst.length,
    aankoop: som('aankoopprijs'),
    verkoop: som('verkoopprijs'),
    zonderAankoop: lijst.filter(s => s.aankoopprijs == null).length,
    zonderVerkoop: lijst.filter(s => s.verkoopprijs == null).length
  };
}

async function xlsx(lijst, beheerder, filterTekst) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Bandenvoorraad VAG N.V.';
  const ws = wb.addWorksheet('Voorraad', { views: [{ state: 'frozen', ySplit: 1 }] });
  const k = kolommen(beheerder);
  ws.columns = k.map(([header, width]) => ({ header, width }));
  ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF003A70' } };
  for (const s of lijst) ws.addRow(k.map(([, , f]) => f(s)));
  k.forEach(([, , , fmt], i) => { if (fmt === 'euro') ws.getColumn(i + 1).numFmt = '€ #,##0.00'; });
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: k.length } };

  const t = totalen(lijst);
  const ov = wb.addWorksheet('Totalen');
  ov.columns = [{ width: 38 }, { width: 18 }];
  const rijen = [
    ['Bandenvoorraad VAG N.V.', ''],
    ['Export op', new Date().toLocaleString('nl-BE')],
    ['Filters', filterTekst || 'geen'],
    ['', ''],
    ['Aantal sets', t.aantal],
    ...(beheerder ? [['Totale voorraadwaarde aankoop (excl. btw)', t.aankoop]] : []),
    ['Totale voorraadwaarde verkoop (excl. btw)', t.verkoop],
    ...(beheerder ? [['Totale marge (excl. btw)', Math.round((t.verkoop - t.aankoop) * 100) / 100]] : []),
    ...(beheerder && t.zonderAankoop ? [['Sets zonder aankoopprijs', t.zonderAankoop]] : []),
    ...(t.zonderVerkoop ? [['Sets zonder verkoopprijs', t.zonderVerkoop]] : [])
  ];
  rijen.forEach(r => ov.addRow(r));
  ov.getRow(1).font = { bold: true, size: 14 };
  ov.eachRow((row, i) => { if (i > 5 && /waarde|marge/i.test(row.getCell(1).value)) row.getCell(2).numFmt = '€ #,##0.00'; });
  return wb.xlsx.writeBuffer();
}

// CSV voor Belgische Excel: puntkomma, decimale komma, UTF-8 met BOM.
function csv(lijst, beheerder) {
  const k = kolommen(beheerder);
  const cel = v => {
    if (typeof v === 'number') return String(v).replace('.', ',');
    const t = String(v ?? '');
    return /[;"\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  };
  const regels = [k.map(([h]) => cel(h)).join(';')];
  for (const s of lijst) regels.push(k.map(([, , f]) => cel(f(s))).join(';'));
  const t = totalen(lijst);
  regels.push('');
  regels.push(`${cel('Aantal sets')};${t.aantal}`);
  if (beheerder) regels.push(`${cel('Totale voorraadwaarde aankoop (excl. btw)')};${cel(t.aankoop)}`);
  regels.push(`${cel('Totale voorraadwaarde verkoop (excl. btw)')};${cel(t.verkoop)}`);
  return '﻿' + regels.join('\r\n');
}

module.exports = { xlsx, csv, totalen };
