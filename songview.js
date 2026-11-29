/*
 * songview.js — biblioteka pesama, uvoz (MIDI / .klavir.json) i sviranje pesme sa notama koje padaju.
 *
 * Načini:
 *   "Čekaj me" — nota stane na liniji dok je ne odsvira (za učenje)
 *   "U ritmu"  — note idu u tempu, ocena savršeno / dobro / promašaj
 * Ista nota dva puta zaredom se razlikuje po "napadu" (onset) — novom pritisku dirke.
 */
(function () {
  'use strict';
  const D = window.Detector, S = window.KlavirSong, M = window.KlavirMidi, Log = window.KlavirLog, App = window.KlavirApp;
  const LOW = 36, HIGH = 84;                       // Casio CTK-240: 49 dirki
  const BLACK = new Set([1, 3, 6, 8, 10]);
  const isBlack = (m) => BLACK.has(((m % 12) + 12) % 12);
  const $ = (id) => document.getElementById(id);
  const COL = { R: '#2ec4b6', L: '#ff8c61', good: '#52e07c', bad: '#ff5d73', heard: '#ffd23f', line: '#ffffff' };
  const HAND_NAME = { R: 'desna', L: 'leva' };

  const WHITE = [];
  for (let m = LOW; m <= HIGH; m++) if (!isBlack(m)) WHITE.push(m);
  const whiteIdx = (m) => { const i = WHITE.indexOf(m); return i >= 0 ? i : WHITE.indexOf(m - 1) + 0.5; };

  const beatsPerBar = (song) => song.time[0] * (4 / song.time[1]);
  const songEnd = (song) => song.notes.reduce((e, n) => Math.max(e, n.t + n.d), 0);
  const nBars = (song) => Math.ceil(songEnd(song) / beatsPerBar(song) - 1e-6);

  // ======================= Biblioteka =======================
  const LIB_KEY = 'klavir.songs.v1';
  const OPT_KEY = 'klavir.play.v1';
  let library = [];
  let selectedId = null;
  const opts = Object.assign({ hands: 'R', mode: 'wait', tempo: 70, section: -1, loop: false }, JSON.parse(localStorage.getItem(OPT_KEY) || '{}'));
  const saveOpts = () => localStorage.setItem(OPT_KEY, JSON.stringify(opts));

  function loadLibrary() {
    library = [];
    (window.KLAVIR_BUILTIN_SONGS || []).forEach((txt, i) => {
      try { const s = S.parseSongText(txt); delete s._bars; library.push({ id: 'b' + i, builtin: true, song: s }); }
      catch (e) { Log.add('error', { where: 'builtin', message: e.message }); }
    });
    let saved = [];
    try { saved = JSON.parse(localStorage.getItem(LIB_KEY) || '[]'); } catch (e) { /* prazno */ }
    for (const x of saved) library.push({ id: x.id, builtin: false, song: x.song });
  }
  function saveLibrary() {
    const list = library.filter((x) => !x.builtin).map((x) => ({ id: x.id, song: x.song }));
    try { localStorage.setItem(LIB_KEY, JSON.stringify(list)); }
    catch (e) { App.toast('❌ Nema više mesta za pesme na tabletu'); }
  }

  // note van 49 dirki: ceo komad pomeri za oktavu ako može, ostale preklopi u opseg
  function fitRange(song) {
    const ms = song.notes.map((n) => n.m);
    const lo = Math.min(...ms), hi = Math.max(...ms);
    let shift = 0;
    if (hi - lo <= HIGH - LOW) {
      while (lo + shift < LOW) shift += 12;
      while (hi + shift > HIGH) shift -= 12;
    }
    let folded = 0;
    for (const n of song.notes) {
      n.m += shift;
      if (n.m < LOW || n.m > HIGH) folded++;
      while (n.m < LOW) n.m += 12;
      while (n.m > HIGH) n.m -= 12;
    }
    return { shift, folded };
  }
  function autoSections(song) {
    const nb = nBars(song), out = [];
    for (let b = 1; b <= nb; b += 8) out.push({ name: `Taktovi ${b}–${Math.min(nb, b + 7)}`, from: b, to: Math.min(nb, b + 7) });
    return out;
  }
  const prettify = (name) => name.replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/^./, (c) => c.toUpperCase());

  async function importFiles(files) {
    for (const f of files) {
      try {
        let song;
        const base = f.name.replace(/\.(mid|midi|json)$/i, '').replace(/\.klavir$/i, '');
        if (/\.midi?$/i.test(f.name)) {
          const midi = M.parseMidi(new Uint8Array(await f.arrayBuffer()));
          song = S.fromMidi(midi, { title: prettify(base), version: 'MIDI' });
        } else {
          song = JSON.parse(await f.text());
          if (song.format !== 'klavir-song-1' || !Array.isArray(song.notes)) throw new Error('nije fajl pesme');
        }
        if (!song.notes.length) throw new Error('nema nota');
        const fit = fitRange(song);
        if (!song.sections || !song.sections.length) song.sections = autoSections(song);
        const id = 's' + Date.now() + Math.floor(Math.random() * 1000);
        library.push({ id, builtin: false, song });
        saveLibrary();
        select(id);
        let msg = '✅ Uvezeno: ' + song.title + (song.version ? ' — ' + song.version : '');
        if (fit.shift) msg += ` (pomereno ${fit.shift > 0 ? 'gore' : 'dole'} ${Math.abs(fit.shift / 12)} okt.)`;
        if (fit.folded) msg += ` · ${fit.folded} nota premešteno u opseg`;
        App.toast(msg);
        Log.add('song_import', { file: f.name, title: song.title, version: song.version, notes: song.notes.length, fit });
      } catch (e) {
        App.toast('❌ ' + f.name + ': ' + e.message);
        Log.add('error', { where: 'import', file: f.name, message: e.message });
      }
    }
  }

  function renderList() {
    const box = $('songList');
    box.innerHTML = '';
    for (const it of library) {
      const s = it.song;
      const hands = new Set(s.notes.map((n) => n.h));
      const mins = (songEnd(s) * 60) / s.bpm / 60;
      const el = document.createElement('div');
      el.className = 'songitem' + (it.id === selectedId ? ' on' : '');
      el.innerHTML = `<div class="st"><b></b><span class="sv"></span></div>
        <div class="si"></div>${it.builtin ? '<span class="badge">ugrađena</span>' : '<button class="del" title="Obriši">🗑</button>'}`;
      el.querySelector('b').textContent = s.title || 'Bez naziva';
      el.querySelector('.sv').textContent = s.version ? ' — ' + s.version : '';
      el.querySelector('.si').textContent = `${s.key ? s.key + ' · ' : ''}${nBars(s)} taktova · ${mins < 1 ? '<1' : Math.round(mins)} min · ${hands.size === 2 ? 'obe ruke' : HAND_NAME[[...hands][0]] + ' ruka'}`;
      el.addEventListener('click', (e) => {
        if (e.target.classList.contains('del')) {
          if (confirm('Obrisati pesmu „' + s.title + '“ sa tableta?')) {
            library = library.filter((x) => x.id !== it.id);
            saveLibrary();
            if (selectedId === it.id) selectedId = null;
            renderList(); renderSetup();
          }
          return;
        }
        select(it.id);
      });
      box.appendChild(el);
    }
  }

  function select(id) {
    if (selectedId !== id) opts.section = -1;
    selectedId = id;
    renderList();
    renderSetup();
  }

  function segInit(id, key, onChange) {
    const seg = $(id);
    seg.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b || b.disabled) return;
      opts[key] = b.dataset.v; saveOpts(); renderSetup(); if (onChange) onChange();
    });
  }
  function renderSetup() {
    const it = library.find((x) => x.id === selectedId);
    $('playBtn').disabled = !it;
    if (!it) { $('setupTitle').textContent = 'Izaberi pesmu'; $('setupInfo').innerHTML = '&nbsp;'; return; }
    const s = it.song;
    $('setupTitle').textContent = s.title;
    $('setupInfo').textContent = [s.version, s.arranger, s.key, s.time.join('/'), s.bpm + ' BPM'].filter(Boolean).join(' · ');
    const hands = new Set(s.notes.map((n) => n.h));
    if (!hands.has(opts.hands === 'B' ? 'L' : opts.hands) || (opts.hands === 'B' && hands.size < 2)) opts.hands = hands.has('R') ? 'R' : 'L';
    $('optHands').querySelectorAll('button').forEach((b) => {
      b.disabled = b.dataset.v === 'B' ? hands.size < 2 : !hands.has(b.dataset.v);
      b.classList.toggle('on', b.dataset.v === opts.hands);
    });
    $('optMode').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.v === opts.mode));
    $('optTempo').value = opts.tempo;
    $('optTempoVal').textContent = opts.tempo + '%';
    const sel = $('optSection');
    sel.innerHTML = '<option value="-1">Cela pesma</option>' + (s.sections || []).map((x, i) => `<option value="${i}"></option>`).join('');
    (s.sections || []).forEach((x, i) => { sel.options[i + 1].textContent = `${x.name} (${x.from}–${x.to})`; });
    if (opts.section >= (s.sections || []).length) opts.section = -1;
    sel.value = String(opts.section);
    $('optLoop').checked = !!opts.loop;
  }

  // ======================= Sviranje =======================
  const ONSET_LAT = 0.05;   // s: napad se primeti ~50 ms posle pritiska
  const HIT_WIN = 0.25;     // s: koliko kasno sme (u ritmu)
  const EARLY_WIN = 0.12;   // s: koliko pre nego što nota dodirne dirke sme da se pritisne
  const WAIT_EARLY = 0.08;  // s: isto za "čekaj me" (nota mora da dođe do dirki)
  const PERFECT = 0.11;     // s
  let P = null, raf = 0, lastFrame = null;

  async function startPlay() {
    const it = library.find((x) => x.id === selectedId);
    if (!it) return;
    if (!App.isListening()) { await App.toggleMic(); if (!App.isListening()) return; }
    const song = it.song, bpb = beatsPerBar(song);
    let fromBeat = 0, toBeat = nBars(song) * bpb;
    const sec = opts.section >= 0 && song.sections ? song.sections[opts.section] : null;
    if (sec) { fromBeat = (sec.from - 1) * bpb; toBeat = sec.to * bpb; }
    const hands = opts.hands === 'B' ? ['L', 'R'] : [opts.hands];
    const notes = song.notes
      .filter((n) => hands.includes(n.h) && n.t >= fromBeat - 1e-6 && n.t < toBeat - 1e-6)
      .map((n) => Object.assign({}, n, { state: 0 }));
    const groups = [];
    for (const n of notes) {
      let g = groups[groups.length - 1];
      if (!g || Math.abs(g.t - n.t) > 1e-6) { g = { t: n.t, notes: [], state: 0, wrong: 0, waitMs: 0 }; groups.push(g); }
      g.notes.push(n);
    }
    groups.forEach((g, i) => { g.i = i; g.midis = [...new Set(g.notes.map((n) => n.m))]; g.bar = Math.floor(g.t / bpb + 1e-6) + 1; });
    P = {
      song, hands, bpb, fromBeat, toBeat, notes, groups, gi: 0,
      mode: opts.mode, tempo: opts.tempo, loop: opts.loop, section: sec,
      spb: 60 / ((song.bpm * opts.tempo) / 100),
      pos: fromBeat - bpb,              // jedan takt odbrojavanja
      state: 'playing', paused: false, lastT: performance.now(),
      consumed: lastFrame ? lastFrame.onsetCount : 0, onsetAge: -1, onsetPos: 0, okFrames: 0,
      stats: { perfect: 0, good: 0, hit: 0, miss: 0, wrong: 0, early: 0, firstTry: 0, streak: 0, best: 0 },
      bars: {}, flashes: [], msg: null, lastClipAt: 0,
      win: fixedWindow(notes), startedAt: Date.now(),
    };
    $('pTitle').textContent = song.title + (song.version ? ' — ' + song.version : '');
    $('pResult').classList.add('hidden');
    $('pPause').textContent = '⏸ Pauza';
    App.showView('player');
    resizeCanvas();
    Log.add('song_start', { title: song.title, version: song.version, hands: opts.hands, mode: opts.mode, tempo: opts.tempo, section: sec ? sec.name : 'cela', groups: groups.length });
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(tick);
  }

  const barStat = (bar) => (P.bars[bar] = P.bars[bar] || { wrong: 0, miss: 0, waitMs: 0 });
  function flashKeys(midis, color, ms = 350) { const until = performance.now() + ms; for (const m of midis) P.flashes.push({ m, color, until }); }
  function say(text, color, ms = 900) { P.msg = { text, color, until: performance.now() + ms }; }
  const harmonicOk = (m, list) => list.some((x) => m === x || [12, 19, 24].includes(m - x));

  const noteMag = D.noteMag;
  // "Nova" nota = pojačala se u odnosu na trenutak pre pritiska (a ne samo da još zvoni).
  // Ista nota odmah ponovljena: stara još jako zvoni, pa je dovoljan i manji porast (pritisak je već dokaz).
  const isNew = (a, m, repeated) => noteMag(a, m) > (repeated ? 1.08 : 1.3) * noteMag(P.pre, m) + 1e-9;
  function strongestNew(a) {
    let best = null;
    for (const n of a.notes) if (isNew(a, n.midi) && (!best || n.salience > best.salience)) best = n;
    return best;
  }
  const groupOk = (a, g) => {
    if (!a || !D.verify(a, g.midis).all) return false;
    const prev = g.i > 0 ? P.groups[g.i - 1].midis : [];
    // posle preranog pritiska ista nota još zvoni -> dovoljan i manji porast
    return g.midis.every((m) => isNew(a, m, g.early || prev.includes(m)));
  };
  // pritisak pre nego što je nota stigla do dirki: ne računa se
  function early(g) {
    P.consumed++;
    P.onsetAge = -1; P.okFrames = 0;
    if (g) g.early = (g.early || 0) + 1;
    P.stats.early++;
    if (g) barStat(g.bar).early = (barStat(g.bar).early || 0) + 1;
    say('Rano — sačekaj da nota dođe do dirke', COL.heard, 900);
    Log.add('song_early', { g: g ? g.i : null, pos: +P.pos.toFixed(2), onsetPos: +P.onsetPos.toFixed(2), t: g ? g.t : null });
  }

  function accept(g, rating) {
    g.state = 1;
    g.notes.forEach((n) => (n.state = 1));
    P.consumed++;
    P.onsetAge = -1; P.okFrames = 0;
    const st = P.stats;
    st.hit++; st.streak++; st.best = Math.max(st.best, st.streak);
    if (P.mode === 'wait') { if (!g.wrong && !g.early) st.firstTry++; }
    else if (rating === 'perfect') { st.perfect++; say('Savršeno', COL.good, 500); }
    else { st.good++; say('Dobro', '#a7f3c0', 500); }
    if (st.streak && st.streak % 10 === 0) say(`🔥 ${st.streak} zaredom!`, COL.heard, 1200);
    flashKeys(g.midis, COL.good);
    Log.add('song_hit', { g: g.i, t: g.t, midis: g.midis, rating: rating || null, waitMs: Math.round(g.waitMs), wrong: g.wrong });
    advance();
  }
  function wrong(g, m) {
    P.consumed++;
    P.onsetAge = -1;
    P.stats.wrong++; P.stats.streak = 0;
    if (g) { g.wrong++; barStat(g.bar).wrong++; }
    flashKeys([m], COL.bad, 450);
    say('Pogrešna dirka: ' + App.noteName(m), COL.bad, 900);
    let clip = null;
    if (performance.now() - P.lastClipAt > 5000) { clip = Log.saveClip('song_wrong', 3, { expected: g ? g.midis : null, heard: m }); P.lastClipAt = performance.now(); }
    Log.add('song_wrong', { g: g ? g.i : null, expected: g ? g.midis : null, heard: m, raw: App.lastState().raw, clip });
  }
  function miss(g) {
    g.state = 2;
    g.notes.forEach((n) => (n.state = 2));
    P.stats.miss++; P.stats.streak = 0;
    barStat(g.bar).miss++;
    say('Promašaj', COL.bad, 500);
    Log.add('song_miss', { g: g.i, t: g.t, midis: g.midis });
    advance();
  }
  function advance() { while (P.gi < P.groups.length && P.groups[P.gi].state) P.gi++; }

  // ---- zvuk: poziva se ~25 puta u sekundi iz app.js ----
  function onFrame(f) {
    lastFrame = f;
    if (!P || P.state !== 'playing' || P.paused) return;
    if (f.onsetCount - P.consumed > 1) P.consumed = f.onsetCount - 1; // najviše jedan "zapamćen" pritisak
    if (f.onset) { P.onsetAge = 0; P.onsetPos = P.pos - ONSET_LAT / P.spb; P.pre = P.prevA; }
    else if (P.onsetAge >= 0) P.onsetAge++;
    P.prevA = f.analysis;
    const hasOnset = f.onsetCount > P.consumed;
    const a = f.analysis;

    if (a) {
      const g = P.groups[P.gi];
      Log.add('song_frame', { pos: +P.pos.toFixed(2), g: g ? g.i : null, heard: [...f.stable], raw: App.lastState().raw, on: f.onset ? 1 : 0 });
    }
    if (P.pos < P.fromBeat - 0.5) return; // odbrojavanje

    if (P.mode === 'wait') {
      const g = P.groups[P.gi];
      if (!g) return;
      if (!hasOnset || P.onsetAge < 1) { P.okFrames = 0; return; }
      // računa se samo pritisak kad je nota dodirnula dirke
      if (P.onsetPos < g.t - (ONSET_LAT + WAIT_EARLY) / P.spb) { if (P.onsetAge === 1) early(g); return; }
      const ok = groupOk(a, g);
      P.okFrames = ok ? P.okFrames + 1 : 0;
      if (ok && P.okFrames >= 2) { accept(g); return; }
      if (P.onsetAge === 2 && a) {
        const s = strongestNew(a);
        if (s && !harmonicOk(s.midi, g.midis)) wrong(g, s.midi);
      }
    } else {
      if (!hasOnset || P.onsetAge < 1) return;
      const winB = HIT_WIN / P.spb, earlyB = EARLY_WIN / P.spb;
      const cands = [];
      for (let i = P.gi; i < P.groups.length && P.groups[i].t <= P.onsetPos + earlyB; i++) {
        const g = P.groups[i];
        if (!g.state && P.onsetPos >= g.t - earlyB && P.onsetPos <= g.t + winB) cands.push(g);
      }
      if (a) {
        for (const g of cands) {
          if (groupOk(a, g)) {
            const dt = Math.abs(P.onsetPos - g.t) * P.spb;
            // grupe pre ove koje nisu odsvirane = promašene
            for (let i = P.gi; i < g.i; i++) if (!P.groups[i].state) miss(P.groups[i]);
            accept(g, dt <= PERFECT ? 'perfect' : 'good');
            return;
          }
        }
      }
      if (P.onsetAge === 3 && a) {
        const s = strongestNew(a);
        const near = P.groups.slice(Math.max(0, P.gi - 1), P.gi + 3).flatMap((g) => g.midis);
        const nxt = P.groups[P.gi];
        if (s && !harmonicOk(s.midi, near)) wrong(cands[0] || nxt, s.midi);
        else if (!cands.length && nxt && P.onsetPos < nxt.t - earlyB) early(nxt); // dobra nota, ali pre dirki
        else P.consumed++; // ne u pravo vreme — ne računamo je
        P.onsetAge = -1;
      }
    }
  }

  // ---- vreme pesme i crtanje ----
  function tick(now) {
    if (!P) return;
    raf = requestAnimationFrame(tick);
    const dt = Math.min(0.1, (now - P.lastT) / 1000);
    P.lastT = now;
    if (P.state === 'playing' && !P.paused) {
      let np = P.pos + dt / P.spb;
      if (P.mode === 'wait') {
        const g = P.groups[P.gi];
        if (g && np >= g.t) {
          np = Math.max(P.pos, g.t);
          g.waitMs += dt * 1000;
          barStat(g.bar).waitMs += dt * 1000;
        }
      } else {
        const lateB = (HIT_WIN + 0.25) / P.spb; // + vreme da se nota prepozna
        while (P.gi < P.groups.length && P.groups[P.gi].t + lateB < np) miss(P.groups[P.gi]);
      }
      P.pos = np;
      if (P.gi >= P.groups.length && P.pos >= Math.max(P.toBeat, lastNoteEnd())) finish();
    }
    draw();
    updateBar();
  }
  const lastNoteEnd = () => P.notes.reduce((e, n) => Math.max(e, n.t + Math.min(n.d, 1)), 0);

  function updateBar() {
    const span = P.toBeat - P.fromBeat;
    $('pProg').style.width = Math.max(0, Math.min(100, ((P.pos - P.fromBeat) / span) * 100)) + '%';
    const bar = Math.max(1, Math.floor(P.pos / P.bpb + 1e-6) + 1);
    const st = P.stats;
    $('pInfo').textContent = `Takt ${bar} · ✔ ${st.hit}` + (P.mode === 'rhythm' ? ` · ✖ ${st.miss}` : '') + ` · pogrešno ${st.wrong}` + (st.early ? ` · rano ${st.early}` : '');
  }

  // ---- fiksni prozor dirki: sve note izabranog dela + po jedna bela dirka sa strane, najmanje 8 belih ----
  // (ne pomera se dok se svira — pomeranje je zbunjivalo)
  function fixedWindow(notes) {
    if (!notes.length) return { a: 14, b: 21 };
    const ms = notes.map((n) => n.m);
    let a = Math.floor(whiteIdx(Math.min(...ms))) - 1, b = Math.ceil(whiteIdx(Math.max(...ms))) + 1;
    while (b - a + 1 < 8) { if ((b - a) % 2) a--; else b++; }
    if (a < 0) { b -= a; a = 0; }
    if (b > WHITE.length - 1) { a -= b - (WHITE.length - 1); b = WHITE.length - 1; }
    return { a: Math.max(0, a), b };
  }

  // ---- canvas ----
  const cv = $('pCanvas');
  const g2 = cv.getContext('2d');
  let W = 0, H = 0, DPR = 1;
  function resizeCanvas() {
    const r = cv.getBoundingClientRect();
    DPR = window.devicePixelRatio || 1;
    W = r.width; H = r.height;
    cv.width = Math.round(W * DPR); cv.height = Math.round(H * DPR);
  }
  window.addEventListener('resize', () => { if (P) resizeCanvas(); });

  function rr(x, y, w, h, r) {
    g2.beginPath();
    g2.moveTo(x + r, y); g2.arcTo(x + w, y, x + w, y + h, r); g2.arcTo(x + w, y + h, x, y + h, r);
    g2.arcTo(x, y + h, x, y, r); g2.arcTo(x, y, x + w, y, r); g2.closePath();
  }

  function draw() {
    if (!W) resizeCanvas();
    g2.setTransform(DPR, 0, 0, DPR, 0, 0);
    g2.clearRect(0, 0, W, H);
    const now = performance.now();
    P.flashes = P.flashes.filter((f) => f.until > now);

    // mala mapa cele klavijature
    const mmY = 6, mmH = 16, mmX = 10, mmW = W - 20, ww = mmW / WHITE.length;
    g2.fillStyle = '#e8e6f3'; g2.fillRect(mmX, mmY, mmW, mmH);
    g2.fillStyle = '#2b2b38';
    WHITE.forEach((m, i) => { if (i < WHITE.length - 1 && isBlack(m + 1)) g2.fillRect(mmX + (i + 1) * ww - ww * 0.3, mmY, ww * 0.6, mmH * 0.6); });
    { const w = P.win;
      g2.fillStyle = '#4cc9f055'; g2.strokeStyle = '#4cc9f0'; g2.lineWidth = 2;
      g2.fillRect(mmX + w.a * ww, mmY, (w.b - w.a + 1) * ww, mmH);
      g2.strokeRect(mmX + w.a * ww, mmY, (w.b - w.a + 1) * ww, mmH); }
    g2.fillStyle = '#7b61ff';
    g2.beginPath(); g2.arc(mmX + (whiteIdx(60) + 0.5) * ww, mmY + mmH - 4, 2.5, 0, 7); g2.fill();

    // oblasti
    const top = mmY + mmH + 10;
    const hitY = Math.round(top + (H - top) * 0.66);
    const keyH = H - hitY - 6;
    const curG = P.groups[P.gi];
    const heard = lastFrame && App.isListening() ? lastFrame.stable : new Set();
    drawPane({ x: 10, w: W - 20 }, top, hitY, keyH, curG, heard, now);

    // odbrojavanje
    if (P.pos < P.fromBeat) {
      const n = Math.ceil((P.fromBeat - P.pos) - 1e-6);
      g2.fillStyle = '#ffffffcc'; g2.font = 'bold 72px system-ui'; g2.textAlign = 'center';
      g2.fillText(String(Math.min(n, P.bpb)), W / 2, top + (hitY - top) / 2 + 24);
    }
    // poruka
    if (P.msg && P.msg.until > now) {
      g2.font = 'bold 26px system-ui'; g2.textAlign = 'center';
      g2.fillStyle = P.msg.color; g2.fillText(P.msg.text, W / 2, top + 34);
    }
    if (P.paused) {
      g2.fillStyle = '#000a'; g2.fillRect(0, 0, W, H);
      g2.fillStyle = '#fff'; g2.font = 'bold 40px system-ui'; g2.textAlign = 'center';
      g2.fillText('⏸ Pauza', W / 2, H / 2);
    }
    if (!App.isListening()) {
      g2.fillStyle = COL.bad; g2.font = 'bold 18px system-ui'; g2.textAlign = 'center';
      g2.fillText('Mikrofon je isključen', W / 2, top + 60);
    }
  }

  function drawPane(p, top, hitY, keyH, curG, heard, now) {
    const w = P.win;
    const nW = w.b - w.a + 1, kw = p.w / nW, bw = kw * 0.6;
    const xOf = (m) => isBlack(m) ? p.x + (whiteIdx(m) + 0.5 - w.a) * kw - bw / 2 : p.x + (whiteIdx(m) - w.a) * kw;
    const widthOf = (m) => (isBlack(m) ? bw : kw);
    g2.save();
    g2.beginPath(); g2.rect(p.x, top, p.w, hitY + keyH - top + 2); g2.clip();

    // pozadina staza + linije taktova
    g2.fillStyle = '#ffffff08'; g2.fillRect(p.x, top, p.w, hitY - top);
    for (let i = Math.floor(w.a); i <= Math.ceil(w.b); i++) {
      const x = p.x + (i - w.a) * kw;
      g2.fillStyle = WHITE[i] % 12 === 0 ? '#ffffff22' : '#ffffff0a';
      g2.fillRect(x, top, 1, hitY - top);
    }
    const ppb = (hitY - top) / 4.5;                 // 4.5 četvrtine vidljivo unapred
    const yOf = (beat) => hitY - (beat - P.pos) * ppb;
    g2.font = '11px system-ui'; g2.textAlign = 'left';
    for (let b = Math.ceil(P.pos / P.bpb) * P.bpb; yOf(b) > top; b += P.bpb) {
      const y = yOf(b);
      g2.fillStyle = '#ffffff30'; g2.fillRect(p.x, y, p.w, 1);
      g2.fillStyle = '#ffffff80'; g2.fillText(String(Math.round(b / P.bpb) + 1), p.x + 3, y - 3);
    }

    // note koje padaju
    for (const n of P.notes) {
      const y1 = yOf(n.t), y0 = yOf(n.t + n.d);
      if (y1 < top || y0 > hitY + 2) continue;
      const x = xOf(n.m), wd = widthOf(n.m), pad = isBlack(n.m) ? 1 : kw * 0.08;
      const isCur = curG && curG.notes.includes(n);
      let fill = COL[n.h];
      if (n.state === 1) fill = COL.good;
      else if (n.state === 2) fill = '#8a8aa0';
      g2.globalAlpha = n.state === 2 ? 0.5 : 1;
      rr(x + pad, Math.max(top - 10, y0) + 1, wd - 2 * pad, Math.min(hitY, y1) - Math.max(top - 10, y0) - 2, 6);
      g2.fillStyle = fill; g2.fill();
      if (isCur && P.mode === 'wait') { g2.lineWidth = 3; g2.strokeStyle = '#fff'; g2.stroke(); }
      g2.globalAlpha = 1;
      const hh = Math.min(hitY, y1) - Math.max(top, y0);
      if (hh > 18 && wd > 18) {
        g2.fillStyle = '#10202a'; g2.textAlign = 'center';
        const cx = x + wd / 2, by = Math.min(hitY, y1) - 6;
        if (n.f) { g2.font = 'bold ' + Math.min(18, wd * 0.5) + 'px system-ui'; g2.fillText(String(n.f), cx, by); }
        if (hh > 40 && wd > 26) { g2.font = Math.min(13, wd * 0.36) + 'px system-ui'; g2.fillText(App.noteName(n.m), cx, by - (n.f ? 18 : 0)); }
      }
    }

    // linija udarca
    const pulse = P.mode === 'wait' && curG && P.pos >= curG.t - 1e-3;
    g2.fillStyle = pulse ? `rgba(255,255,255,${0.6 + 0.4 * Math.sin(now / 150)})` : '#ffffffaa';
    g2.fillRect(p.x, hitY - 1, p.w, 3);

    // dirke
    const ky = hitY + 4, kh = keyH - 4;
    const targetHand = new Map(curG ? curG.notes.map((n) => [n.m, n.h]) : []);
    const flashOf = (m) => { const f = P.flashes.find((x) => x.m === m); return f ? f.color : null; };
    const keyFill = (m, black) => {
      const fl = flashOf(m);
      if (fl) return fl;
      if (heard.has(m)) return COL.heard;
      if (targetHand.has(m)) return black ? shade(COL[targetHand.get(m)], -0.35) : shade(COL[targetHand.get(m)], 0.45);
      return black ? '#1a1a24' : '#f4f2fb';
    };
    for (let i = Math.floor(w.a) - 1; i <= Math.ceil(w.b) + 1; i++) {
      const m = WHITE[i]; if (m === undefined) continue;
      const x = p.x + (i - w.a) * kw;
      rr(x + 1, ky, kw - 2, kh, 5); g2.fillStyle = keyFill(m, false); g2.fill();
      g2.fillStyle = '#6c6890'; g2.font = Math.min(14, kw * 0.32) + 'px system-ui'; g2.textAlign = 'center';
      g2.fillText(App.noteName(m), x + kw / 2, ky + kh - 8);
      if (m === 60) { g2.fillStyle = '#7b61ff'; g2.beginPath(); g2.arc(x + kw / 2, ky + kh - 28, 4, 0, 7); g2.fill(); }
    }
    for (let i = Math.floor(w.a) - 1; i <= Math.ceil(w.b) + 1; i++) {
      const m = WHITE[i]; if (m === undefined || !isBlack(m + 1) || m + 1 > HIGH) continue;
      const x = p.x + (i + 1 - w.a) * kw - bw / 2;
      rr(x, ky, bw, kh * 0.6, 4); g2.fillStyle = keyFill(m + 1, true); g2.fill();
    }
    g2.restore();
    // legenda boja ruku
    g2.font = 'bold 12px system-ui'; g2.textAlign = 'right';
    P.hands.slice().reverse().forEach((h, i) => { g2.fillStyle = COL[h]; g2.fillText(h === 'L' ? 'leva ruka' : 'desna ruka', p.x + p.w - 4 - i * 80, top + 14); });
  }
  function shade(hex, amt) {
    const n = parseInt(hex.slice(1), 16);
    let r = n >> 16, g = (n >> 8) & 255, b = n & 255;
    const f = (c) => Math.round(amt >= 0 ? c + (255 - c) * amt : c * (1 + amt));
    return `rgb(${f(r)},${f(g)},${f(b)})`;
  }

  // ---- kraj ----
  function finish() {
    P.state = 'done';
    const st = P.stats, total = P.groups.length || 1;
    const score = P.mode === 'wait' ? st.firstTry / total : (st.perfect + 0.7 * st.good) / total;
    const stars = score >= 0.9 ? 3 : score >= 0.7 ? 2 : score >= 0.4 ? 1 : 0;
    const hard = Object.entries(P.bars)
      .map(([b, s]) => ({ b: +b, w: s.wrong * 2 + s.miss * 2 + (s.early || 0) + (P.mode === 'wait' ? Math.max(0, s.waitMs - 1500) / 1000 : 0) }))
      .filter((x) => x.w >= 1).sort((a, b) => b.w - a.w).slice(0, 3).map((x) => x.b).sort((a, b) => a - b);
    const secs = Math.round((Date.now() - P.startedAt) / 1000);
    Log.add('song_end', { title: P.song.title, mode: P.mode, hands: P.hands.join(''), tempo: P.tempo, score: +score.toFixed(3), stats: st, hardBars: hard, secs, bars: P.bars });
    if (P.loop) {
      say(`${'⭐'.repeat(stars) || '💪'} Ponovo!`, COL.heard, 1800);
      setTimeout(() => { if (P && P.state === 'done') startPlay(); }, 1800);
      return;
    }
    const pct = Math.round(score * 100);
    const r = $('pResult');
    r.innerHTML = `<div class="rbox">
      <div class="stars">${'★'.repeat(stars)}<span>${'★'.repeat(3 - stars)}</span></div>
      <h2>${stars === 3 ? 'Odlično!' : stars === 2 ? 'Bravo!' : stars === 1 ? 'Dobar početak!' : 'Vežbaj još malo'}</h2>
      <div class="rgrid">
        <div><b>${pct}%</b><span>${P.mode === 'wait' ? 'iz prve' : 'tačnost'}</span></div>
        <div><b>${st.hit}/${total}</b><span>pogođeno</span></div>
        <div><b>${st.wrong}</b><span>pogrešnih dirki</span></div>
        <div><b>${st.best}</b><span>najduži niz</span></div>
      </div>
      <p class="hard">${hard.length ? 'Najteži taktovi: <b>' + hard.join(', ') + '</b> — njih vežbaj posebno.' : 'Nijedan takt nije bio problem. 👏'}</p>
      <div class="row center">
        <button class="btn" id="rAgain">↺ Ponovo</button>
        <button class="btn ghost" id="rBack">← Pesme</button>
      </div></div>`;
    r.classList.remove('hidden');
    $('rAgain').onclick = () => startPlay();
    $('rBack').onclick = () => leave();
  }

  function leave() {
    if (P && P.state === 'playing') Log.add('song_quit', { title: P.song.title, pos: +P.pos.toFixed(1), stats: P.stats });
    P = null;
    cancelAnimationFrame(raf);
    App.showView('songs');
  }

  // ======================= Dugmad =======================
  loadLibrary();
  if (library.length) selectedId = library[0].id;
  renderList();
  renderSetup();
  segInit('optHands', 'hands');
  segInit('optMode', 'mode');
  $('optTempo').addEventListener('input', (e) => { opts.tempo = +e.target.value; $('optTempoVal').textContent = opts.tempo + '%'; saveOpts(); });
  $('optSection').addEventListener('change', (e) => { opts.section = +e.target.value; saveOpts(); });
  $('optLoop').addEventListener('change', (e) => { opts.loop = e.target.checked; saveOpts(); });
  $('importInput').addEventListener('change', async (e) => { await importFiles([...e.target.files]); e.target.value = ''; });
  $('playBtn').addEventListener('click', startPlay);
  $('pBack').addEventListener('click', leave);
  $('pRestart').addEventListener('click', () => startPlay());
  $('pPause').addEventListener('click', () => {
    if (!P || P.state !== 'playing') return;
    P.paused = !P.paused;
    $('pPause').textContent = P.paused ? '▶ Nastavi' : '⏸ Pauza';
    Log.add(P.paused ? 'song_pause' : 'song_resume', { pos: +P.pos.toFixed(1) });
  });
  App.onFrame(onFrame);
  App.flagTarget = () => (P && P.groups[P.gi] ? P.groups[P.gi].midis : null);
  App.debugPlayer = () => P; // za testiranje
  // mikrofon ugašen (npr. tablet zaključan) -> pauza
  setInterval(() => { if (P && P.state === 'playing' && !P.paused && !App.isListening()) { P.paused = true; $('pPause').textContent = '▶ Nastavi'; } }, 500);
})();
