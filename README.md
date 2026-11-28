# 🎹 Klavir — vežbaonica

Aplikacija za vežbanje klavira na tabletu: sluša Casio CTK-240 preko mikrofona i prati šta se svira.

Trenutno: **test slušanja** (prepoznavanje nota i akorda, izazovi, log za analizu).

## Pokretanje
- **Tablet:** otvori GitHub Pages link (mikrofon radi samo preko `https://`).
- **Računar:** `node server.js` pa http://localhost:8080

## Testiranje i log
1. Casio: zvuk **000 Piano**, ritam isključen, tablet na stalku za note.
2. *Uključi mikrofon*, sačekaj 1,5 s tišine (merenje buke).
3. Igraj *Izazov* (nota/akord). Ako aplikacija pogreši → **⚠️ Ne valja** (čuva zvuk poslednjih 6 s).
   Ako ne prihvata tačno odsvirano → **Preskoči**.
4. **📋 Izvezi log** → pošalji fajl (Gmail/Drive/Viber) i stavi ga u folder `logs/`.
5. Analiza: `node tools/analyze-log.js logs/<fajl>.json --wav`

## Fajlovi
- `detector.js` — prepoznavanje nota (YIN) i akorda (spektar), provera očekivanih nota
- `logger.js` — dnevnik događaja i audio snimci
- `app.js`, `index.html`, `style.css` — ekran
- `test/test-detector.js` — testovi detektora (`node test/test-detector.js`)
