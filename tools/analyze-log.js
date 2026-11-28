// Analiza izvezenog loga sa tableta.
//   node tools/analyze-log.js logs/klavir-log-XXXX.json [--wav]
// --wav : snimke sačuva i kao .wav fajlove (pored loga) da mogu da se preslušaju.
const fs = require('fs');
const path = require('path');
const D = require('../detector.js');

const file = process.argv[2];
if (!file) { console.log('Upotreba: node tools/analyze-log.js <log.json> [--wav]'); process.exit(1); }
const log = JSON.parse(fs.readFileSync(file, 'utf8'));
const nm = (m) => D.noteName(m, 'abc') + (Math.floor(m / 12) - 1);
const nms = (a) => (a && a.length ? a.map(nm).join(' ') : '—');

console.log('=== Uređaj ===');
console.log('Browser :', log.info.userAgent);
console.log('Ekran   :', log.info.screen, '| sampleRate:', log.info.sampleRate);
console.log('Mikrofon:', JSON.stringify(log.info.mic));
const cal = log.events.find((e) => e.type === 'calibrated');
if (cal) console.log('Buka u sobi:', cal.noiseFloor, '| prag:', cal.gate);
const errs = log.events.filter((e) => e.type === 'error');
if (errs.length) console.log('GREŠKE:', errs);

console.log('\n=== Izazovi ===');
const ends = log.events.filter((e) => e.type === 'challenge_end');
const by = {};
for (const e of ends) by[e.result] = (by[e.result] || 0) + 1;
console.log('Ukupno:', ends.length, by);
const solved = ends.filter((e) => e.result === 'solved');
if (solved.length) {
  const ms = solved.map((e) => e.ms).sort((a, b) => a - b);
  console.log(`Vreme do pogotka: medijana ${ms[Math.floor(ms.length / 2)]} ms, najduže ${ms[ms.length - 1]} ms`);
}
for (const e of ends.filter((x) => x.result !== 'solved')) {
  // šta je aplikacija najčešće čula dok je čekala?
  const frames = log.events.filter((f) => f.type === 'frame' && f.id === e.id);
  const cnt = {};
  for (const f of frames) { const k = nms(f.heard); cnt[k] = (cnt[k] || 0) + 1; }
  const top = Object.entries(cnt).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, v]) => `${k} (${v}x)`).join(', ');
  const miss = frames.length ? e.notes.map((m, i) => `${nm(m)}:${Math.round(100 * frames.filter((f) => f.verify[i]).length / frames.length)}%`).join(' ') : '';
  console.log(`  #${e.id} ${e.result.padEnd(9)} traženo ${nms(e.notes).padEnd(14)} čuto: ${top || 'ništa'} | potvrda po noti: ${miss}`);
}

const flags = log.events.filter((e) => e.type === 'flag');
if (flags.length) {
  console.log('\n=== "Ne valja" prijave ===');
  for (const f of flags) console.log(`  t=${(f.t / 1000).toFixed(1)}s cilj: ${nms(f.target)} | čuto: ${nms(f.heard)} | sirovo: ${JSON.stringify(f.raw)} | ${f.clip || ''}`);
}

console.log('\n=== Snimci: ponovna analiza detektorom ===');
const wantWav = process.argv.includes('--wav');
for (const c of log.clips) {
  const bytes = Buffer.from(c.pcm16, 'base64');
  const pcm = new Int16Array(bytes.buffer, bytes.byteOffset, bytes.length / 2);
  const x = Float32Array.from(pcm, (v) => v / 32768);
  // isti vremenski prozor kao u aplikaciji (~0.34 s)
  const N = c.sampleRate < 30000 ? 8192 : 16384, hop = N / 4;
  const tail = N / 4;
  const seen = {};
  let frames = 0;
  for (let s = 0; s + N <= x.length; s += hop) {
    const w = x.subarray(s, s + N);
    const a = D.analyze(w, c.sampleRate);
    let rms = 0; for (let i = N - tail; i < N; i++) rms += w[i] * w[i];
    if (Math.sqrt(rms / tail) < 0.003) continue;
    frames++;
    const k = nms(a.notes.map((n) => n.midi));
    seen[k] = (seen[k] || 0) + 1;
  }
  const top = Object.entries(seen).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k, v]) => `${k} (${v})`).join(', ');
  console.log(`  ${c.id} [${c.kind}${c.result ? ' ' + c.result : ''}] ${(c.samples / c.sampleRate).toFixed(1)}s cilj: ${nms(c.target)} -> ${top || 'tišina'}`);
  if (wantWav) {
    const out = path.join(path.dirname(file), path.basename(file, '.json') + '-' + c.id + '.wav');
    fs.writeFileSync(out, wav(pcm, c.sampleRate));
  }
}
if (wantWav) console.log('WAV fajlovi sačuvani pored loga.');

function wav(pcm, sr) {
  const b = Buffer.alloc(44 + pcm.length * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + pcm.length * 2, 4); b.write('WAVE', 8);
  b.write('fmt ', 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(sr, 24); b.writeUInt32LE(sr * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(pcm.length * 2, 40);
  Buffer.from(pcm.buffer, pcm.byteOffset, pcm.length * 2).copy(b, 44);
  return b;
}
