// Test na PRAVIM snimcima sa tableta (iz foldera logs/, koji ne ide na GitHub).
//   node test/test-real.js
// Za svaki POGOĐEN izazov: kraj snimka je trenutak kad je aplikacija prihvatila odgovor,
// znači tada je sigurno zvučalo baš traženo. Proveravamo 3 prozora pred kraj:
//  - "tačno"  : slobodno prepoznavanje (ekran "Čujem") vidi tačno tražene note, bez viška
//  - "verify" : provera očekivanih nota (koristi je igra) prolazi
const fs = require('fs');
const path = require('path');
const D = require('../detector.js');

const dir = path.join(__dirname, '..', 'logs');
const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => /^klavir-log-.*\.json$/.test(f) && !f.includes('local')) : [];
if (!files.length) { console.log('Nema logova u logs/ — preskačem.'); process.exit(0); }

const nm = (m) => D.noteName(m, 'abc') + (Math.floor(m / 12) - 1);
const verbose = process.argv.includes('-v');
let exact = 0, ver = 0, total = 0;
const st = { single: 0, singleExact: 0, chord: 0, chordAll: 0, chordExtra: 0, lowJunk: 0 };
const fails = [];
for (const f of files) {
  const log = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
  for (const c of log.clips.filter((x) => x.kind === 'challenge' && x.result === 'solved')) {
    const b = Buffer.from(c.pcm16, 'base64');
    const x = Float32Array.from(new Int16Array(b.buffer, b.byteOffset, b.length / 2), (v) => v / 32768);
    const N = c.sampleRate < 30000 ? 8192 : 16384;
    // samo poslednjih 0.1 s je sigurno "tačan zvuk" (prozor je dug ~0.34 s)
    for (const back of [0, 0.1]) {
      const end = x.length - Math.round(back * c.sampleRate);
      if (end - N < 0) continue;
      const a = D.analyze(x.subarray(end - N, end), c.sampleRate);
      const got = a.notes.map((n) => n.midi);
      const isExact = JSON.stringify(got) === JSON.stringify(c.target);
      const v = D.verify(a, c.target).all;
      total++; if (isExact) exact++; if (v) ver++;
      if (c.target.length === 1) { st.single++; if (isExact) st.singleExact++; }
      else {
        st.chord++;
        if (c.target.every((m) => got.includes(m))) st.chordAll++;
        st.chordExtra += got.filter((m) => !c.target.includes(m)).length;
      }
      // lažne duboke note: ispod najniže tražene note
      st.lowJunk += got.filter((m) => m < Math.min(...c.target)).length;
      if (!isExact || !v) fails.push(`${f.slice(11, 27)} ${c.id.padEnd(6)} -${back}s cilj ${c.target.map(nm).join(' ').padEnd(12)} čuo ${got.map(nm).join(' ').padEnd(22)} verify ${v ? 'da' : 'NE'}`);
    }
  }
}
if (verbose) fails.forEach((l) => console.log('  ' + l));
const pct = (a, b) => Math.round((100 * a) / b) + '%';
console.log(`Pravi snimci (${total} prozora):`);
console.log(`  pojedinačne note tačno, bez viška : ${st.singleExact}/${st.single} (${pct(st.singleExact, st.single)})`);
console.log(`  akordi — sve tražene note čute    : ${st.chordAll}/${st.chord} (${pct(st.chordAll, st.chord)}), višak ukupno ${st.chordExtra} (deo je prethodni akord koji još zvuči)`);
console.log(`  lažne note ispod tražene          : ${st.lowJunk}`);
console.log(`  verify (provera za igru)          : ${ver}/${total} (${pct(ver, total)})`);
