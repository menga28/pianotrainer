// ---------- Audio (metronomo e suono)
function ensureAudio() {
  if (!audio) {
    audio = new (window.AudioContext || window.webkitAudioContext)();
    audio.onstatechange = () => { if (audio.state !== 'running') audioStable = false; };
  }
  if (audio.state === 'suspended') audio.resume().catch((e) => console.warn('[AUDIO] resume rifiutato', e.message));
  return audio;
}
// Un AudioContext appena creato o ripreso parte «suspended» e il suo orologio (currentTime) resta fermo finché il dispositivo audio non si apre: programmare i toni prima di allora li fa suonare in ritardo o mai, mentre il conto a video corre. Per questo il tempo si programma solo a contesto «running».
async function audioReady(timeoutMs) {
  const ctx = ensureAudio();
  if (ctx.state === 'running') return ctx;
  const t0 = performance.now();
  if (!timeoutMs) timeoutMs = navigator.userActivation && navigator.userActivation.hasBeenActive ? 4000 : 1500;
  await Promise.race([ctx.resume().catch(() => {}), new Promise((r) => setTimeout(r, timeoutMs))]);
  console.log(`[TIMING] audio pronto ${Math.round(performance.now() - t0)} ms (stato ${ctx.state})`);
  return ctx.state === 'running' ? ctx : null;
}
// Dopo l'avvio del dispositivo outputLatency parte da 0 e sale (misurato in Chromium: 0 -> 240 ms in ~0,4 s): se `start` la legge prima, gli istanti della conta sono fissati con una latenza troppo bassa e «Via!», pallini e cursore anticipano il click di quasi la latenza intera (misurato: 232 ms alla prima prova). Qui si aspetta che il clock giri e la latenza smetta di salire (`T.latencySettled`); le prove successive, con il contesto già stabile, non aspettano.
//TODO: tempi e latenza stabile misurati solo con il dispositivo audio di Chromium headless; con altre uscite (Bluetooth, USB, Safari, Firefox) la rampa può essere diversa o assente: da provare con la pianola e le casse vere
async function audioSettled(ctx, maxMs = 2500) {
  if (audioStable) return;
  const t0 = performance.now(), samples = [];
  let ok = false;
  while (performance.now() - t0 < maxMs) {
    if (ctx.state !== 'running') break;
    if (ctx.currentTime > 0) samples.push({ t: performance.now(), lat: ctx.outputLatency });
    if (T.latencySettled(samples)) { ok = true; break; }
    await new Promise((r) => setTimeout(r, 25));
  }
  if (ctx.state === 'running') audioStable = true;
  console.log(`[TIMING] latenza audio stabile ${Math.round(performance.now() - t0)} ms (outputLatency ${ctx.outputLatency}${ok ? '' : ', non stabile: procedo comunque'})`);
}
function tone(freq, when, dur, gain, type, dest) {
  const o = audio.createOscillator(), g = audio.createGain();
  o.type = type; o.frequency.value = freq;
  g.gain.setValueAtTime(gain, when); g.gain.exponentialRampToValueAtTime(0.0001, when + dur);
  o.connect(g).connect(dest || audio.destination); o.start(when); o.stop(when + dur + 0.02);
  return o;
}
//TODO: lo stop dei click è verificato contando gli oscillatori fermati in Chromium headless, non all'orecchio con audio vero: provare cambio modalità, «Ferma» e interruttore con le casse
function stopClicks() {
  stopNotes();
  clickOscs.forEach((o) => { try { o.stop(); } catch (e) { console.warn('[AUDIO] oscillatore già fermo', e.message); } });
  clickOscs = [];
  if (clickBus) { clickBus.disconnect(); clickBus = null; }
}
// Pianoforte a campioni (vendor/piano, Salamander Grand Piano, CC BY 3.0): 30 MP3 (~2 MB) letti e decodificati la prima volta che servono (Ascolta, prova a tempo con «Il sito suona», «Suono nel browser»). Se un campione manca o non si decodifica, quella nota ripiega sul sintetizzatore (pianoSynth).
//TODO: caricamento e suono dei campioni provati solo in Chromium headless (30/30 decodificati, istanti programmati, picco del mix misurato con OfflineAudioContext), mai ascoltati con casse vere; un solo strato di dinamica (nessuna velocità), nessun pedale, rilascio fisso (setTargetAtTime 0,08 s); su connessione lenta o Safari/iOS i tempi di decodifica sono da misurare
// onset: secondi di silenzio all'inizio di ogni file (fino a 16 ms misurati), saltati all'avvio perché l'attacco cada sul click.
const piano = { state: 'idle', buffers: new Map(), onset: new Map(), promise: null };
function loadPiano() {
  if (piano.promise) return piano.promise;
  const ctx = ensureAudio(), t0 = performance.now();
  const files = [...new Set(Array.from({ length: 88 }, (_, i) => T.pianoSample(21 + i).file))];
  piano.state = 'loading';
  piano.promise = Promise.all(files.map(async (f) => {
    try {
      const r = await fetch(`vendor/piano/${f}.mp3`);
      if (!r.ok) throw new Error('risposta ' + r.status);
      const b = await ctx.decodeAudioData(await r.arrayBuffer()), d = b.getChannelData(0);
      let i = 0;
      while (i < d.length && Math.abs(d[i]) < 0.003) i++;
      piano.buffers.set(f, b); piano.onset.set(f, Math.min(0.05, i / b.sampleRate));
    } catch (e) { console.warn(`[AUDIO] campione ${f} non caricato: ${e.message}`); }
  })).then(() => {
    piano.state = piano.buffers.size ? 'ready' : 'failed';
    console.log(`[TIMING] pianoforte ${piano.buffers.size}/${files.length} campioni ${Math.round(performance.now() - t0)} ms`);
    if (!piano.buffers.size) { log('Pianoforte: nessun campione caricato, suona il sintetizzatore'); piano.promise = null; }
    return piano.buffers.size === files.length;
  });
  return piano.promise;
}
// Volume del sito (cursore «Volume del sito», in %): un nodo davanti a noteBus per le sole note programmate dal sito, regolabile anche mentre suonano; le note che suoni tu (`playNote`) vanno direttamente a noteBus.
const siteVolume = () => Number($('sitevol').value) / 100;
//TODO: cursore e nodo `siteBus` provati solo con `node --check` e il test di `siteVol`, non in un browser né all'orecchio (regolazione a suono in corso, picchi oltre il 100 %)
function noteDest(site) {
  if (!noteBus) { noteBus = audio.createGain(); noteBus.connect(audio.destination); }
  if (!site) return noteBus;
  if (!siteBus) { siteBus = audio.createGain(); siteBus.gain.value = siteVolume(); siteBus.connect(noteBus); }
  return siteBus;
}
// Una nota a `when` (secondi di contesto) lunga `dur` secondi e col volume `gain`: dal campione più vicino trasposto, tenuta fino a dur e poi smorzata; senza campione, dal sintetizzatore. `site` = nota del sito (segue il cursore del volume).
function pianoNote(midi, when, dur, gain, site) {
  const sm = T.pianoSample(midi), buf = piano.buffers.get(sm.file);
  if (!buf) { pianoSynth(midi, when, dur, gain, site); return; }
  const src = audio.createBufferSource(), g = audio.createGain();
  src.buffer = buf; src.playbackRate.value = sm.rate;
  g.gain.setValueAtTime(gain, when); g.gain.setTargetAtTime(0, when + dur, 0.08);
  src.connect(g).connect(noteDest(site)); src.start(when, piano.onset.get(sm.file) || 0); src.stop(when + dur + 0.6);
  noteOscs.push(src);
  src.onended = () => { const i = noteOscs.indexOf(src); if (i >= 0) noteOscs.splice(i, 1); g.disconnect(); };
}
// Ripiego senza campioni: triangolare più una sinusoide all'ottava, attacco rapido e caduta che continua per tutta la durata, poi un breve rilascio.
function pianoSynth(midi, when, dur, gain, site) {
  const f = 440 * 2 ** ((midi - 69) / 12), g = audio.createGain(), peak = gain * 0.15, tau = 0.9;
  g.gain.setValueAtTime(0.0001, when);
  g.gain.linearRampToValueAtTime(peak, when + 0.008);
  g.gain.exponentialRampToValueAtTime(Math.max(peak * Math.exp(-dur / tau), 0.0002), when + dur);
  g.gain.exponentialRampToValueAtTime(0.0001, when + dur + 0.12);
  g.connect(noteDest(site));
  [['triangle', f, 1], ['sine', f * 2, 0.35]].forEach(([type, freq, k], j) => {
    const o = audio.createOscillator(), v = audio.createGain();
    o.type = type; o.frequency.value = freq; v.gain.value = k;
    o.connect(v).connect(g); o.start(when); o.stop(when + dur + 0.15);
    noteOscs.push(o);
    o.onended = () => { const i = noteOscs.indexOf(o); if (i >= 0) noteOscs.splice(i, 1); if (j === 0) g.disconnect(); };
  });
}
function stopNotes() {
  noteOscs.forEach((o) => { try { o.stop(); } catch (e) { console.warn('[AUDIO] nota già ferma', e.message); } });
  noteOscs = [];
  if (siteBus) { siteBus.disconnect(); siteBus = null; }
  if (noteBus) { noteBus.disconnect(); noteBus = null; }
}
// Programma le note dello spartito sull'asse del metronomo: la nota che cade a fromBeat suona al battito k0 (dall'origine a0, in secondi di contesto). Solo le note nell'intervallo, per le mani scelte.
function scheduleNotes(hands, a0, beatMs, k0, fromBeat, toBeat, bpm) {
  const list = T.playbackSchedule(T.playbackPick(playNotes, hands), fromBeat, toBeat, k0), together = new Map();
  list.forEach((n) => together.set(n.k, (together.get(n.k) || 0) + 1));
  list.forEach((n) => pianoNote(n.midi, a0 + (n.k * beatMs) / 1000, T.noteSeconds(n.beats, bpm), T.noteGain(together.get(n.k)), true));
}
function applyMetro() { if (clickBus) clickBus.gain.value = $('metro').checked ? 1 : 0; }
function playNote(midi) {
  ensureAudio();
  if (piano.state === 'idle') loadPiano();
  if (piano.state === 'ready') pianoNote(midi, audio.currentTime, 0.8, T.NOTE_GAIN_MAX);
  else tone(440 * 2 ** ((midi - 69) / 12), audio.currentTime, 0.6, 0.25, 'triangle');
}
$('sound').addEventListener('change', () => { if ($('sound').checked) loadPiano(); });

