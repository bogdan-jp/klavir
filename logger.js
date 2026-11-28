/*
 * logger.js — dnevnik testiranja.
 *  - događaji (šta je čuto, izazovi, greške) -> JSON
 *  - kratki audio snimci (poslednjih par sekundi) -> da se detektor posle podesi na pravom zvuku
 *  - izvoz u jedan .json fajl koji se pošalje na analizu
 */
(function (root) {
  'use strict';

  const MAX_CLIPS = 40;       // ograničenje memorije (~300 KB po snimku)
  const RING_SECONDS = 8;     // koliko zvuka unazad čuvamo

  const Log = {
    startedAt: new Date().toISOString(),
    t0: performance.now(),
    events: [],
    clips: [],
    info: {},
    ring: null,
    onChange: null,

    now() { return Math.round(performance.now() - this.t0); },

    add(type, data) {
      this.events.push(Object.assign({ t: this.now(), type }, data));
      if (this.onChange) this.onChange();
    },

    // ---- kružni bafer zvuka ----
    attachAudio(ctx, source) {
      const sr = ctx.sampleRate;
      const size = Math.ceil(sr * RING_SECONDS);
      this.ring = { buf: new Float32Array(size), pos: 0, filled: 0, sr };
      const proc = ctx.createScriptProcessor(4096, 1, 1);
      const silent = ctx.createGain();
      silent.gain.value = 0;
      proc.onaudioprocess = (e) => {
        const x = e.inputBuffer.getChannelData(0);
        const r = this.ring;
        for (let i = 0; i < x.length; i++) {
          r.buf[r.pos] = x[i];
          r.pos = (r.pos + 1) % size;
        }
        r.filled = Math.min(size, r.filled + x.length);
      };
      source.connect(proc);
      proc.connect(silent);
      silent.connect(ctx.destination);
      this._proc = proc; // da ga GC ne pokupi
    },

    // poslednjih `seconds` sekundi zvuka kao Int16
    lastAudio(seconds) {
      const r = this.ring;
      if (!r || !r.filled) return null;
      const n = Math.min(r.filled, Math.floor(seconds * r.sr));
      const out = new Int16Array(n);
      let p = (r.pos - n + r.buf.length) % r.buf.length;
      for (let i = 0; i < n; i++) {
        const v = Math.max(-1, Math.min(1, r.buf[p]));
        out[i] = v < 0 ? v * 32768 : v * 32767;
        p = (p + 1) % r.buf.length;
      }
      return out;
    },

    saveClip(kind, seconds, meta) {
      let pcm = this.lastAudio(seconds);
      if (!pcm) return null;
      let rate = this.ring.sr;
      // 48/44.1 kHz -> pola (24/22 kHz): dovoljno za detektor (do 5 kHz), a fajl je duplo manji
      if (rate >= 44100) {
        const half = new Int16Array(pcm.length >> 1);
        for (let i = 0; i < half.length; i++) half[i] = (pcm[2 * i] + pcm[2 * i + 1]) >> 1;
        pcm = half; rate = rate / 2;
      }
      if (this.clips.length >= MAX_CLIPS) this.clips.shift();
      const id = 'clip' + (this.clips.length ? this.clips[this.clips.length - 1].n + 1 : 1);
      const clip = Object.assign({ id, n: +id.slice(4), kind, t: this.now(), sampleRate: rate, samples: pcm.length, pcm16: toBase64(pcm) }, meta);
      this.clips.push(clip);
      this.add('clip', { id, kind });
      return id;
    },

    summary() {
      const ch = this.events.filter((e) => e.type === 'challenge_end');
      const ok = ch.filter((e) => e.result === 'solved').length;
      return { events: this.events.length, clips: this.clips.length, challenges: ch.length, solved: ok };
    },

    exportFile() {
      const data = {
        format: 'klavir-log-1',
        startedAt: this.startedAt,
        exportedAt: new Date().toISOString(),
        info: this.info,
        summary: this.summary(),
        events: this.events,
        clips: this.clips,
      };
      const json = JSON.stringify(data);
      const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
      const name = 'klavir-log-' + stamp + '.json';
      const blob = new Blob([json], { type: 'application/json' });
      const file = typeof File !== 'undefined' ? new File([blob], name, { type: 'application/json' }) : null;
      // na tabletu: "Podeli" (Gmail, Drive, Viber...), inače običan download
      if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
        return navigator.share({ files: [file], title: name }).catch(() => download(blob, name));
      }
      download(blob, name);
      return Promise.resolve();
    },
  };

  function download(blob, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
  }

  function toBase64(int16) {
    const bytes = new Uint8Array(int16.buffer, int16.byteOffset, int16.byteLength);
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
  }

  root.KlavirLog = Log;
})(window);
