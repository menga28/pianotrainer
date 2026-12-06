// ---------- Ripeti: giri su un intervallo di battute
// Ogni giro è una sessione nuova (colori e punteggio da zero). Aspetta: il giro dopo parte appena finito quello prima. A tempo: i giri seguono l'orologio (T.lapTiming): conta all'inizio, poi un respiro di `Respiro` battiti (mini-conta, 0 = nessuno) tra un giro e l'altro; i click dei giri si programmano due giri avanti.
// Decisione: un giro che copre tutto il brano è una prova intera (record, storico, archivio: recordLap); un giro su un intervallo è una prova parziale: solo archivio (alimenta la mappa per battuta e «Dove sbagli di più»), mai record né storico. Il punteggio dei giri si vede anche qui (lapList) finché non riparte un'altra ripetizione.
//TODO: i badge del #hud (#lapbadge ultimo giro, #bestbadge massimo: showBest) non sono provati in un browser (comando di verifica negato); giri su tutto il brano verificati in «Aspetta» in Chromium headless (a tempo in ripetizione no); ogni giro su poche battute è una prova nell'archivio e nel server (un loop lungo ne produce centinaia: l'elenco «Prove» le mostra tutte, senza segno di «parziale» né filtro; cleanRunDetail non conosce toBeat)
function scheduleLapClicks(n, L = loopRun, hands = $('plays').value) {
  T.lapClicks(n, L.p, ex.beatsPerBar).forEach((c) => {
    const when = L.a0 + (c.k * L.p.beatMs) / 1000;
    const o = c.kind === 'click' ? tone(c.accent ? 1500 : 1000, when, 0.04, 0.3, 'square', clickBus) : tone(c.freq, when, c.dur, 0.35, 'sine');
    clickOscs.push(o);
    o.onended = () => { const i = clickOscs.indexOf(o); if (i >= 0) clickOscs.splice(i, 1); };
  });
  const t = T.lapTiming(n, L.p);
  scheduleNotes(hands, L.a0, L.p.beatMs, (t.goMs - L.p.firstMs) / L.p.beatMs, L.p.fromBeat, L.p.toBeat, L.bpm);
}
// Numero (da 1) del giro in corso: `base` sono i giri già chiusi prima di un riavvio automatico a tempo, che riparte da zero l'orologio ma non l'elenco.
const lapNo = (L = loopRun) => L.base + L.lap + 1;
function resetLaps() { lapList = []; renderLaps(); }
function renderLaps() {
  const box = $('laps');
  box.hidden = !lapList.length && !loopRun;
  if (box.hidden) { box.textContent = ''; return; }
  const s = T.loopSummary(lapList.map((l) => l.percent)), now = loopRun ? `Giro in corso: ${lapNo()}` : '';
  box.innerHTML = `<div class="lapsum">${[now, s.laps ? `giri finiti: ${s.laps} · ultimo ${s.last}% · migliore ${s.best}% · media ${s.mean}%` : 'nessun giro ancora finito'].filter(Boolean).join(' · ')}</div><ol>`
    + lapList.slice(-12).map((l) => `<li${l.percent === s.best ? ' class="best"' : ''}>Giro ${l.n}: ${l.percent}% ${'★'.repeat(l.stars)}${'☆'.repeat(3 - l.stars)}</li>`).join('') + '</ol>';
}
// Chiude il punteggio del giro in corso (sessione finita o scaduta).
function recordLap() {
  const L = loopRun, s = T.summary(session), g = T.grade(s, mode), n = lapNo(L);
  L.recorded = true;
  lapList.push({ n, percent: g.percent, stars: g.stars });
  const full = coversWholeScore();
  log(`Giro ${n}: ${summaryText(s, mode)} Punteggio ${g.percent}%, ${g.stars} ${g.stars === 1 ? 'stella' : 'stelle'} (${full ? 'registrato come prova intera' : 'registrato come prova parziale'})`);
  let note;
  const at = new Date().toISOString();
  if (full) {
    note = `Giro ${n} di ripetizione: ${recordRun(s, g, at)}`;
    saveLocalProgress(); updateScoreLabels();
  } else note = `Giro ${n} su un intervallo: non entra nei record, ma conta nella mappa per battuta.`;
  if (s.total) saveRun(g, at);
  showResult(g, note);
  showLapBadge(n, g);
  renderLaps(); renderChips();
  reviewLap(g);
}
// Massimo già ottenuto per questo spartito, mano e (a tempo) BPM, fisso nel #hud mentre suoni: serve da bersaglio. Conta solo lo storico (prove intere): con un intervallo scelto non si mostra, perché non è confrontabile.
// `fresh` (da recordRun): il massimo è appena stato battuto o raggiunto in questa prova.
function showBest(fresh) {
  const el = $('bestbadge');
  const b = ex && session && coversWholeScore() ? T.bestRun(progress, { score: T.scoreKey(ex.name, session.hands), mode, bpm: mode === 'timed' ? Number($('bpm').value) : null }) : null;
  if (!b) { el.hidden = true; el.textContent = ''; return; }
  const where = `${HAND_IT[session.hands] || ''}${b.bpm ? ' · ' + b.bpm + ' BPM' : ''}`;
  el.title = `Il tuo massimo su ${ex.name}, ${where}: ${b.percent}% (${b.runs} ${b.runs === 1 ? 'prova' : 'prove'}, ${new Date(b.at).toLocaleDateString('it-IT')})`;
  el.innerHTML = `<small>Massimo</small><b>${b.percent}%</b><small>${where}</small>`;
  el.classList.toggle('new', !!fresh);
  el.hidden = false;
}
// Punteggio dell'ultimo giro fisso in alto a destra (nel #hud): la scheda «result» sta sopra lo spartito e la pagina scorre da sola, quindi a giro finito non si vedrebbe. Resta finché non si ferma o riparte tutto (stop).
function showLapBadge(n, g) {
  const el = $('lapbadge');
  if (!g) { el.hidden = true; el.textContent = ''; return; }
  el.innerHTML = `<small>Giro ${n}</small><b>${g.percent}%</b><i>${'★'.repeat(g.stars)}${'☆'.repeat(3 - g.stars)}</i>`;
  el.hidden = false;
}
// Ogni giro che parte riazzera tasti e registro, così la prova salvata è solo quel giro.
function resetLapDetail() { runEvents = []; runLog = []; runT0 = performance.now(); collectLog = true; }
// La sessione del giro è finita (tutte le note decise): la registra; in «Aspetta» parte subito il giro dopo, a tempo si aspetta la fine dell'intervallo (loopStep).
function lapDone() {
  if (!loopRun.recorded) recordLap();
  if (mode === 'wait') {
    if (!$('loop').checked) { endLoop(); return; }
    loopRun.lap++; loopRun.recorded = false; resetLapDetail();
    session = new T.WaitSession(targets, { fromBeat: fromBeatNow(), toBeat: toBeatNow(), hands: session.hands });
    setStatus(`Giro ${lapNo()}: suona ${focusLabel(session)}`);
    renderLaps(); showAttempt();
  }
  renderScore();
}
// A tempo, a ogni fotogramma: se è cominciato un altro giro chiude quello di prima e ne apre uno nuovo. Ritorna true se qualcosa è cambiato, 'end' se la ripetizione è finita.
function loopStep(now) {
  if (mode !== 'timed') return false;
  const L = loopRun, n = T.lapAt(now, L.p);
  if (n > L.lap) {
    session.expireAll();
    if (autoRestartCheck() === true) return 'end'; // le note scadute proprio ora possono far scartare il giro invece di registrarlo
    if (!L.recorded) recordLap();
    if (!$('loop').checked) { endLoop(); return 'end'; }
    const t = T.lapTiming(n, L.p);
    L.lap = n; L.recorded = false; resetLapDetail();
    session = new T.TimedSession(targets, { bpm: L.bpm, startMs: t.startMs, tolMs: L.tolMs, holdFraction: L.holdFraction, fromBeat: L.p.fromBeat, toBeat: L.p.toBeat, hands: session.hands });
    countIn = L.p.gapBeats > 0 ? { firstClickMs: t.cueFirstMs - runCalibMs, beatMs: L.p.beatMs, countBeats: L.p.gapBeats } : null;
    for (let k = L.scheduled + 1; k <= n + 2; k++) scheduleLapClicks(k);
    L.scheduled = Math.max(L.scheduled, n + 2);
    setStatus(`Giro ${lapNo()}: suona ${startLabel()}`);
    renderLaps(); showAttempt();
    return true;
  }
  if (session.finished && !L.recorded) { recordLap(); return true; }
  return false;
}
function endLoop() {
  const s = T.loopSummary(lapList.map((l) => l.percent));
  running = false; countIn = null; collectLog = false; loopRun = null;
  stopClicks(); showBeats(false); showCount(''); syncButtons(); renderLaps();
  setStatus(`Ripetizione finita: ${s.laps} ${s.laps === 1 ? 'giro' : 'giri'}${s.laps ? `, migliore ${s.best}%, media ${s.mean}%` : ''}.`);
  renderScore();
}

