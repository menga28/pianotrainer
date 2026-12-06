// ---------- Avvio e fine
function syncButtons() {
  $('go').textContent = running && !listenRun ? 'Ricomincia' : 'Inizia';
  $('listen').textContent = listenRun ? 'Riascolta' : 'Ascolta';
  $('stop').disabled = !running;
  $('hudstop').hidden = !running;
  $('mfgo').disabled = running && !mf.on;
}
function showCount(txt, via) {
  const el = $('countdown');
  if (txt === countShown) return;
  countShown = txt;
  el.hidden = !txt; el.textContent = txt; el.classList.toggle('via', !!via);
}

// Aspetta i campioni del pianoforte (la prima volta ~0,5 s) dicendolo in pagina; se non arrivano si va avanti con il sintetizzatore.
async function waitPiano() {
  if (piano.state === 'ready') return;
  setStatus('Carico il suono del pianoforte…');
  await loadPiano();
  if (piano.state === 'failed') setStatus('Il pianoforte non si è caricato: suono il sintetizzatore.');
}
// Origine del tempo di una prova a tempo o di un ascolto: a0 = istante di contesto del primo click (0,15 s avanti), firstClickMs = lo stesso istante udibile in performance.now() (dalla misura di getOutputTimestamp, o da currentTime letto ora più la latenza dichiarata), più la calibrazione.
function audioClock(calibMs) {
  const ctx = audio, lead = 0.15, outLat = (ctx.outputLatency || ctx.baseLatency || 0) * 1000, p0 = performance.now(), a0 = ctx.currentTime + lead;
  const heard = T.audibleMs(a0, ctx.getOutputTimestamp ? ctx.getOutputTimestamp() : null);
  return { ctx, outLat, a0, heard, firstClickMs: (heard !== null ? heard : p0 + lead * 1000 + outLat) + calibMs };
}
// Conta e click di un solo giro (senza ripetizione): countBeats battiti di conta, poi un click per battito dell'intervallo, con il «Via!» sul primo.
function scheduleClicks(a0, beatMs, countBeats, fromBeat, toBeat) {
  for (let k = 0; k < countBeats + Math.ceil(toBeat - fromBeat); k++) {
    const when = a0 + (k * beatMs) / 1000, cue = T.countInCue(k, countBeats);
    // La conta e il «Via!» suonano anche a metronomo spento (vanno dritti a destination, non passano da clickBus): servono a chi non guarda il numero. Decisione dell'utente del 2026-12-05: devono esserci sempre.
    if (cue) clickOscs.push(tone(cue.freq, when, cue.dur, 0.35, 'sine'));
    if (k < countBeats) continue;
    const accent = T.beatInBar(fromBeat + k - countBeats, ex.beatsPerBar) === 0;
    clickOscs.push(tone(accent ? 1500 : 1000, when, 0.04, 0.3, 'square', clickBus));
  }
}

