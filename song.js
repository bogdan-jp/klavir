/*
 * song.js — zajednički format pesme za aplikaciju (radi u browseru i Node-u).
 *
 * Pesma:
 *   { format:'klavir-song-1', title, version, arranger, key, time:[4,4], bpm,
 *     sections:[{name, from, to}],          // taktovi (od 1)
 *     notes:[{t, d, m, h, f}] }             // t,d u četvrtinama; m=MIDI; h='R'|'L'; f=prst (1-5, opciono)
 *
 * Izvori:
 *   parseSongText(text)   — ručno prepisane note (tekstualni zapis, vidi dole)
 *   fromMidi(midi, opts)  — iz midi.js parseMidi(); ruke po trakama ili po visini
 *
 * Tekstualni zapis (jedan takt po redu, posebno za svaku ruku):
 *   title: Jingle Bells
 *   time: 4/4
 *   bpm: 100
 *   # Strofa 1-16                       <- deo pesme (ime + taktovi)
 *   1 R: D4.1:q H4.4:q A4.3:q G4.2:q    <- nota.prst:trajanje
 *   1 L: r:w                            <- pauza
 *   17 L: G3.5+H3.3+D4.1:h =:h          <- akord; "=" ponavlja prethodni
 *   18 L: =17                           <- isti kao takt 17
 *   Trajanja: w=4 h.=3 h=2 q.=1.5 q=1 e.=0.75 e=0.5 s=0.25
 *   Note: nemački nazivi + oktava: C4 Cis4 Des4 D4 Dis4 Es4 E4 F4 Fis4 Ges4 G4 Gis4 As4 A4 Ais4 B4 H4
 */
