# Bandenvoorraad VAG N.V.

Webapp om banden, velgen en complete wielen bij te houden. Draait op de Windows-pc in de garage. Collega's openen de app via de wifi in de browser van hun gsm of tablet.

- Node.js + SQLite (één bestand), foto's als bestanden op schijf
- Login met naam + pincode. Enkel beheerders zien de aankoopprijs en de marge.
- Elke nacht een automatische back-up naar een map naar keuze (OneDrive)

## 1. Installatie op Windows

1. Installeer **Node.js 22 LTS** (of nieuwer) van <https://nodejs.org> als het er nog niet op staat. Controleer dat in een opdrachtprompt met `node -v`.
2. Haal de code binnen in bv. `C:\VAG\bandenvoorraad`:

   ```bat
   cd C:\VAG
   git clone https://github.com/vangeelnico/vag-bandenvoorraad.git bandenvoorraad
   cd bandenvoorraad
   npm install --omit=dev
   ```

   Heb je geen git? Download dan de zip via GitHub (*Code → Download ZIP*) en pak die uit.
3. Optioneel: kopieer `config.example.json` naar `config.json` om de poort (standaard 8080) of de datamap te wijzigen.
4. Eerste keer starten om te testen:

   ```bat
   node server.js
   ```

   Het venster toont het adres, bv. `http://192.168.1.50:8080`. Open dat adres en maak de eerste gebruiker aan. Die wordt automatisch **beheerder**.
5. **Firewall openzetten** (eenmalig, in een opdrachtprompt *als administrator*):

   ```bat
   netsh advfirewall firewall add rule name="VAG Bandenvoorraad" dir=in action=allow protocol=TCP localport=8080 profile=private,domain
   ```

6. **Vast IP-adres**: laat in de router een vaste IP (DHCP-reservatie) instellen voor deze pc. De QR-labels bevatten het adres van de pc. Verandert het, dan werken de labels niet meer.

### Op de gsm zetten
- **iPhone**: open het adres in Safari → deelknop → *Zet op beginscherm*.
- **Android**: open het adres in Chrome → menu ⋮ → *Toevoegen aan startscherm*.

De app werkt via `http://` op het lokale netwerk. Ze opent schermvullend met een eigen icoon, maar werkt niet offline. Dat is ook niet nodig, want de server staat in de garage.

## 2. Automatisch opstarten (Taakplanner)

`start.bat` start de app en schrijft de logboeken naar `logs\app.log`. Laat Windows dit bij elke opstart uitvoeren. Open een opdrachtprompt **als administrator**:

```bat
schtasks /Create /TN "VAG Bandenvoorraad" /TR "C:\VAG\bandenvoorraad\start.bat" /SC ONSTART /DELAY 0001:00 /RU "%USERNAME%" /RP * /RL HIGHEST
```

- `/RP *` vraagt je Windows-wachtwoord. De taak draait dan ook als niemand aangemeld is.
- Meteen starten zonder herstart: `schtasks /Run /TN "VAG Bandenvoorraad"`
- Stoppen: `schtasks /End /TN "VAG Bandenvoorraad"`

Gebruik je account (en niet SYSTEM), zodat de app in je OneDrive-map mag schrijven.

## 3. Back-up

Stel in de app in via **Beheer → Back-up**:
- **Back-upmap**: bv. `C:\Users\nico\OneDrive - VAG\Back-ups\Bandenvoorraad`
- **Tijdstip**: standaard 02:00
- **Bewaar (dagen)**: hoe lang de database-back-ups bewaard blijven (standaard 30)

Elke nacht gebeurt dan het volgende:
- `database\bandenvoorraad_JJJJ-MM-DD_UUMM.db`: een volledige kopie van de database, veilig gemaakt terwijl de app draait.
- `fotos\`: nieuwe en gewijzigde foto's worden bijgekopieerd.

Met de knop **Nu back-up maken** test je of de map werkt. Het resultaat van de laatste back-up staat op hetzelfde scherm.

## 4. Een back-up terugzetten

1. Stop de app: `schtasks /End /TN "VAG Bandenvoorraad"` (of sluit het venster).
2. Ga naar de datamap van de app (standaard `C:\VAG\bandenvoorraad\data`).
3. Hernoem de huidige `bandenvoorraad.db` naar bv. `bandenvoorraad_oud.db`. Verwijder ook de bestanden `bandenvoorraad.db-wal` en `bandenvoorraad.db-shm` als die er staan.
4. Kopieer de gewenste back-up uit `<back-upmap>\database\` naar de datamap en noem ze **`bandenvoorraad.db`**.
5. Kopieer de map `<back-upmap>\fotos\` over `data\fotos\` (bestaande bestanden overschrijven).
6. Start de app opnieuw: `schtasks /Run /TN "VAG Bandenvoorraad"`.

**Naar een nieuwe pc verhuizen**: doe de installatie (stap 1) en zet daarna een back-up terug zoals hierboven.

## 5. Updaten

```bat
cd C:\VAG\bandenvoorraad
schtasks /End /TN "VAG Bandenvoorraad"
git pull
npm install --omit=dev
schtasks /Run /TN "VAG Bandenvoorraad"
```

De database past zich bij het opstarten automatisch aan (migraties). Je gegevens blijven behouden.

## Structuur

```
server.js              Webserver en API
src/db.js              Databaseschema en migraties
src/sets.js            Sets: zoeken, aanmaken, wijzigen, historiek
src/auth.js            Login met naam + pincode
src/backup.js          Nachtelijke back-up
src/modelreeksen.js    Startlijst Mercedes-modelreeksen
src/integraties/       Later: BBT en Wheel-Size (nu nog leeg)
public/                De app zelf (HTML/CSS/JS, PWA)
data/                  Database en foto's (niet in git)
```

## Later voorzien
- **BBT**: `src/integraties/bbt.js`: wagen opzoeken op nummerplaat of chassisnummer, en dan de passende sets tonen.
- **Wheel-Size.com**: `src/integraties/wheelsize.js`: enkel live opvragen, **niets opslaan** (volgens hun voorwaarden).