// Riavvio automatico («Riparti da capo» + «Percentuale da raggiungere», nel pannello dei controlli): appena gli errori fatti rendono impossibile arrivare alla percentuale (T.cannotReach: le note ancora da suonare valgono il massimo), la prova ricomincia da capo da sola. Il tentativo scartato non entra in record, storico e grafico, ma si salva nell'archivio come prova «scartata» (saveDiscard, come una prova fermata a metà): serve alle statistiche per nota e per battuta, che altrimenti vedrebbero solo i giri andati bene.
// Con «Ripeti» vale per il giro in corso, i giri già chiusi restano nell'elenco (loopRun.discarded conta gli scartati): in «Aspetta» il giro riparte subito (stesso numero di giro); a tempo riparte l'orologio con una nuova conta (start() con keepLaps: elenco e scartati si tengono, loopRun.base fa continuare la numerazione).
//TODO: non provato in un browser né con la pianola; il salvataggio dei tentativi scartati (saveDiscard) è provato solo nella logica (T.hasPlay, T.playedGrade), non in pagina
let attemptNo = 1, keepAttempt = false, restartWhy = '', keepLaps = null;
const autoPct = () => Math.min(100, Math.max(1, Math.round(Number($('autopct').value)) || 100));
function autoRestartOn() { return $('autorestart').checked; }
function syncAutoRestart() { $('autobox').hidden = !$('autorestart').checked; }
function showAttempt() {
  const el = $('tentbadge');
  el.hidden = !(running && session !== undefined && autoRestartOn());
  if (el.hidden) return;
  const v = loopRun ? lapNo() : attemptNo;
  const sub = loopRun ? `scartati ${loopRun.discarded} · obiettivo ${autoPct()}%` : `obiettivo ${autoPct()}%`;
  el.innerHTML = `<small>${loopRun ? 'Giro' : 'Tentativo'}</small><b>${v}</b><small>${sub}</small>`;
}
// Salva il tentativo interrotto (why: 'auto' = riavvio automatico, 'stop' = Ferma/Ricomincia/cambio di prova) se hai giocato qualcosa (T.hasPlay). Si chiama prima di toccare sessione e registro; una sessione si salva una volta sola
// (il riavvio automatico chiama start(), che chiama stop()). Un giro di Ripeti già registrato, la conta e l'Ascolta non contano.
function saveDiscard(why) {
  if (!running || !session || listenRun || session.discardSaved || (loopRun && loopRun.recorded) || !T.hasPlay(session)) return;
  session.discardSaved = true;
  const g = T.playedGrade(session, mode), s = T.summary(session);
  log(`Tentativo scartato (${why === 'auto' ? 'riavvio automatico' : 'fermato o ricominciato'}): ${s.total - s.pending} note giocate su ${s.total}, ${g.percent}% sulle note giocate`);
  saveRun(g, new Date().toISOString(), why);
}
function restartNote() { const n = restartWhy ? restartWhy + ' ' : ''; restartWhy = ''; return n; }
// Chiamata a ogni nota, rilascio e fotogramma: se la percentuale non si può più raggiungere riparte e ritorna true (chi chiama deve smettere di toccare la sessione; con «Ripeti» ritorna 'lap': la ripetizione continua, lo schermo è già aggiornato).
function autoRestartCheck() {
  if (!running || !session || listenRun || !autoRestartOn()) return false;
  const L = loopRun;
  if (L && L.recorded) return false;
  const pct = autoPct();
  if (!T.cannotReach(session, mode, pct)) return false;
  saveDiscard('auto');
  const best = T.bestPercent(session, mode);
  if (L) {
    L.discarded++;
    log(`Riavvio automatico: giro ${lapNo()} scartato, massimo raggiungibile ${best}% < ${pct}% (scartati ${L.discarded})`);
    if (mode === 'wait') {
      resetLapDetail();
      session = new T.WaitSession(targets, { fromBeat: fromBeatNow(), toBeat: toBeatNow(), hands: session.hands });
      setStatus(`Con gli errori fatti arrivi al massimo al ${best}%, meno del ${pct}%: il giro ${lapNo()} riparte. Suona ${focusLabel(session)}`);
    } else {
      keepLaps = { discarded: L.discarded }; keepAttempt = true;
      restartWhy = `Con gli errori fatti arrivi al massimo al ${best}%, meno del ${pct}%: giro scartato, riparto con la conta.`;
      start();
      return true;
    }
    showAttempt(); renderLaps(); renderScore();
    return 'lap';
  }
  attemptNo++; keepAttempt = true;
  restartWhy = `Con gli errori fatti arrivi al massimo al ${best}%, meno del ${pct}%: ricomincio.`;
  log(`Riavvio automatico: massimo raggiungibile ${best}% < ${pct}% (tentativo ${attemptNo})`);
  start();
  return true;
}