(function (root) {
  'use strict';

  const PC = { C: 0, Cis: 1, Des: 1, D: 2, Dis: 3, Es: 3, E: 4, F: 5, Fis: 6, Ges: 6, G: 7, Gis: 8, As: 8, A: 9, Ais: 10, B: 10, H: 11 };
  const DUR = { w: 4, 'h.': 3, h: 2, 'q.': 1.5, q: 1, 'e.': 0.75, e: 0.5, s: 0.25 };

  function noteToMidi(name) {
    const m = /^([A-H][a-z]*)(-?\d)$/.exec(name);
    if (!m || PC[m[1]] === undefined) throw new Error('Nepoznata nota: ' + name);
    return (parseInt(m[2], 10) + 1) * 12 + PC[m[1]];
  }

  function parseSongText(text) {
    const song = { format: 'klavir-song-1', title: '', version: '', arranger: '', key: '', time: [4, 4], bpm: 100, sections: [], notes: [] };
    const bars = { R: {}, L: {} };
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.replace(/\/\/.*$/, '').trim();
      if (!line) continue;
      let m;
      if ((m = /^#\s*(.+?)\s+(\d+)-(\d+)$/.exec(line))) { song.sections.push({ name: m[1], from: +m[2], to: +m[3] }); continue; }
      if ((m = /^(title|version|arranger|key|source):\s*(.*)$/.exec(line))) { song[m[1]] = m[2]; continue; }
      if ((m = /^time:\s*(\d+)\/(\d+)$/.exec(line))) { song.time = [+m[1], +m[2]]; continue; }
      if ((m = /^bpm:\s*(\d+)$/.exec(line))) { song.bpm = +m[1]; continue; }
      if ((m = /^(\d+)\s+([RL]):\s*(.*)$/.exec(line))) {
        const bar = +m[1], hand = m[2], body = m[3].trim();
        const ref = /^=(\d+)$/.exec(body);
        if (ref) {
          if (!bars[hand][+ref[1]]) throw new Error(`Takt ${bar} ${hand}: nema takta ${ref[1]}`);
          bars[hand][bar] = bars[hand][+ref[1]];
          continue;
        }
        const events = [];
        let prev = null;
        for (const tok of body.split(/\s+/)) {
          const k = tok.lastIndexOf(':');
          if (k < 0) throw new Error(`Takt ${bar} ${hand}: nedostaje trajanje u "${tok}"`);
          const what = tok.slice(0, k), d = DUR[tok.slice(k + 1)];
          if (d === undefined) throw new Error(`Takt ${bar} ${hand}: nepoznato trajanje u "${tok}"`);
          let notes;
          if (what === 'r') notes = [];
          else if (what === '=') { if (!prev) throw new Error(`Takt ${bar}: "=" bez prethodnog`); notes = prev; }
          else notes = what.split('+').map((s) => { const [n, f] = s.split('.'); return { m: noteToMidi(n), f: f ? +f : undefined }; });
          if (notes.length) prev = notes;
          events.push({ notes, d });
        }
        bars[hand][bar] = events;
        continue;
      }
      throw new Error('Ne razumem red: ' + line);
    }
    const beatsPerBar = song.time[0] * (4 / song.time[1]);
    for (const hand of ['R', 'L']) {
      for (const [b, events] of Object.entries(bars[hand])) {
        let t = (+b - 1) * beatsPerBar;
        for (const ev of events) {
          for (const n of ev.notes) song.notes.push({ t, d: ev.d, m: n.m, h: hand, f: n.f });
          t += ev.d;
        }
      }
    }
    song.notes.sort((a, b) => a.t - b.t || a.m - b.m);
    song._bars = bars; // za proveru
    return song;
  }

  // MIDI -> pesma. Ruke: ako postoje 2+ trake sa notama, gornja traka = desna;
  // inače podela po visini (split: najniža nota desne ruke, podrazumevano H3=59).
  function fromMidi(midi, opts = {}) {
    const split = opts.split || 59;
    const tracks = midi.tracks.filter((t) => t.notes.length && !(t.channels.length === 1 && t.channels[0] === 9)); // bez bubnjeva
    const notes = [];
    const q = (x) => Math.round(x * 4) / 4; // na šesnaestine
    if (tracks.length >= 2 && !opts.forceSplit) {
      const avg = tracks.map((t) => t.notes.reduce((s, n) => s + n.midi, 0) / t.notes.length);
      const rIdx = avg.indexOf(Math.max(...avg));
      tracks.forEach((t, i) => t.notes.forEach((n) => notes.push({ t: q(n.tick / midi.ppq), d: Math.max(0.25, q(n.durTicks / midi.ppq)), m: n.midi, h: i === rIdx ? 'R' : 'L' })));
    } else {
      for (const t of tracks) for (const n of t.notes) {
        notes.push({ t: q(n.tick / midi.ppq), d: Math.max(0.25, q(n.durTicks / midi.ppq)), m: n.midi, h: n.midi >= split ? 'R' : 'L' });
      }
    }
    notes.sort((a, b) => a.t - b.t || a.m - b.m);
    const ts = midi.timeSigs[0] || { num: 4, den: 4 };
    return {
      format: 'klavir-song-1', title: opts.title || '', version: opts.version || '', arranger: opts.arranger || '', key: opts.key || '',
      time: [ts.num, ts.den], bpm: Math.round(6e7 / midi.tempos[0].usPerBeat), sections: opts.sections || [], notes,
    };
  }

  // Provera: opseg klavijature, popunjenost taktova (samo za tekstualni zapis)
  function validate(song, low = 36, high = 84) {
    const problems = [];
    for (const n of song.notes) if (n.m < low || n.m > high) problems.push(`nota ${n.m} van opsega (t=${n.t}, ${n.h})`);
    if (song._bars) {
      const beatsPerBar = song.time[0] * (4 / song.time[1]);
      for (const hand of ['R', 'L']) for (const [b, evs] of Object.entries(song._bars[hand])) {
        const sum = evs.reduce((s, e) => s + e.d, 0);
        if (Math.abs(sum - beatsPerBar) > 1e-6) problems.push(`takt ${b} ${hand}: ${sum} umesto ${beatsPerBar} četvrtina`);
      }
      const nb = Math.max(...Object.keys(song._bars.R).map(Number), ...Object.keys(song._bars.L).map(Number));
      for (let b = 1; b <= nb; b++) for (const hand of ['R', 'L']) if (!song._bars[hand][b]) problems.push(`takt ${b} ${hand}: nedostaje`);
    }
    return problems;
  }

  function toJSON(song) {
    const { _bars, ...rest } = song;
    return JSON.stringify(rest);
  }

  const api = { parseSongText, fromMidi, validate, toJSON, noteToMidi };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.KlavirSong = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
