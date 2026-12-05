// ---------- Metronomo libero
// Pulsante «Avvia/Ferma» nelle Impostazioni: click a BPM e battiti scelti, senza spartito né valutazione, finché non lo ferma chi suona. I click si programmano un po' avanti sull'orologio dell'AudioContext (T.metroTicks, a ogni giro di setInterval), così BPM e battiti si cambiano a metronomo acceso senza interruzioni; i pallini seguono il click udibile (stessa stima di latenza della prova).
// Non convive con una prova o «Ascolta»: durante una prova il pulsante è spento e, se il metronomo suona, start/listen lo fermano.
//TODO: metronomo libero verificato solo in Chromium headless (istanti programmati, pallini, nessun errore in console): mai ascoltato con casse vere né provato su telefono/pianola; a scheda in secondo piano i timer del browser rallentano (setInterval ≥ 1 s): i click già programmati (0,3 s) finiscono e poi c'è un vuoto finché la scheda non torna in primo piano
const mf = { on: false, seq: 0, timer: 0, st: null, bus: null, oscs: [], queue: [], raf: 0, shown: -1, taps: [] };
const MF_AHEAD = 0.3, MF_TICK_MS = 50;
function mfBeats() { return T.cleanMetroBeats($('mfbeats').value); }
function mfBpm() { return T.cleanMetroBpm($('mfbpm').value); }
function mfBuildDots() {
  const n = mfBeats(), box = $('mfdots');
  box.innerHTML = '';
  for (let i = 0; i < n; i++) { const d = document.createElement('span'); d.className = 'mfdot' + (i === 0 ? ' first' : ''); box.appendChild(d); }
  mf.shown = -1;
}
function mfShow(beat) {
  if (beat === mf.shown) return;
  mf.shown = beat;
  [...$('mfdots').children].forEach((d, i) => d.classList.toggle('on', i === beat));
}
function mfFrame() {
  if (!mf.on) return;
  const now = performance.now();
  let hit = null;
  while (mf.queue.length && mf.queue[0].ms <= now) hit = mf.queue.shift();
  if (hit) mfShow(hit.beat);
  mf.raf = requestAnimationFrame(mfFrame);
}
function mfTick() {
  if (!mf.on || !audio) return;
  const r = T.metroTicks(mf.st, audio.currentTime, MF_AHEAD, mfBpm(), mfBeats());
  mf.st = r.state;
  const ts = audio.getOutputTimestamp ? audio.getOutputTimestamp() : null, lat = (audio.outputLatency || audio.baseLatency || 0) * 1000, p0 = performance.now();
  r.clicks.forEach((c) => {
    const o = tone(c.accent ? 1500 : 1000, c.when, 0.04, 0.3, 'square', mf.bus);
    mf.oscs.push(o);
    o.onended = () => { const i = mf.oscs.indexOf(o); if (i >= 0) mf.oscs.splice(i, 1); };
    const heard = T.audibleMs(c.when, ts);
    mf.queue.push({ ms: heard !== null ? heard : p0 + (c.when - audio.currentTime) * 1000 + lat, beat: c.beat });
  });
}
function mfStop(msg) {
  mf.seq++;
  mf.on = false;
  clearInterval(mf.timer); cancelAnimationFrame(mf.raf);
  mf.oscs.forEach((o) => { try { o.stop(); } catch (e) { console.warn('[AUDIO] click già fermo', e.message); } });
  mf.oscs = []; mf.queue = [];
  if (mf.bus) { mf.bus.disconnect(); mf.bus = null; }
  mfShow(-1);
  $('mfgo').textContent = 'Avvia il metronomo'; $('mfgo').setAttribute('aria-pressed', 'false');
  syncButtons();
  if (msg) $('mfmsg').textContent = msg;
}
async function mfStart() {
  const seq = ++mf.seq;
  $('mfbpm').value = mfBpm();
  $('mfmsg').textContent = 'Attivo l\'audio…';
  const ctx = await audioReady();
  if (seq !== mf.seq) return;
  if (!ctx) { $('mfmsg').textContent = 'L\'audio del computer non si attiva (bloccato dal browser o dispositivo occupato): riprova.'; return; }
  if (running) { $('mfmsg').textContent = 'Una prova è in corso: ferma la prova per usare il metronomo libero.'; return; }
  await audioSettled(ctx);
  if (seq !== mf.seq) return;
  mf.bus = ctx.createGain(); mf.bus.connect(ctx.destination);
  mf.st = T.metroStart(ctx.currentTime + 0.1);
  mf.on = true; mf.queue = []; mf.shown = -1;
  $('mfgo').textContent = 'Ferma il metronomo'; $('mfgo').setAttribute('aria-pressed', 'true');
  syncButtons();
  mfTick();
  mf.timer = setInterval(mfTick, MF_TICK_MS);
  mf.raf = requestAnimationFrame(mfFrame);
  $('mfmsg').textContent = `In corso: ${mfBpm()} BPM, ${mfBeats()} battiti per battuta.`;
  log(`Metronomo libero: ${mfBpm()} BPM, ${mfBeats()} battiti per battuta`);
}
$('mfgo').onclick = () => { if (mf.on) mfStop('Fermo. Premi «Avvia il metronomo» per ripartire.'); else mfStart(); };
for (let i = T.METRO.beatsMin; i <= T.METRO.beatsMax; i++) $('mfbeats').add(new Option(String(i), String(i)));
$('mfbeats').value = String(T.METRO.beatsDefault);
$('mfbeats').onchange = () => { mfBuildDots(); if (mf.on) $('mfmsg').textContent = `In corso: ${mfBpm()} BPM, ${mfBeats()} battiti per battuta.`; };
$('mfbpm').onchange = () => { $('mfbpm').value = mfBpm(); if (mf.on) $('mfmsg').textContent = `In corso: ${mfBpm()} BPM, ${mfBeats()} battiti per battuta.`; };
$('mftap').onclick = () => {
  const now = performance.now();
  mf.taps.push(now); mf.taps = mf.taps.slice(-T.METRO.tapMax);
  const bpm = T.tapTempo(mf.taps);
  if (bpm !== null) { $('mfbpm').value = bpm; saveSettings(); }
  $('mfmsg').textContent = bpm === null ? 'Continua a toccare a tempo…' : `Tempo toccato: ${bpm} BPM.`;
};
mfBuildDots();