//TODO: conta alla rovescia, suoni della conta, «Via!» e ripartenza da una battuta verificati solo in Chromium headless con tasti sintetici (suoni contati, non ascoltati): da provare con audio, pianola e touch veri
async function start() {
  blockedStart = false;
  if (mf.on) mfStop();
  stop();
  const seq = ++startSeq;
  if (keepAttempt) keepAttempt = false; else { attemptNo = 1; restartWhy = ''; }
  mode = $('mode').value;
  const tolMs = Number($('tol').value), holdFraction = Number($('hold').value) / 100, fromBeat = fromBeatNow(), toBeat = toBeatNow(), loopOn = $('loop').checked;
  if (!T.firstGroup(targets, fromBeat, toBeat, handsNow()).length) { setStatus(`${fromBar === toBar ? 'Nella battuta ' + fromBar : 'Dalla battuta ' + fromBar + ' alla ' + toBar} non ci sono note da suonare: scegli un'altra battuta.`); return; }
  $('chips').innerHTML = '';
  const keep = loopOn ? keepLaps : null; keepLaps = null;
  if (!keep) resetLaps();
  const loopGap = Math.min(4, Math.max(0, Math.floor(Number($('loopgap').value)) || 0));
  loopRun = loopOn ? { lap: 0, recorded: false, p: null, a0: 0, scheduled: 0, bpm: Number($('bpm').value), tolMs, holdFraction, gap: loopGap, discarded: keep ? keep.discarded : 0, base: keep ? lapList.length : 0 } : null;
  renderLaps();
  running = true;
  runEvents = []; runLog = []; runT0 = performance.now(); runOutLat = null; runCalibMs = Number($('calib').value) || 0; collectLog = true;
  log(`Avvio: ${ex.name}, ${mode === 'timed' ? 'a tempo ' + Number($('bpm').value) + ' BPM, tolleranza ±' + tolMs + ' ms, nota tenuta ' + Math.round(holdFraction * 100) + ' %, calibrazione ' + Number($('calib').value) + ' ms, conta ' + $('countn').value : 'aspetta'}, dalla battuta ${fromBar} alla ${toBar}${loopOn ? ', in ripetizione (respiro ' + loopGap + ' battiti)' : ''}, metronomo ${$('metro').checked ? 'sì' : 'no'}, suono nel browser ${$('sound').checked ? 'sì' : 'no'}`);
  syncButtons();
  showAttempt();
  showBeats(mode === 'timed');
  if (mode === 'timed') {
    setStatus('Attivo l\'audio…');
    const ctx = await audioReady();
    if (seq !== startSeq) return;
    if (!ctx) {
      stop();
      const gesto = navigator.userActivation && navigator.userActivation.hasBeenActive;
      blockedStart = gesto ? false : 'start';
      setStatus(gesto ? 'L\'audio del computer non si attiva (dispositivo lento o occupato): riprova tra un attimo.' : 'Audio bloccato dal browser: clicca sulla pagina o premi un tasto del PC, la prova riparte da sola.');
      log(`Audio non attivo (stato ${audio.state}, gesto sulla pagina: ${gesto ? 'sì' : 'no'})`);
      return;
    }
    if ($('plays').value !== 'none') { await waitPiano(); if (seq !== startSeq) return; }
    await audioSettled(ctx);
    if (seq !== startSeq) return;
  }
  if (mode === 'wait') {
    session = new T.WaitSession(targets, { fromBeat, toBeat, hands: handsNow() });
    setStatus(restartNote() + (loopOn ? `Giro 1: suona ${focusLabel(session)}` : `Suona ${focusLabel(session)}`));
  } else {
    const bpm = Number($('bpm').value), beatMs = 60000 / bpm;
    const countBeats = Math.min(8, Math.max(1, Math.floor(Number($('countn').value)) || 4));
    const { ctx, outLat, a0, heard, firstClickMs } = audioClock(Number($('calib').value));
    runOutLat = outLat;
    log(`Audio: stato ${ctx.state}, latenza di uscita ${outLat.toFixed(1)} ms (outputLatency ${ctx.outputLatency}, baseLatency ${ctx.baseLatency}), ${ctx.sampleRate} Hz`);
    clickBus = ctx.createGain(); clickBus.connect(ctx.destination); applyMetro();
    log(`Primo click udibile tra ${Math.round(firstClickMs - Number($('calib').value) - performance.now())} ms (${heard !== null ? 'getOutputTimestamp' : 'currentTime + latenza'})`);
    if (loopRun) {
      loopRun.p = { firstMs: firstClickMs, beatMs, countBeats, gapBeats: loopGap, fromBeat, toBeat }; loopRun.a0 = a0;
      scheduleLapClicks(0); scheduleLapClicks(1); loopRun.scheduled = 1;
    } else {
      scheduleClicks(a0, beatMs, countBeats, fromBeat, toBeat);
      scheduleNotes($('plays').value, a0, beatMs, countBeats, fromBeat, toBeat, bpm);
    }
    countIn = { firstClickMs: firstClickMs - runCalibMs, beatMs, countBeats };
    session = new T.TimedSession(targets, { bpm, startMs: firstClickMs + countBeats * beatMs - fromBeat * beatMs, tolMs, holdFraction, fromBeat, toBeat, hands: handsNow() });
    setStatus(`${restartNote()}${loopOn ? `Giro ${lapNo()}: conta` : 'Conta'}… al «Via!» suona ${startLabel()}`);
    showCount(String(countBeats));
  }
  showBest(); // dopo aver creato la sessione: serve la sua mano e il suo intervallo
  renderScore();
  requestAnimationFrame(loop);
}

