# 🎹 Klavir — vežbaonica

Aplikacija za vežbanje klavira na tabletu: sluša Casio CTK-240 (49 dirki) preko mikrofona i prati šta se svira.

## Ekrani
- **🎵 Pesme** — biblioteka, uvoz pesama i sviranje sa notama koje padaju na dirke
  - ruka: desna / leva / obe (jedna klavijatura, boja note = ruka)
  - nota se računa tek kad dodirne dirke; raniji pritisak se ne broji („Rano“)
  - **⏳ Čekaj me**: nota stane na dirkama dok je ne odsvira (učenje)
  - **🎵 U ritmu**: note idu u tempu, ocena savršeno / dobro / promašaj
  - tempo 40–120 %, izbor dela pesme, ponavljanje dela
  - prikazane dirke su fiksne (opseg izabranog dela, najmanje 8 belih), mala mapa pokazuje gde su na Casiju
  - prstored u notama, pogrešna dirka zatreperi crveno, na kraju zvezdice i najteži taktovi
- **🎯 Vežbe** — test slušanja (nota/akord) i izazovi

## Pesme
- Ugrađene su samo pesme koje su javno dobro, u sopstvenom aranžmanu (`songs-builtin.js`).
- Ostale se **uvoze na tabletu** (dugme „Uvezi pesmu“): MIDI (`.mid`) ili pripremljena pesma (`.klavir.json`).
  Čuvaju se u browseru na tom tabletu. Tuđi aranžmani ne idu u ovaj (javni) repozitorijum — folder `pesme/` je u `.gitignore`.
- Ručno prepisivanje iz notnog teksta: tekstualni zapis opisan u `song.js`, pa
  `node -e "..."` → `.klavir.json` (vidi `parseSongText` i `toJSON`).

## Pokretanje
- **Tablet:** https://bogdan-jp.github.io/klavir/ (mikrofon radi samo preko `https://`).
- **Računar:** `node server.js` pa http://localhost:8080
- Casio: zvuk **000 Piano**, ritam isključen, tablet na stalku za note.

## Log i analiza
- **⚠️ Ne valja** — sačuva zvuk poslednjih 6 s kad aplikacija pogreši.
- **📋 Izvezi log** — fajl za analizu; stavi ga u `logs/`.
- `node tools/analyze-log.js logs/<fajl>.json --wav`

## Testovi
- `node test/test-detector.js` — detektor na veštačkim tonovima
- `node test/test-real.js` — detektor na pravim snimcima iz `logs/`
- `node test/test-song.js` — format pesme i MIDI

## Fajlovi
- `detector.js` — prepoznavanje nota (YIN) i akorda (spektar), provera očekivanih nota
- `midi.js` — čitanje MIDI fajlova · `song.js` — format pesme
- `app.js` — mikrofon, analiza, napad (pritisak dirke), ekran Vežbe
- `songview.js` — biblioteka, uvoz, sviranje pesme · `logger.js` — log i snimci
