/*
 * detector.js — prepoznavanje nota i akorda iz zvuka (radi i u browseru i u Node-u).
 *
 *  - yin(buf, sr)            : jedna nota (najprecizniji ton, sa odstupanjem u centima)
 *  - analyze(buf, sr)        : spektar -> više nota odjednom (akordi) + hroma (12 tonova)
 *  - verify(analysis, midis) : "da li čujem baš ove note?" — za vežbe, gde znamo šta očekujemo
 */
(function (root) {
  'use strict';

  const midiToFreq = (m) => 440 * Math.pow(2, (m - 69) / 12);
  const freqToMidi = (f) => 69 + 12 * Math.log2(f / 440);

  // ---------- Imena nota (srpska muzička škola: nemački sistem + solmizacija) ----------
  const NAMES_ABC = ['C', 'Cis', 'D', 'Es', 'E', 'F', 'Fis', 'G', 'Gis', 'A', 'B', 'H'];
  const NAMES_SOL = ['Do', 'Do♯', 'Re', 'Mi♭', 'Mi', 'Fa', 'Fa♯', 'Sol', 'Sol♯', 'La', 'Si♭', 'Si'];
  const DUR_ROOT = ['C', 'Des', 'D', 'Es', 'E', 'F', 'Fis', 'G', 'As', 'A', 'B', 'H'];
  const MOL_ROOT = ['c', 'cis', 'd', 'es', 'e', 'f', 'fis', 'g', 'gis', 'a', 'b', 'h'];
  const OCTAVE_NAMES = { 1: 'kontra', 2: 'velika', 3: 'mala', 4: 'prva', 5: 'druga', 6: 'treća', 7: 'četvrta' };

  function noteName(midi, system) {
    const pc = ((midi % 12) + 12) % 12;
    if (system === 'sol') return NAMES_SOL[pc];
    if (system === 'abc') return NAMES_ABC[pc];
    return NAMES_ABC[pc] + ' · ' + NAMES_SOL[pc];
  }
  function octaveName(midi) {
    return (OCTAVE_NAMES[Math.floor(midi / 12) - 1] || '') + ' oktava';
  }

  // ---------- Prepoznavanje akorda iz skupa nota ----------
  const CHORDS = [
    { iv: [0, 4, 7], kind: 'dur' },
    { iv: [0, 3, 7], kind: 'mol' },
    { iv: [0, 3, 6], kind: 'smanjeni' },
    { iv: [0, 4, 8], kind: 'prekomerni' },
    { iv: [0, 4, 7, 10], kind: 'D7' },
    { iv: [0, 4, 7, 11], kind: 'veliki sept' },
    { iv: [0, 3, 7, 10], kind: 'mol sept' },
    { iv: [0, 3, 6, 9], kind: 'smanjeni sept' },
    { iv: [0, 3, 6, 10], kind: 'polusmanjeni sept' },
    { iv: [0, 2, 7], kind: 'sus2' },
    { iv: [0, 5, 7], kind: 'sus4' },
  ];

  function chordName(midis) {
    if (!midis || midis.length < 3) return null;
    const sorted = [...midis].sort((a, b) => a - b);
    const pcs = [...new Set(sorted.map((m) => m % 12))].sort((a, b) => a - b);
    if (pcs.length < 3) return null;
    const bass = sorted[0] % 12;
    for (const root of pcs) {
      const rel = pcs.map((p) => (p - root + 12) % 12).sort((a, b) => a - b);
      for (const c of CHORDS) {
        if (c.iv.length !== rel.length || !c.iv.every((v, i) => v === rel[i])) continue;
        let name;
        if (c.kind === 'dur') name = DUR_ROOT[root] + '-dur';
        else if (c.kind === 'mol') name = MOL_ROOT[root] + '-mol';
        else if (c.kind === 'D7') name = 'D7 (' + DUR_ROOT[root] + ')';
        else name = NAMES_ABC[root] + ' ' + c.kind;
        let inversion = 'osnovni položaj';
        if (bass !== root && c.iv.length === 3) {
          const bi = (bass - root + 12) % 12;
          inversion = bi === c.iv[1] ? 'sekstakord' : 'kvartsekstakord';
        } else if (bass !== root) inversion = 'obrtaj';
        return { name, root, kind: c.kind, inversion };
      }
    }
    return null;
  }

  // ---------- YIN: jedna nota ----------
  function yin(buf, sr, opts = {}) {
    const minF = opts.minFreq || 60;
    const maxF = opts.maxFreq || 2200;
    const thr = opts.threshold || 0.12;
    const maxTau = Math.min(Math.floor(sr / minF), Math.floor(buf.length / 2));
    const minTau = Math.max(2, Math.floor(sr / maxF));
    const W = buf.length - maxTau;
    const d = new Float32Array(maxTau + 2);
    for (let tau = 1; tau <= maxTau + 1; tau++) {
      let s = 0;
      for (let i = 0; i < W; i++) {
        const x = buf[i] - buf[i + tau];
        s += x * x;
      }
      d[tau] = s;
    }
    // kumulativna normalizovana razlika
    d[0] = 1;
    let run = 0;
    for (let tau = 1; tau <= maxTau + 1; tau++) {
      run += d[tau];
      d[tau] = run > 0 ? (d[tau] * tau) / run : 1;
    }
    let best = -1;
    for (let tau = minTau; tau <= maxTau; tau++) {
      if (d[tau] < thr) {
        while (tau + 1 <= maxTau && d[tau + 1] < d[tau]) tau++;
        best = tau;
        break;
      }
    }
    if (best < 0) {
      let mv = 1;
      for (let tau = minTau; tau <= maxTau; tau++) if (d[tau] < mv) { mv = d[tau]; best = tau; }
      if (mv > 0.3) return null;
    }
    const a = d[best - 1], b = d[best], c = d[best + 1];
    const den = a + c - 2 * b;
    const shift = den !== 0 ? (0.5 * (a - c)) / den : 0;
    const freq = sr / (best + shift);
    const m = freqToMidi(freq);
    const midi = Math.round(m);
    return { freq, midi, cents: Math.round((m - midi) * 100), clarity: 1 - b };
  }

  // ---------- FFT (radix-2) ----------
  const fftCache = {};
  function fftSetup(n) {
    if (fftCache[n]) return fftCache[n];
    const rev = new Uint32Array(n);
    const bits = Math.log2(n);
    for (let i = 0; i < n; i++) {
      let r = 0;
      for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
      rev[i] = r;
    }
    const cos = new Float64Array(n / 2), sin = new Float64Array(n / 2);
    for (let i = 0; i < n / 2; i++) { cos[i] = Math.cos((2 * Math.PI * i) / n); sin[i] = -Math.sin((2 * Math.PI * i) / n); }
    const win = new Float64Array(n);
    for (let i = 0; i < n; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1));
    return (fftCache[n] = { rev, cos, sin, win, re: new Float64Array(n), im: new Float64Array(n) });
  }
  function magnitudeSpectrum(buf) {
    const n = buf.length;
    const s = fftSetup(n);
    const { re, im, rev, cos, sin, win } = s;
    for (let i = 0; i < n; i++) { re[rev[i]] = buf[i] * win[i]; im[rev[i]] = 0; }
    for (let size = 2; size <= n; size <<= 1) {
      const half = size >> 1, step = n / size;
      for (let i = 0; i < n; i += size) {
        for (let j = 0, k = 0; j < half; j++, k += step) {
          const a = i + j, b = a + half;
          const tr = re[b] * cos[k] - im[b] * sin[k];
          const ti = re[b] * sin[k] + im[b] * cos[k];
          re[b] = re[a] - tr; im[b] = im[a] - ti;
          re[a] += tr; im[a] += ti;
        }
      }
    }
    const mag = new Float64Array(n / 2);
    for (let i = 0; i < n / 2; i++) mag[i] = Math.hypot(re[i], im[i]);
    return mag;
  }

  // ---------- Analiza spektra: više nota odjednom ----------
  const DEFAULTS = {
    lowMidi: 36,          // C2 — najniža dirka na CTK-240
    highMidi: 84,         // C6 — najviša (CTK-240 ima 49 dirki: C2–C6)
    peakFloor: 0.015,     // vrh mora biti bar 1.5% najjačeg vrha
    fundMin: 0.06,        // osnovni ton note mora biti bar 6% najjačeg vrha
    relSalience: 0.18,    // nota mora imati bar 18% "jačine" najjače note
    maxNotes: 6,
    harmonics: 8,
    minProminence: 0,     // (isključeno) uzak vrh vs okolina — na pravim snimcima guši i akorde
    promBins: 24,
    lowHarmMidi: 55,      // ispod G3: prava nota mora imati i 2. i 3. harmonik (udarac dirke nema)
    lowHarmMin: 0.03,
    fundTol: 35,          // Casio je digitalno naštimovan (±5 centi); šire od toga su "senke" treperenja
    neighborRatio: 0.5,   // nota polustepen do već prihvaćene mora biti bar upola tako jaka (inače je senka)
    subRatio: 0.7,        // ako nota oktavu/duodecimu niže "objašnjava" bar 70% -> to je prava nota
    weakFundRatio: 2,     // 2. harmonik > 2x osnovni => slab osnovni (mali zvučnik), harmonike trošimo potpuno
  };

  function analyze(buf, sr, opts = {}) {
    const o = Object.assign({}, DEFAULTS, opts);
    let rms = 0;
    for (let i = 0; i < buf.length; i++) rms += buf[i] * buf[i];
    rms = Math.sqrt(rms / buf.length);

    const n = buf.length;
    const mag = magnitudeSpectrum(buf);
    const binHz = sr / n;
    const kLo = Math.max(2, Math.floor(midiToFreq(o.lowMidi - 1) / binHz));
    const kHi = Math.min(mag.length - 2, Math.ceil(5000 / binHz));

    let maxMag = 0;
    for (let k = kLo; k <= kHi; k++) if (mag[k] > maxMag) maxMag = mag[k];
    const chroma = new Float64Array(12);
    if (maxMag <= 0) return { rms, notes: [], chroma, peaks: [], maxMag: 0 };

    // vrhovi spektra sa paraboličnom interpolacijom (log)
    const peaks = [];
    const neigh = new Float64Array(2 * o.promBins + 1);
    for (let k = kLo; k <= kHi; k++) {
      const v = mag[k];
      if (v < maxMag * o.peakFloor || v < mag[k - 1] || v <= mag[k + 1]) continue;
      if (o.minProminence > 0) {
        // medijana okoline: šum/udarac podiže celu okolinu, ton je uzak vrh
        let cnt = 0;
        for (let j = Math.max(1, k - o.promBins); j <= Math.min(mag.length - 1, k + o.promBins); j++) neigh[cnt++] = mag[j];
        const arr = neigh.subarray(0, cnt).sort();
        if (v < o.minProminence * arr[cnt >> 1]) continue;
      }
      const a = Math.log(mag[k - 1] + 1e-12), b = Math.log(v + 1e-12), c = Math.log(mag[k + 1] + 1e-12);
      const den = a - 2 * b + c;
      const p = den !== 0 ? (0.5 * (a - c)) / den : 0;
      const f = (k + p) * binHz;
      peaks.push({ f, m: freqToMidi(f), mag: v / maxMag });
    }
    for (const p of peaks) {
      const pc = ((Math.round(p.m) % 12) + 12) % 12;
      chroma[pc] += Math.sqrt(p.mag);
    }
    const cmax = Math.max(...chroma);
    if (cmax > 0) for (let i = 0; i < 12; i++) chroma[i] /= cmax;

    const remaining = peaks.map((p) => p.mag);
    // najbliži vrh oko date frekvencije (tolerancija u centima)
    const findPeak = (f, tolCents) => {
      const target = freqToMidi(f);
      let bi = -1, bv = 0;
      for (let i = 0; i < peaks.length; i++) {
        if (Math.abs(peaks[i].m - target) * 100 <= tolCents && remaining[i] > bv) { bv = remaining[i]; bi = i; }
      }
      return bi;
    };
    const salienceOf = (midi) => {
      const f0 = midiToFreq(midi);
      const fi = findPeak(f0, o.fundTol);
      if (fi < 0 || remaining[fi] < o.fundMin) return { s: 0, idx: [] };
      for (const nt of notes) {
        if (Math.abs(nt.midi - midi) === 1 && peaks[fi].mag < o.neighborRatio * nt.fund) return { s: 0, idx: [] };
      }
      if (midi < o.lowHarmMidi) {
        // duboka nota: mora imati harmonike (gleda se izvorni spektar, ne "potrošeni")
        const h2 = findPeak(2 * f0, 45), h3 = findPeak(3 * f0, 45);
        const a2 = h2 >= 0 ? peaks[h2].mag : 0, a3 = h3 >= 0 ? peaks[h3].mag : 0;
        if (a2 < Math.max(o.lowHarmMin, 0.5 * peaks[fi].mag) || a3 < o.lowHarmMin) return { s: 0, idx: [] };
      }
      let s = 0;
      const idx = [];
      for (let h = 1; h <= o.harmonics; h++) {
        const fh = f0 * h;
        if (fh > 5000) break;
        const i = findPeak(fh, 45);
        if (i >= 0) { s += remaining[i] / Math.sqrt(h); idx.push([i, h]); }
      }
      return { s, idx };
    };

    const notes = [];
    let first = 0;
    for (let it = 0; it < o.maxNotes; it++) {
      let best = null;
      for (let m = o.lowMidi; m <= o.highMidi; m++) {
        if (notes.some((x) => x.midi === m)) continue;
        const r = salienceOf(m);
        if (r.s > 0 && (!best || r.s > best.s)) best = { midi: m, s: r.s, idx: r.idx };
      }
      if (!best) break;
      // prava nota je možda oktavu ili duodecimu niže (slab osnovni ton dubokih nota)
      for (let moved = true; moved;) {
        moved = false;
        for (const d of [12, 19, 24]) {
          const sub = best.midi - d;
          if (sub < o.lowMidi || notes.some((x) => x.midi === sub)) continue;
          // osnovni ton niže note ne sme već biti "potrošen" kao harmonik neke prihvaćene note
          const sf = findPeak(midiToFreq(sub), o.fundTol);
          if (sf < 0 || remaining[sf] < 0.5 * peaks[sf].mag) continue;
          const r = salienceOf(sub);
          if (r.s >= o.subRatio * best.s) { best = { midi: sub, s: Math.max(r.s, best.s), idx: r.idx }; moved = true; break; }
        }
      }
      if (it === 0) first = best.s;
      else if (best.s < first * o.relSalience) break;
      const fIdx = best.idx.find((x) => x[1] === 1);
      notes.push({ midi: best.midi, salience: best.s / first, fund: fIdx ? peaks[fIdx[0]].mag : 0 });
      // "objasnili" smo ove vrhove: osnovni ton potrošen, harmonici delimično —
      // a potpuno ako je osnovni ton slab (tada su jaki harmonici sigurno od ove note)
      const amp = (h) => { const e = best.idx.find((x) => x[1] === h); return e ? remaining[e[0]] : 0; };
      const weak = amp(2) > o.weakFundRatio * amp(1);
      for (const [i, h] of best.idx) remaining[i] *= h === 1 ? 0 : weak ? 0 : 0.25;
    }
    notes.sort((a, b) => a.midi - b.midi);
    return { rms, notes, chroma, peaks, maxMag };
  }

  // ---------- Provera očekivanih nota (za vežbe) ----------
  // Blaže od slobodnog prepoznavanja: tražimo baš ove note u spektru.
  function verify(analysis, midis, opts = {}) {
    const minMag = opts.minMag || 0.04;
    const tol = opts.tolCents || 50;
    const has = (f) => analysis.peaks.some((p) => Math.abs(p.m - freqToMidi(f)) * 100 <= tol && p.mag >= minMag);
    const result = midis.map((m) => {
      const f0 = midiToFreq(m);
      // osnovni ton, ili (za duboke note na malom zvučniku) 2. i 3. harmonik
      const ok = has(f0) || (m < 55 && has(2 * f0) && has(3 * f0));
      return { midi: m, ok };
    });
    return { all: result.every((r) => r.ok), notes: result };
  }

  // Apsolutna jačina note u spektru; za duboke note i 2. harmonik (slab osnovni ton na malom zvučniku).
  function noteMag(analysis, m) {
    if (!analysis) return 0;
    const at = (f) => {
      const t = freqToMidi(f);
      let best = 0;
      for (const p of analysis.peaks) if (Math.abs(p.m - t) <= 0.5 && p.mag > best) best = p.mag;
      return best;
    };
    const f0 = midiToFreq(m);
    return (m < 55 ? Math.max(at(f0), at(2 * f0)) : at(f0)) * analysis.maxMag;
  }

  const api = { yin, analyze, verify, noteMag, chordName, noteName, octaveName, midiToFreq, freqToMidi, NAMES_ABC, NAMES_SOL };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Detector = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
