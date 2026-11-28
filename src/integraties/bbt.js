// LATER: koppeling met BBT via de bestaande BBT MCP-server / API.
// Doel: een klantwagen of stockwagen opzoeken op nummerplaat of chassisnummer
// en de modelreeks teruggeven, zodat de app de passende sets kan tonen.
//
// Verwachte vorm van het resultaat:
//   { gevonden: true, bron: 'bbt', nummerplaat, chassisnummer, merk, model,
//     modelreeks: 'W206', bouwjaar, bandenmaat_v, bandenmaat_a }

async function zoekWagen(/* { nummerplaat, chassisnummer } */) {
  return { gevonden: false, fout: 'BBT-koppeling is nog niet geactiveerd.' };
}

module.exports = { actief: false, zoekWagen };
