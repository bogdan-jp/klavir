// node test/test-song.js — format pesme i čitanje MIDI fajla
const S = require('../song.js');
const { parseMidi } = require('../midi.js');
let pass = 0, fail = 0;
const ok = (c, msg) => { c ? pass++ : fail++; console.log((c ? 'OK   ' : 'FAIL ') + msg); };

// tekstualni zapis
const s = S.parseSongText(`
title: Test
time: 4/4
# Deo 1-2
1 R: D4.1:q H4.4:q A4.3:q G4.2:q
1 L: G3.5+H3.3+D4.1:h =:h
2 R: Fis4.1:h. r:q
2 L: =1
`);
ok(s.notes.length === 4 + 6 + 1 + 6, 'broj nota (akordi, "=", ponovljen takt)');
ok(s.notes.find((n) => n.t === 4 && n.h === 'R').m === 66, 'Fis4 = 66, takt 2 počinje na 4. četvrtini');
ok(S.validate(s).length === 0, 'validacija bez problema');
ok(S.validate(S.parseSongText('1 R: C4:q\n1 L: r:w')).some((p) => p.includes('1 umesto 4')), 'validacija hvata nepotpun takt');
ok(S.validate(S.parseSongText('1 R: E6:w\n1 L: r:w')).some((p) => p.includes('van opsega')), 'validacija hvata notu van 49 dirki');
let threw = false; try { S.parseSongText('1 R: X4:q'); } catch (e) { threw = true; }
ok(threw, 'nepoznata nota prijavljuje grešku');

// MIDI: ručno sastavljen fajl (1 traka, tempo 120, C4 četvrtina pa E4+G4 polovina)
const trk = [0x00, 0xff, 0x51, 0x03, 0x07, 0xa1, 0x20, 0x00, 0x90, 60, 80, 0x60, 0x80, 60, 0, 0x00, 0x90, 64, 80, 0x00, 67, 80, 0x81, 0x40, 0x80, 64, 0, 0x00, 67, 0, 0x00, 0xff, 0x2f, 0x00];
const bytes = new Uint8Array([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 0, 96, 0x4d, 0x54, 0x72, 0x6b, 0, 0, 0, trk.length, ...trk]);
const m = parseMidi(bytes);
const ns = m.tracks[0].notes;
ok(ns.length === 3 && ns[0].midi === 60 && ns[1].tick === 96, 'MIDI: note i vreme (running status, note-on vel 0)');
ok(Math.abs(m.duration - 1.5) < 1e-9, 'MIDI: trajanje u sekundama po tempu (1.5 s)');
const song = S.fromMidi(m);
ok(song.notes.every((n) => n.h === 'R') && song.notes[1].t === 1 && song.notes[1].d === 2, 'MIDI -> pesma: ruke i četvrtine');

console.log(`\nUkupno: ${pass} OK, ${fail} FAIL`);
process.exit(fail ? 1 : 0);
