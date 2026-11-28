// Pokretanje: node test/test-detector.js
// Sintetiše tonove nalik klaviru (harmonici, blaga neharmoničnost, šum) i proverava detektor.
const D = require('../detector.js');

const SR = 48000, N = 16384;
let seed = 1;
const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

function synth(midis, { noise = 0.01, weakFund = false } = {}) {
  const buf = new Float32Array(N);
  for (const m of midis) {
    const f0 = D.midiToFreq(m);
    const B = 0.0004; // neharmoničnost žice
    for (let h = 1; h <= 12; h++) {
      const fh = f0 * h * Math.sqrt(1 + B * h * h);
      if (fh > SR / 2.2) break;
      let amp = 1 / Math.pow(h, 1.1);
      if (h === 1 && weakFund) amp *= 0.15; // mali zvučnik: slab osnovni ton
      if (h === 2) amp *= 1.2;
      const ph = rand() * 2 * Math.PI;
      for (let i = 0; i < N; i++) buf[i] += 0.2 * amp * Math.exp(-i / (SR * 1.5)) * Math.sin((2 * Math.PI * fh * i) / SR + ph);
    }
  }
  for (let i = 0; i < N; i++) buf[i] += noise * (rand() * 2 - 1);
  return buf;
}

const name = (ms) => ms.map((m) => D.noteName(m, 'abc') + (Math.floor(m / 12) - 1)).join(' ');
let pass = 0, fail = 0;
function check(label, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  ok ? pass++ : fail++;
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${label.padEnd(34)} čuo: ${name(got).padEnd(22)} očekivano: ${name(want)}`);
}

console.log('--- Jedna nota (YIN) ---');
for (const m of [36, 43, 48, 55, 60, 64, 67, 72, 79, 84]) {
  const r = D.yin(synth([m]).subarray(0, 4096), SR);
  check(`YIN ${m}`, r ? [r.midi] : [], [m]);
}
console.log('YIN, slab osnovni ton:');
for (const m of [36, 41, 48]) {
  const r = D.yin(synth([m], { weakFund: true }).subarray(0, 4096), SR);
  check(`YIN slab osnovni ${m}`, r ? [r.midi] : [], [m]);
}

console.log('--- Više nota (spektar) ---');
const cases = [
  [60], [48], [72],
  [60, 64, 67],          // C-dur
  [57, 60, 64],          // a-mol
  [64, 67, 72],          // C-dur sekstakord
  [55, 60, 64],          // C-dur kvartsekstakord
  [62, 65, 69],          // d-mol
  [67, 71, 74],          // G-dur
  [65, 69, 72],          // F-dur
  [48, 60, 64, 67],      // bas C + akord desnom
  [43, 59, 62, 67],      // G bas + G-dur
  [60, 72],              // oktava (teško!)
  [48, 55],              // kvinta u basu
  [67, 71, 74, 77],      // G7
];
for (const c of cases) {
  const a = D.analyze(synth(c), SR);
  check(`analyze ${c.join(',')}`, a.notes.map((x) => x.midi), c);
}

console.log('--- Provera očekivanih (verify) ---');
for (const c of cases) {
  const a = D.analyze(synth(c), SR);
  const v = D.verify(a, c);
  v.all ? pass++ : fail++;
  console.log(`${v.all ? 'OK  ' : 'FAIL'} verify ${c.join(',')}`);
}
// lažno pozitivni: svira C-dur, a traži se d-mol -> ne sme da prođe
{
  const a = D.analyze(synth([60, 64, 67]), SR);
  const v = D.verify(a, [62, 65, 69]);
  !v.all ? pass++ : fail++;
  console.log(`${!v.all ? 'OK  ' : 'FAIL'} verify odbija pogrešan akord`);
}

console.log('--- Imena akorda ---');
for (const [ms, want] of [[[60, 64, 67], 'C-dur'], [[57, 60, 64], 'a-mol'], [[64, 67, 72], 'C-dur'], [[67, 71, 74, 77], 'D7 (G)'], [[59, 62, 65], 'H smanjeni']]) {
  const c = D.chordName(ms);
  const ok = c && c.name === want;
  ok ? pass++ : fail++;
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${name(ms).padEnd(16)} -> ${c ? c.name + ' (' + c.inversion + ')' : '—'}`);
}

const t0 = Date.now();
for (let i = 0; i < 20; i++) { D.analyze(synth([60, 64, 67]), SR); }
console.log(`\nBrzina analyze: ~${((Date.now() - t0) / 20).toFixed(1)} ms po okviru (uključuje sintezu)`);
console.log(`\nUkupno: ${pass} OK, ${fail} FAIL`);
process.exit(fail ? 1 : 0);
