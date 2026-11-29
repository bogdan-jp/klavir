/* app.js — ekran za test slušanja: mikrofon -> detektor -> prikaz na klavijaturi */
(function () {
  'use strict';
  const D = window.Detector;
  const Log = window.KlavirLog;
  const LOW = 36, HIGH = 84;           // Casio CTK-240: 49 dirki, C2–C6
  const BLACK = new Set([1, 3, 6, 8, 10]);
  const $ = (id) => document.getElementById(id);

  // ---------- Podešavanja ----------
  const settings = Object.assign({ naming: 'sol', sens: 5 }, JSON.parse(localStorage.getItem('klavir.settings') || '{}'));
  const save = () => localStorage.setItem('klavir.settings', JSON.stringify(settings));
  const nm = (m) => D.noteName(m, settings.naming);
  const short = (m) => D.noteName(m, settings.naming === 'sol' ? 'sol' : 'abc');

  // ---------- Klavijatura ----------
  const keys = {};
  function buildKeyboard() {
    const kb = $('keyboard');
    kb.innerHTML = '';
    let whites = 0;
    for (let m = LOW; m <= HIGH; m++) if (!BLACK.has(m % 12)) whites++;
    const w = 100 / whites;
    let wi = 0;
    for (let m = LOW; m <= HIGH; m++) {
      const el = document.createElement('div');
      const black = BLACK.has(m % 12);
      el.className = 'key ' + (black ? 'black' : 'white') + (m === 60 ? ' middle-c' : '');
      if (black) {
        el.style.left = (wi * w - w * 0.3) + '%';
        el.style.width = (w * 0.6) + '%';
      } else {
        el.style.left = (wi * w) + '%';
        el.style.width = w + '%';
        const l = document.createElement('div');
        l.className = 'lbl';
        l.textContent = short(m);
        el.appendChild(l);
        wi++;
      }
      kb.appendChild(el);
      keys[m] = el;
    }
  }
  function paintKeys(heard, target, good) {
    for (let m = LOW; m <= HIGH; m++) {
      const el = keys[m];
      el.classList.toggle('good', good.has(m));
      el.classList.toggle('heard', heard.has(m) && !good.has(m));
      el.classList.toggle('target', target.has(m) && !good.has(m) && !heard.has(m));
    }
  }

  // ---------- Hroma stubići ----------
  const bars = [];
  function buildBars() {
    const box = $('chromaBars');
    box.innerHTML = '';
    for (let i = 0; i < 12; i++) {
      const b = document.createElement('div');
      b.className = 'bar';
      b.innerHTML = '<div class="fill"></div><div class="n"></div>';
      b.querySelector('.n').textContent = D.noteName(i, settings.naming === 'sol' ? 'sol' : 'abc');
      box.appendChild(b);
      bars.push(b.querySelector('.fill'));
    }
  }

  // ---------- Izbor naziva ----------
  function setupControls() {
    const seg = $('naming');
    const refresh = () => seg.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.v === settings.naming));
    seg.addEventListener('click', (e) => {
      const v = e.target.dataset && e.target.dataset.v;
      if (!v) return;
      settings.naming = v; save(); refresh();
      bars.length = 0; buildBars(); buildKeyboard(); renderTarget();
    });
    refresh();
    const sens = $('sens');
    sens.value = settings.sens;
    sens.addEventListener('input', () => { settings.sens = +sens.value; save(); });
  }

  // ---------- Audio ----------
  let ctx, analyser, timeBuf, sr, stream = null, rafId = 0, wakeLock = null;
  let noiseSamples = [], noiseFloor = 0.002, calibUntil = 0, calibrated = false;
  let listening = false, busy = false, pausedAt = 0;

  function setMicButton() {
    const b = $('micBtn');
    b.textContent = listening ? '⏸ Isključi mikrofon' : '▶ Uključi mikrofon';
    b.classList.toggle('off', !listening);
  }

  // Isključi mikrofon bez napuštanja stranice (Android ugasi i indikator mikrofona)
  function stop() {
    if (!listening) return;
    listening = false;
    cancelAnimationFrame(rafId);
    if (stream) stream.getTracks().forEach((tr) => tr.stop());
    if (ctx) ctx.close().catch(() => {});
    stream = null; ctx = null;
    if (wakeLock) { wakeLock.release().catch(() => {}); wakeLock = null; }
    pausedAt = performance.now();
    history.length = 0; lastHeardKey = '';
    $('bigNote').textContent = '⏸';
    $('octave').textContent = 'Mikrofon je isključen';
    $('polyList').textContent = ' ';
    $('chord').textContent = ' ';
    $('needle').style.display = 'none';
    $('level').style.width = '0%';
    bars.forEach((b) => (b.style.height = '0%'));
    paintKeys(new Set(), new Set(challenge ? challenge.notes : []), goodKeys);
    Log.add('mic_stop', {});
    setMicButton();
  }

  async function toggleMic() {
    if (busy) return;
    busy = true;
    try { listening ? stop() : await start(); } finally { busy = false; }
  }

  async function start() {
    $('startErr').textContent = '';
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        // filteri za govor kvare muziku — isključujemo ih
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
      ctx = new (window.AudioContext || window.webkitAudioContext)();
      await ctx.resume();
      sr = ctx.sampleRate;
      const src = ctx.createMediaStreamSource(stream);
      analyser = ctx.createAnalyser();
      analyser.fftSize = 16384;
      analyser.smoothingTimeConstant = 0;
      src.connect(analyser);
      timeBuf = new Float32Array(analyser.fftSize);
      Log.attachAudio(ctx, src);
      const track = stream.getAudioTracks()[0];
      Log.info = {
        userAgent: navigator.userAgent,
        screen: screen.width + 'x' + screen.height + ' @' + devicePixelRatio,
        sampleRate: sr,
        mic: track && track.getSettings ? track.getSettings() : null,
        settings: Object.assign({}, settings),
      };
      Log.add(calibrated ? 'mic_start' : 'start', { sampleRate: sr });
      $('startOverlay').classList.add('hidden');
      if (!calibrated) {
        // buku merimo samo prvi put
        calibUntil = performance.now() + 1500;
        $('bigNote').textContent = '🤫';
        $('octave').textContent = 'Tišina... merim buku u sobi';
      } else {
        calibUntil = 0;
        $('bigNote').textContent = '—';
        $('octave').textContent = 'Slušam!';
        // pauza se ne računa u vreme izazova
        if (challenge && pausedAt) challenge.startT += performance.now() - pausedAt;
      }
      if ('wakeLock' in navigator) navigator.wakeLock.request('screen').then((w) => (wakeLock = w)).catch(() => {});
      listening = true;
      setMicButton();
      rafId = requestAnimationFrame(loop);
    } catch (err) {
      const msg = !window.isSecureContext
        ? 'Mikrofon radi samo preko https:// adrese (ili localhost).'
        : err.name === 'NotAllowedError' ? 'Mikrofon nije dozvoljen. Dozvoli ga u podešavanjima browsera.' : 'Greška: ' + err.message;
      $('startErr').textContent = msg;
      Log.add('error', { where: 'start', name: err.name, message: err.message });
    }
  }

  // ---------- Ekrani (Pesme / Vežbe) ----------
  let view = 'songs';
  const frameListeners = [];
  function showView(v) {
    view = v;
    document.querySelectorAll('.view').forEach((el) => el.classList.toggle('hidden', el.dataset.view !== v));
    document.querySelectorAll('#nav button').forEach((b) => b.classList.toggle('on', b.dataset.v === v || (v === 'player' && b.dataset.v === 'songs')));
    document.body.dataset.view = v;
  }

  // ---------- Glavna petlja ----------
  const history = [];          // poslednjih nekoliko skupova nota
  let lastT = 0, holdUntil = 0;
  const rmsHist = [];
  let onsetCount = 0, lastOnsetT = 0, wasRising = false, prevAnalysis = null;
  let lastHeardKey = '', lastState = { heard: [], raw: [], mono: null, rms: 0 };

  function gate() {
    // osetljivost 1..10 -> prag 8x..1.5x buke u sobi
    const mult = 8 - (settings.sens - 1) * (6.5 / 9);
    return Math.max(noiseFloor * mult, 0.0015);
  }

  function loop(t = 0) {
    if (!listening) return;
    rafId = requestAnimationFrame(loop);
    if (t - lastT < 40) return;  // ~25 analiza u sekundi
    lastT = t;
    analyser.getFloatTimeDomainData(timeBuf);
    const recent = timeBuf.subarray(timeBuf.length - 4096);
    let rms = 0;
    for (let i = 0; i < recent.length; i++) rms += recent[i] * recent[i];
    rms = Math.sqrt(rms / recent.length);

    const lvl = Math.min(1, Math.sqrt(rms / 0.25));
    $('level').style.width = (lvl * 100) + '%';
    $('gateMark').style.left = (Math.min(1, Math.sqrt(gate() / 0.25)) * 100) + '%';

    if (t < calibUntil) { noiseSamples.push(rms); return; }
    if (noiseSamples.length) {
      noiseSamples.sort((a, b) => a - b);
      noiseFloor = Math.max(0.0005, noiseSamples[Math.floor(noiseSamples.length / 2)]);
      noiseSamples = [];
      calibrated = true;
      Log.add('calibrated', { noiseFloor: +noiseFloor.toFixed(5), gate: +gate().toFixed(5) });
      $('bigNote').textContent = '—';
      $('octave').textContent = 'Spremno! Odsviraj nešto.';
    }

    let notes = [], mono = null, analysis = null;
    if (rms > gate()) {
      analysis = D.analyze(timeBuf, sr);
      notes = analysis.notes.map((n) => n.midi);
      mono = D.yin(recent, sr);
      if (mono && (mono.clarity < 0.75 || mono.midi < LOW - 1 || mono.midi > HIGH + 1)) mono = null;
    }
    history.push(new Set(notes));
    if (history.length > 3) history.shift();
    // stabilno = čuje se u bar 2 od poslednja 3 okvira (manje treperenja)
    const stable = new Set();
    for (const m of notes.concat([...(history[history.length - 2] || [])])) {
      if (history.filter((h) => h.has(m)).length >= 2) stable.add(m);
    }
    // log: samo kad se promeni ono što se čuje (da fajl ne bude ogroman)
    const heard = [...stable].sort((a, b) => a - b);
    lastState = {
      heard,
      raw: analysis ? analysis.notes.map((n) => [n.midi, +n.salience.toFixed(2)]) : [],
      mono: mono ? { midi: mono.midi, cents: mono.cents, clarity: +mono.clarity.toFixed(2) } : null,
      rms: +rms.toFixed(4),
    };
    const key = heard.join(',');
    if (key !== lastHeardKey) {
      lastHeardKey = key;
      const c = D.chordName(heard);
      Log.add('heard', Object.assign({ chord: c ? c.name + ' ' + c.inversion : null }, lastState));
    }
    // napad (pritisak dirke): zvuk naglo jači nego u prethodnim okvirima.
    // Potreban je da se ista nota dva puta zaredom razlikuje od jedne držane.
    // Zvuk raste kroz 2 kadra (prozor je 85 ms) — brojimo samo POČETAK porasta.
    const minPrev = rmsHist.length ? Math.min(...rmsHist) : 0;
    // ...ili se u spektru pojavila nova nota (brza smena nota, ukupna jačina skoro ista)
    let newNote = false;
    if (analysis && prevAnalysis && rms > gate() * 2.5) {
      for (const n of analysis.notes) {
        if (n.salience >= 0.3 && D.noteMag(analysis, n.midi) > 2.5 * D.noteMag(prevAnalysis, n.midi) + 1e-9) { newNote = true; break; }
      }
    }
    prevAnalysis = analysis;
    const rising = (rms > gate() * 2.5 && rms > 1.35 * minPrev) || newNote;
    const onset = rising && !wasRising && t - lastOnsetT > 90;
    wasRising = rising;
    if (onset) { onsetCount++; lastOnsetT = t; }
    rmsHist.push(rms);
    if (rmsHist.length > 3) rmsHist.shift();

    const frame = { t, stable, mono, analysis, rms, onset, onsetCount };
    for (const cb of frameListeners) { try { cb(frame); } catch (e) { Log.add('error', { where: 'frame', message: e.message }); } }
    if (view === 'practice') {
      render(stable, mono, analysis, t);
      checkChallenge(stable, mono, analysis, t);
    }
  }

  function render(stable, mono, analysis, t) {
    const list = [...stable].sort((a, b) => a - b);
    if (list.length) {
      holdUntil = t + 250;
      // kod akorda prikazujemo bas (najnižu notu); YIN važi samo za jednu notu
      const one = list[0];
      $('bigNote').textContent = nm(one);
      $('octave').textContent = D.octaveName(one);
      $('polyList').textContent = list.length > 1 ? list.map(nm).join('  ') : ' ';
      const c = D.chordName(list);
      $('chord').textContent = c ? c.name + ' · ' + c.inversion : ' ';
      const nd = $('needle');
      if (mono && list.length === 1 && mono.midi === one) {
        nd.style.display = 'block';
        nd.style.left = (50 + Math.max(-50, Math.min(50, mono.cents))) + '%';
      } else nd.style.display = 'none';
    } else if (t > holdUntil) {
      $('bigNote').textContent = '—';
      $('octave').textContent = ' ';
      $('polyList').textContent = ' ';
      $('chord').textContent = ' ';
      $('needle').style.display = 'none';
    }
    if (analysis) analysis.chroma.forEach((v, i) => (bars[i].style.height = (v * 100) + '%'));
    else bars.forEach((b) => (b.style.height = '0%'));
    paintKeys(stable, new Set(challenge ? challenge.notes : []), goodKeys);
  }

  // ---------- Izazov ----------
  let challenge = null, goodKeys = new Set(), okFrames = 0, solved = 0, tries = 0, nextAt = 0;
  const TRIADS = [
    [60, 64, 67], [65, 69, 72], [67, 71, 74], [57, 60, 64], [62, 65, 69], [64, 67, 71],
    [62, 66, 69], [69, 73, 76], [64, 68, 71], [55, 59, 62], [53, 57, 60],
    [64, 67, 72], [67, 72, 76], [69, 72, 77], [71, 74, 79],
  ];
  const pick = (arr, prev) => { let x; do { x = arr[Math.floor(Math.random() * arr.length)]; } while (arr.length > 1 && JSON.stringify(x) === JSON.stringify(prev)); return x; };

  let challengeId = 0;
  function endChallenge(result) {
    if (!challenge || challenge.ended) return;
    challenge.ended = true;
    const ms = Math.round(performance.now() - challenge.startT);
    // snimak od početka izazova (najviše 8 s) — da se vidi šta je stvarno odsvirano
    const clip = ms < 500 && result !== 'solved' ? null : Log.saveClip('challenge', Math.min(8, ms / 1000 + 0.5), { challengeId: challenge.id, target: challenge.notes, result });
    Log.add('challenge_end', { id: challenge.id, kind: challenge.kind, notes: challenge.notes, result, ms, clip });
  }
  function newChallenge(kind) {
    endChallenge('replaced');
    const prev = challenge && challenge.notes;
    let notes;
    if (kind === 'note') {
      const pool = [];
      for (let m = 48; m <= 79; m++) pool.push([m]);
      notes = pick(pool, prev);
    } else notes = pick(TRIADS, prev);
    challenge = { id: ++challengeId, kind, notes, done: false, startT: performance.now() };
    Log.add('challenge_start', { id: challenge.id, kind, notes });
    goodKeys = new Set(); okFrames = 0; tries++;
    renderTarget();
  }
  function renderTarget() {
    const el = $('target');
    if (!challenge) return;
    el.classList.toggle('success', challenge.done);
    const label = challenge.kind === 'note'
      ? nm(challenge.notes[0]) + '<div class="sub">' + D.octaveName(challenge.notes[0]) + '</div>'
      : (D.chordName(challenge.notes) || {}).name + '<div class="sub">' + challenge.notes.map(nm).join(' – ') + '</div>';
    el.innerHTML = (challenge.done ? '🎉 Bravo!' : 'Odsviraj:') + '<b>' + label + '</b>';
    $('score').textContent = `Pogođeno: ${solved} / ${tries}`;
  }
  // Pojedinačna nota: čuje se, i NAJJAČA nota je baš ona (ili njen harmonik).
  // Senke i ostaci prethodne note ne smetaju, a pogrešna nota se i dalje hvata.
  function singleNoteOk(n0, stable, analysis) {
    const harmonicOf = (m) => m === n0 || [12, 19, 24].includes(m - n0);
    if (!stable.has(n0) && !analysis.notes.some((n) => n.midi === n0)) return false;
    const strongest = analysis.notes.reduce((a, b) => (b.salience > a.salience ? b : a), { salience: -1 });
    return strongest.salience < 0 || harmonicOf(strongest.midi);
  }
  function checkChallenge(stable, mono, analysis, t) {
    if (!challenge) return;
    if (challenge.done) { if (t > nextAt) newChallenge(challenge.kind); return; }
    let ok = false;
    if (analysis) {
      const v = D.verify(analysis, challenge.notes);
      ok = v.all;
      Log.add('frame', { id: challenge.id, heard: lastState.heard, raw: lastState.raw, verify: v.notes.map((n) => (n.ok ? 1 : 0)), rms: lastState.rms });
      if (challenge.kind === 'note') {
        ok = ok && singleNoteOk(challenge.notes[0], stable, analysis);
      }
    }
    okFrames = ok ? okFrames + 1 : 0;
    if (okFrames >= 3) {
      challenge.done = true; solved++;
      endChallenge('solved');
      goodKeys = new Set(challenge.notes);
      nextAt = t + 1500;
      renderTarget();
      const b = $('target').querySelector('b');
      b.classList.add('pop');
    }
  }

  // ---------- Start ----------
  buildKeyboard();
  buildBars();
  setupControls();
  $('startBtn').addEventListener('click', toggleMic);
  $('micBtn').addEventListener('click', toggleMic);
  // kad se tablet zaključa ili pređe u drugu aplikaciju — ugasi mikrofon
  document.addEventListener('visibilitychange', () => { if (document.hidden && listening) stop(); });
  setMicButton();
  $('chNote').addEventListener('click', () => newChallenge('note'));
  $('chChord').addEventListener('click', () => newChallenge('chord'));
  $('chSkip').addEventListener('click', () => { if (challenge) { endChallenge('skipped'); newChallenge(challenge.kind); } });
  $('chStop').addEventListener('click', () => { endChallenge('stopped'); challenge = null; goodKeys = new Set(); $('target').textContent = 'Izaberi izazov.'; $('score').textContent = ''; });

  // ---------- Log: dugmad ----------
  let exported = false;
  function toast(text) {
    const el = $('toast');
    el.textContent = text;
    el.classList.add('show');
    clearTimeout(toast.t);
    toast.t = setTimeout(() => el.classList.remove('show'), 2200);
  }
  $('flagBtn').addEventListener('click', () => {
    const target = view === 'player' && api.flagTarget ? api.flagTarget() : challenge && !challenge.ended ? challenge.notes : null;
    const clip = Log.saveClip('flag', 6, { heard: lastState.heard, target });
    Log.add('flag', Object.assign({ target, clip }, lastState));
    toast(clip ? '⚠️ Zabeleženo (sa zvukom poslednjih 6 s). Hvala!' : '⚠️ Zabeleženo.');
  });
  $('exportBtn').addEventListener('click', () => {
    endChallenge('exported');
    Log.exportFile().then(() => { exported = true; toast('📋 Log je izvezen.'); });
  });
  setInterval(() => {
    const s = Log.summary();
    $('logStatus').textContent = `${s.challenges} izazova · ${s.clips} snimaka`;
  }, 1000);
  window.addEventListener('error', (e) => Log.add('error', { message: e.message, src: e.filename, line: e.lineno }));

  // ---------- Za ostale ekrane (pesme) ----------
  const api = {
    settings,
    onFrame: (cb) => frameListeners.push(cb),
    toggleMic,
    isListening: () => listening,
    toast,
    showView,
    noteName: (m) => D.noteName(m, settings.naming === 'sol' ? 'sol' : 'abc'),
    lastState: () => lastState,
    flagTarget: null,
  };
  window.KlavirApp = api;
  document.querySelectorAll('#nav button').forEach((b) => b.addEventListener('click', () => showView(b.dataset.v)));
  showView('songs');

  // ---- ceo ekran (sakriva traku browsera na tabletu) ----
  const fsBtn = document.getElementById('fsBtn');
  const docEl = document.documentElement;
  const fsOn = () => !!(document.fullscreenElement || document.webkitFullscreenElement);
  const fsUpdate = () => { fsBtn.textContent = fsOn() ? '✕ Ceo ekran' : '⛶ Ceo ekran'; };
  if (!(docEl.requestFullscreen || docEl.webkitRequestFullscreen)) fsBtn.style.display = 'none';
  fsBtn.addEventListener('click', async () => {
    try {
      if (fsOn()) await (document.exitFullscreen || document.webkitExitFullscreen).call(document);
      else await (docEl.requestFullscreen || docEl.webkitRequestFullscreen).call(docEl, { navigationUI: 'hide' });
    } catch (e) { toast('Ceo ekran nije dozvoljen u ovom browseru'); }
  });
  document.addEventListener('fullscreenchange', () => { fsUpdate(); window.dispatchEvent(new Event('resize')); });
  document.addEventListener('webkitfullscreenchange', fsUpdate);
  fsUpdate();

  window.addEventListener('beforeunload', (e) => {
    if (!exported && Log.events.length > 20) { e.preventDefault(); e.returnValue = ''; }
  });
})();
