/*
 * midi.js — čitanje standardnih MIDI fajlova (.mid) u browseru i Node-u.
 * parseMidi(Uint8Array) -> { format, ppq, tempos:[{tick,usPerBeat}], timeSigs, tracks:[{name, channels, programs, notes:[{midi,tick,durTicks,vel,ch,time,dur}]}], duration }
 * time/dur su u sekundama (uzima u obzir promene tempa).
 */
(function (root) {
  'use strict';

  function parseMidi(bytes) {
    let p = 0;
    const u8 = () => bytes[p++];
    const u16 = () => (bytes[p++] << 8) | bytes[p++];
    const u32 = () => ((bytes[p++] << 24) | (bytes[p++] << 16) | (bytes[p++] << 8) | bytes[p++]) >>> 0;
    const str = (n) => { let s = ''; for (let i = 0; i < n; i++) s += String.fromCharCode(bytes[p++]); return s; };
    const vlq = () => { let v = 0, b; do { b = bytes[p++]; v = (v << 7) | (b & 0x7f); } while (b & 0x80); return v; };

    if (str(4) !== 'MThd') throw new Error('Nije MIDI fajl');
    const hlen = u32();
    const format = u16(), ntracks = u16(), division = u16();
    p += hlen - 6;
    if (division & 0x8000) throw new Error('SMPTE vreme nije podržano');
    const ppq = division;

    const tempos = [], timeSigs = [], tracks = [];
    for (let t = 0; t < ntracks && p < bytes.length; t++) {
      if (str(4) !== 'MTrk') throw new Error('Neispravna MIDI traka');
      const len = u32(), end = p + len;
      const track = { name: '', channels: new Set(), programs: {}, notes: [] };
      const open = {}; // "ch:note" -> [startTick, vel]
      let tick = 0, status = 0;
      while (p < end) {
        tick += vlq();
        let b = bytes[p];
        if (b & 0x80) { status = b; p++; } // inače "running status"
        const type = status & 0xf0, ch = status & 0x0f;
        if (status === 0xff) {
          const mt = u8(), ml = vlq(), start = p;
          if (mt === 0x03) track.name = str(ml);
          else if (mt === 0x51) tempos.push({ tick, usPerBeat: (bytes[p] << 16) | (bytes[p + 1] << 8) | bytes[p + 2] });
          else if (mt === 0x58) timeSigs.push({ tick, num: bytes[p], den: 1 << bytes[p + 1] });
          p = start + ml;
        } else if (status === 0xf0 || status === 0xf7) {
          p += vlq();
        } else if (type === 0x90 || type === 0x80) {
          const note = u8(), vel = u8(), key = ch + ':' + note;
          if (type === 0x90 && vel > 0) {
            if (open[key]) close(key, note, ch); // ponovljen note-on bez note-off
            open[key] = [tick, vel];
          } else if (open[key]) close(key, note, ch);
        } else if (type === 0xc0) { track.programs[ch] = u8(); }
        else if (type === 0xd0) { p += 1; }
        else { p += 2; } // 0xA0, 0xB0, 0xE0
        function close(k, note, c) {
          const [st, v] = open[k];
          track.notes.push({ midi: note, tick: st, durTicks: Math.max(1, tick - st), vel: v, ch: c });
          track.channels.add(c);
          delete open[k];
        }
      }
      p = end;
      track.channels = [...track.channels];
      track.notes.sort((a, b) => a.tick - b.tick || a.midi - b.midi);
      tracks.push(track);
    }

    // ticks -> sekunde
    tempos.sort((a, b) => a.tick - b.tick);
    if (!tempos.length || tempos[0].tick > 0) tempos.unshift({ tick: 0, usPerBeat: 500000 });
    const toSec = (tk) => {
      let s = 0;
      for (let i = 0; i < tempos.length; i++) {
        const t0 = tempos[i].tick, t1 = i + 1 < tempos.length ? Math.min(tempos[i + 1].tick, tk) : tk;
        if (t1 <= t0) break;
        s += ((t1 - t0) * tempos[i].usPerBeat) / 1e6 / ppq;
      }
      return s;
    };
    let duration = 0;
    for (const tr of tracks) for (const n of tr.notes) {
      n.time = toSec(n.tick);
      n.dur = toSec(n.tick + n.durTicks) - n.time;
      duration = Math.max(duration, n.time + n.dur);
    }
    return { format, ppq, tempos, timeSigs, tracks, duration };
  }

  const api = { parseMidi };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.KlavirMidi = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
