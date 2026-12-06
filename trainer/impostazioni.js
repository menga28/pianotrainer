// Metronomo libero e impostazioni salvate nel browser.
// Parte di trainer.js (logica pura, nessun accesso a DOM, MIDI o audio): legge i nomi delle parti da cui dipende e ne espone altri in `api` (pubblici, tutti in T) e `shared` (solo per le altre parti).
(function (factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./sessioni.js'), require('./tastiera.js'), require('./progressi.js'));
  else { const P = (window.TrainerParts = window.TrainerParts || {}); P['impostazioni'] = factory(P['sessioni'], P['tastiera'], P['progressi']); }
})(function (sessioni, tastiera, progressi) {
  'use strict';

  const { HANDS } = { ...sessioni.api, ...sessioni.shared };
  const { KEYBOARD_SIZES } = { ...tastiera.api, ...tastiera.shared };
  const { WEEK_GOAL_LIMITS, isInt } = { ...progressi.api, ...progressi.shared };

  // ---------- Metronomo libero (sezione «Metronomo» delle Impostazioni): click a BPM e battiti per battuta scelti da chi suona, senza spartito.
  const METRO = { bpmMin: 20, bpmMax: 300, bpmDefault: 60, beatsMin: 1, beatsMax: 12, beatsDefault: 4, tapMax: 5, tapGapMs: 2000 };
  const clampInt = (v, lo, hi, dflt) => { const x = typeof v === 'string' && v.trim() === '' ? NaN : Number(v); return Number.isFinite(x) ? Math.min(hi, Math.max(lo, Math.round(x))) : dflt; };
  const cleanMetroBpm = (v) => clampInt(v, METRO.bpmMin, METRO.bpmMax, METRO.bpmDefault);
  const cleanMetroBeats = (v) => clampInt(v, METRO.beatsMin, METRO.beatsMax, METRO.beatsDefault);
  // Calendario dei click: `st` = { next: istante (s) del prossimo click, n: numero progressivo }; restituisce i click con when < now + ahead e il nuovo stato (st non cambia). BPM e battiti si leggono a ogni click, quindi un cambio vale dal successivo; se l'orologio è andato avanti senza programmare (scheda in secondo piano) si riparte da now, senza raffiche arretrate, e la numerazione continua.
  const metroStart = (now) => ({ next: now, n: 0 });
  function metroTicks(st, now, ahead, bpm, beats) {
    const gap = 60 / cleanMetroBpm(bpm), per = cleanMetroBeats(beats), clicks = [];
    let next = Math.max(st.next, now), n = st.n;
    while (next < now + ahead) {
      clicks.push({ when: next, n, beat: n % per, accent: n % per === 0 });
      next += gap; n++;
    }
    return { clicks, state: { next, n } };
  }
  // Tocco del tempo: tempi dei tocchi in ms; conta la serie in corso (pause > tapGapMs la azzerano), al massimo gli ultimi tapMax tocchi; null finché non ce ne sono due.
  function tapTempo(times) {
    let from = 0;
    for (let i = 1; i < times.length; i++) if (times[i] - times[i - 1] > METRO.tapGapMs) from = i;
    const t = times.slice(from).slice(-METRO.tapMax);
    if (t.length < 2) return null;
    return cleanMetroBpm(60000 / ((t[t.length - 1] - t[0]) / (t.length - 1)));
  }

  // Volume delle note suonate dal sito («Ascolta» e «Il sito suona»), in percentuale: 100 = il livello calcolato da `noteGain`, oltre si amplifica (il picco del mix a 100 è 0,56-0,67, c'è margine).
  const SITE_VOL = { min: 0, max: 150, dflt: 100 };

  // Impostazioni salvate nel browser (testo JSON): si tiene solo ciò che è valido e nei limiti, il resto si scarta.
  function sanitizeSettings(raw) {
    let o;
    try { o = JSON.parse(raw); } catch (e) { return {}; }
    if (!o || typeof o !== 'object' || Array.isArray(o)) return {};
    const out = {};
    const inRange = (v, lo, hi) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
    if (typeof o.exercise === 'string' && o.exercise) out.exercise = o.exercise;
    if (o.mode === 'wait' || o.mode === 'timed') out.mode = o.mode;
    if (inRange(o.bpm, 40, 160)) out.bpm = o.bpm;
    if (inRange(o.tol, 30, 250)) out.tol = o.tol;
    if (isInt(o.hold, 0, 100)) out.hold = o.hold;
    if (inRange(o.calib, -1000, 1000)) out.calib = o.calib;
    if (inRange(o.count, 1, 8) && Number.isInteger(o.count)) out.count = o.count;
    if (['none', 'all', 'right', 'left'].includes(o.plays)) out.plays = o.plays;
    if (HANDS.includes(o.hands)) out.hands = o.hands;
    if (isInt(o.siteVol, SITE_VOL.min, SITE_VOL.max)) out.siteVol = o.siteVol;
    ['metro', 'sound', 'guide'].forEach((k) => { if (typeof o[k] === 'boolean') out[k] = o[k]; });
    if (KEYBOARD_SIZES.includes(o.keys)) out.keys = o.keys;
    if (typeof o.topic === 'string' && o.topic && o.topic.length <= 40) out.topic = o.topic;
    if (['pratica', 'teoria', 'ripasso', 'calendario', 'guida'].includes(o.tab)) out.tab = o.tab;
    // intervallo di battute (da 1), «Ripeti» con il suo respiro in battiti e la modalità informazioni; la fine prima dell'inizio si scarta
    if (isInt(o.fromBar, 1, 999)) out.fromBar = o.fromBar;
    if (isInt(o.toBar, 1, 999) && !(out.fromBar !== undefined && o.toBar < out.fromBar)) out.toBar = o.toBar;
    if (isInt(o.loopGap, 0, 4)) out.loopGap = o.loopGap;
    if (isInt(o.autoPct, 1, 100)) out.autoPct = o.autoPct;
    ['loop', 'info', 'weak', 'autoRestart', 'autoStart'].forEach((k) => { if (typeof o[k] === 'boolean') out[k] = o[k]; });
    if (['treble', 'bass', 'both'].includes(o.readClef)) out.readClef = o.readClef;
    if (['staff', 'wide'].includes(o.readRange)) out.readRange = o.readRange;
    if ([8, 16, 24, 32].includes(o.readCount)) out.readCount = o.readCount;
    ['readAcc', 'readAdapt'].forEach((k) => { if (typeof o[k] === 'boolean') out[k] = o[k]; });
    if (isInt(o.metroBpm, METRO.bpmMin, METRO.bpmMax)) out.metroBpm = o.metroBpm;
    if (isInt(o.metroBeats, METRO.beatsMin, METRO.beatsMax)) out.metroBeats = o.metroBeats;
    if (isInt(o.goalRuns, ...WEEK_GOAL_LIMITS.runs)) out.goalRuns = o.goalRuns;
    if (isInt(o.goalPercent, ...WEEK_GOAL_LIMITS.minPercent)) out.goalPercent = o.goalPercent;
    if (o.open && typeof o.open === 'object' && !Array.isArray(o.open)) {
      out.open = {};
      Object.keys(o.open).forEach((k) => { if (typeof o.open[k] === 'boolean') out.open[k] = o.open[k]; });
    }
    return out;
  }

  return {
    api: { sanitizeSettings, SITE_VOL, METRO, cleanMetroBpm, cleanMetroBeats, metroStart, metroTicks, tapTempo },
    shared: {  },
  };
});
