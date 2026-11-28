// LATER: optionele koppeling met de Wheel-Size.com Fitment API.
// BELANGRIJK: enkel live opvragen en tonen. De gegevens NIET opslaan in onze
// database of cache (dat verbieden hun gebruiksvoorwaarden).
//
// Verwachte vorm van het resultaat:
//   { bron: 'wheel-size', modelreeks, opties: [{ as, velg_diameter, velg_breedte, et, bandenmaat }] }

async function fitment(/* { modelreeks, bouwjaar } */) {
  return { beschikbaar: false, fout: 'Wheel-Size-koppeling is nog niet geactiveerd.' };
}

module.exports = { actief: false, fitment };