// Riepilogo di una prova in una riga (stato a fine prova e scheda «Ultima prova»).
function summaryText(s, m) {
  if (m === 'wait') return `Fatto! Note sbagliate: ${s.wrong}.`;
  const avg = s.meanOffsetMs === null ? '' : ` In media ${Math.abs(Math.round(s.meanOffsetMs))} ms in ${s.meanOffsetMs < 0 ? 'anticipo' : 'ritardo'}.`;
  return `A tempo ${s.ok}/${s.total}, presto ${s.early}, tardi ${s.late}, rilasciate troppo presto ${s.short}, mancate ${s.missed}, note sbagliate ${s.wrong}.${avg}`;
}

//TODO: scheda vista in pagina solo dopo una prova in «Aspetta»; a tempo (e con la pianola vera) non provata, vedi SOSPESI.md
// Scheda di fine prova: stelle (giallo, non è uno dei colori dei tempi), percentuale e confronto col record (rec: esito di recordRun); i dettagli restano nella riga di stato.
function showResult(g, rec, m = mode, box = $('result')) {
  const STAR = '<svg class="star%C" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2l3.1 6.6 7.2.9-5.3 5 1.4 7.1L12 18l-6.4 3.6L7 14.5 1.7 9.5l7.2-.9z"/></svg>';
  box.innerHTML = `<div class="stars">${[0, 1, 2].map((i) => STAR.replace('%C', i < g.stars ? ' on' : '')).join('')}</div><div class="pct">${g.percent}%</div><div class="what">${g.stars} ${g.stars === 1 ? 'stella' : 'stelle'} su 3 · ${m === 'wait' ? 'senza errori = 100%' : 'a tempo, note sbagliate e mancate tolgono punti'}</div>${rec ? `<div class="rec">${rec}</div>` : ''}`;
  box.hidden = false;
}

function loop() {
  if (!running || !session) return;
  const now = performance.now();
  let dirty = session.tick(now);
  const ar = autoRestartCheck();
  if (ar === true) return;
  dirty = dirty || !!ar;
  if (loopRun) { const r = loopStep(now); if (r === 'end') return; dirty = dirty || r; }
  if (mode === 'timed' && countIn) {
    const n = T.countdownAt(now, countIn.firstClickMs, countIn.beatMs, countIn.countBeats);
    if (n > 0) showCount(String(n));
    else if (now < session.goMs + 700) { if (countShown !== 'Via!') setStatus(`Via! Suona ${startLabel()}`); showCount('Via!', true); }
    else { countIn = null; showCount(''); }
  }
  if (!loopRun && session.finished) { finish(); return; }
  if (dirty) renderScore(); else placePlayhead(now);
  if (mode === 'wait') followWait();
  updateGuide(now);
  requestAnimationFrame(loop);
}