// «Ascolta»: il sito suona lo spartito (stesso BPM, conta e intervallo della prova a tempo, mani scelte in «Mani da suonare»: listenRun.pick) senza valutare né salvare nulla; cursore, pallini e guida sulla tastiera seguono il suono e si può suonarci sopra (le note suonate non contano). Con «Ripeti» ricomincia da solo a ogni giro (stessi tempi della prova: T.lapTiming, respiro compreso) finché non si ferma; ignora la Calibrazione.
//TODO: «Ascolta» (anche in ripetizione) verificato solo in Chromium headless (istanti programmati, note contate, nessun errore in console): mai ascoltato con casse vere, né provato con la pianola
async function listen() {
  blockedStart = false;
  if (mf.on) mfStop();
  stop();
  const seq = ++startSeq;
  const fromBeat = fromBeatNow(), toBeat = toBeatNow(), bpm = Number($('bpm').value), loopOn = $('loop').checked;
  const pick = handsNow() === 'both' ? 'all' : handsNow();
  if (!T.firstGroup(targets, fromBeat, toBeat, handsNow()).length) { setStatus(`${fromBar === toBar ? 'Nella battuta ' + fromBar : 'Dalla battuta ' + fromBar + ' alla ' + toBar} non ci sono note da suonare: scegli un'altra battuta.`); return; }
  if (!(bpm >= 20 && bpm <= 300)) { setStatus('BPM non valido: scrivi un numero tra 40 e 160.'); return; }
  $('chips').innerHTML = '';
  running = true; listenRun = { pending: true };
  syncButtons();
  showBeats(true);
  setStatus('Attivo l\'audio…');
  const ctx = await audioReady();
  if (seq !== startSeq) return;
  if (!ctx) {
    stop();
    const gesto = navigator.userActivation && navigator.userActivation.hasBeenActive;
    blockedStart = gesto ? false : 'listen';
    setStatus(gesto ? 'L\'audio del computer non si attiva (dispositivo lento o occupato): riprova tra un attimo.' : 'Audio bloccato dal browser: clicca sulla pagina o premi un tasto del PC, l\'ascolto riparte da solo.');
    return;
  }
  await waitPiano(); if (seq !== startSeq) return;
  await audioSettled(ctx);
  if (seq !== startSeq) return;
  const beatMs = 60000 / bpm, countBeats = Math.min(8, Math.max(1, Math.floor(Number($('countn').value)) || 4));
  const { a0, firstClickMs } = audioClock(0);
  clickBus = ctx.createGain(); clickBus.connect(ctx.destination); applyMetro();
  const loopGap = Math.min(4, Math.max(0, Math.floor(Number($('loopgap').value)) || 0));
  listenRun = { firstClickMs, startMs: firstClickMs + countBeats * beatMs - fromBeat * beatMs, endMs: firstClickMs + (countBeats + toBeat - fromBeat) * beatMs, beatMs, countBeats, fromBeat, toBeat, pick, p: null };
  if (loopOn) {
    Object.assign(listenRun, { p: { firstMs: firstClickMs, beatMs, countBeats, gapBeats: loopGap, fromBeat, toBeat }, a0, bpm, lap: 0, scheduled: 0 });
    scheduleLapClicks(0, listenRun, pick); scheduleLapClicks(1, listenRun, pick); listenRun.scheduled = 1;
  } else {
    scheduleClicks(a0, beatMs, countBeats, fromBeat, toBeat);
    scheduleNotes(pick, a0, beatMs, countBeats, fromBeat, toBeat, bpm);
  }
  countIn = { firstClickMs, beatMs, countBeats };
  log(`Ascolto: ${ex.name}, ${bpm} BPM, dalla battuta ${fromBar} alla ${toBar}${loopOn ? ', in ripetizione (respiro ' + loopGap + ' battiti)' : ''}, conta ${countBeats}, metronomo ${$('metro').checked ? 'sì' : 'no'}`);
  setStatus(`Ascolto${loopOn ? ' in ripetizione' : ''}: dopo la conta suona ${ex.name}. Puoi suonarci sopra, non ti valuto.`);
  showCount(String(countBeats));
  requestAnimationFrame(listenLoop);
}
// A ogni fotogramma dell'ascolto: conta e «Via!», note che suonano (colorate sullo spartito e illuminate sulla tastiera), cursore; alla fine dell'intervallo si ferma da solo, a meno che «Ripeti» sia acceso: allora comincia il giro dopo (con il respiro) e così via.
function listenLoop() {
  const L = listenRun;
  if (!running || !L || L.pending) return;
  const now = performance.now();
  if (L.p && $('loop').checked) {
    const lap = T.lapAt(now, L.p);
    if (lap > L.lap) {
      const t = T.lapTiming(lap, L.p);
      L.lap = lap; L.startMs = t.startMs; L.endMs = t.endMs;
      countIn = L.p.gapBeats > 0 ? { firstClickMs: t.cueFirstMs, beatMs: L.p.beatMs, countBeats: L.p.gapBeats } : null;
      for (let k = L.scheduled + 1; k <= lap + 2; k++) scheduleLapClicks(k, L, L.pick);
      L.scheduled = Math.max(L.scheduled, lap + 2);
      listenKey = ''; renderScore();
    }
  } else if (now >= L.endMs) { endListen(); return; }
  if (countIn) {
    const n = T.countdownAt(now, countIn.firstClickMs, countIn.beatMs, countIn.countBeats);
    if (n > 0) showCount(String(n));
    else if (now < countIn.firstClickMs + countIn.countBeats * countIn.beatMs + 700) showCount('Via!', true);
    else { countIn = null; showCount(''); }
  }
  const beat = T.beatAt(now, L.startMs, L.beatMs), key = beat < L.fromBeat ? '' : T.playingTargets(targets, beat).filter((i) => T.inHands(targets[i], L.pick === 'all' ? 'both' : L.pick)).join(',');
  if (key !== listenKey) { listenKey = key; renderScore(); } else placePlayhead(now);
  updateGuide(now);
  requestAnimationFrame(listenLoop);
}
function endListen() {
  stop();
  renderScore();
  setStatus('Ascolto finito. Ora provaci tu: «Inizia».');
}

function stop() {
  saveDiscard('stop');
  startSeq++; collectLog = false; followRow = null;
  running = false; session = null; countIn = null; loopRun = null; listenRun = null; listenKey = '';
  $('result').hidden = true;
  showLapBadge(); showBest(); $('tentbadge').hidden = true;
  stopClicks();
  showBeats(false);
  showCount('');
  syncButtons();
  renderLaps();
}

function finish() {
  running = false; countIn = null;
  stopClicks();
  showBeats(false);
  showCount('');
  syncButtons();
  const s = T.summary(session);
  const text = summaryText(s, mode);
  setStatus(text);
  const g = T.grade(s, mode);
  log(`Fine prova: ${text} Punteggio ${g.percent}%, ${g.stars} ${g.stars === 1 ? 'stella' : 'stelle'}`);
  const at = new Date().toISOString();
  const rec = recordRun(s, g, at);
  saveLocalProgress(); updateScoreLabels();
  saveRun(g, at);
  collectLog = false;
  showResult(g, rec);
  renderScore(); renderChips();
}

