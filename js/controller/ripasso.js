// ---------- Ripasso: sessione guidata dai tuoi errori
// Decisione dell'utente (2026-12-06): gli esercizi di ripasso restano nella scheda Ripasso, in Pratica ci sono solo esercizi di pratica. Durante la sessione la scheda di gioco di Pratica (#stage: stato, HUD, comandi, spartito) viene spostata in #revstage (stageTo), con i suoi id e i suoi collegamenti, e torna in Pratica a fine ripasso o cambiando scheda.
// Decisione dell'utente (2026-12-06): sessione automatica, non un elenco da scegliere. Il piano (T.reviewPlan, logica pura e testata) sta nei punti deboli di spartito, mano e modalità scelti in Pratica (stesse statistiche di «Dove sbagli di più»: weakStats) e cambia a ogni ripasso perché le note migliorano. Ogni tratto gira con «Ripeti» (battute impostate da qui, giri registrati come ogni giro di Ripeti) finché ci sono NEED_GOOD giri buoni di fila o MAX_LAPS giri (T.reviewLapOk, T.reviewStep); poi passa al tratto dopo da solo.
//TODO: provato in Chromium headless con prove finte nell'archivio e una prova a tempo simulata; non provato con la pianola vera (giri a tempo reali, passaggio da un tratto all'altro con la conta), né su telefono; con il riavvio automatico acceso un giro scartato non conta come giro del ripasso
let review = null, revSeq = 0, revPlan = [];
const REV_KIND = { early: 'Anticipo', late: 'Ritardo', short: 'Tenuta', missed: 'Note mancate', wrong: 'Tasti sbagliati' };
const REV_SPOT = { early: 'sei in anticipo', late: 'sei in ritardo', short: 'la lasci troppo presto', missed: 'non la suoni', wrong: 'suoni il tasto sbagliato' };
const revBars = (d) => (d.fromBar === d.toBar ? `battuta ${d.fromBar}` : `battute ${d.fromBar}–${d.toBar}`);
function revSpotText(s) {
  const bar = T.beatPosition(s.beat, barStarts).bar, n = Math.round(s.rate * s.runs);
  return `${T.labelOf(s.midis, true)}, battuta ${bar}${s.prevMidis ? ', dopo ' + T.labelOf(s.prevMidis, true) : ''}: ${REV_SPOT[s.kind]}${s.swap ? ' (' + T.noteNameBoth(s.swap) + ' al posto suo)' : ''}. Errore in ${n} delle ultime ${s.runs} prove.`;
}

// Scheda Ripasso: il piano di adesso e il pulsante per cominciare.
async function renderReviewTab() {
  const seq = ++revSeq, list = $('revlist'), what = $('revwhat');
  list.textContent = ''; $('revgo').disabled = true; revPlan = [];
  if (!ex || !targets.length || !barStarts.length) { what.textContent = 'Carico lo spartito…'; return; }
  const m = $('mode').value, name = ex.name;
  const where = `${name}, ${HAND_IT[handsNow()]}, ${m === 'timed' ? 'a tempo' : 'aspetta'}`;
  what.textContent = `Ripasso su ${where} (si cambiano in Pratica).`;
  let res;
  try { res = await weakStats(curKey(), m).promise; }
  catch (e) { console.error('[RIPASSO] statistiche non lette', e); if (seq === revSeq) what.textContent = 'Ripasso non disponibile: ' + e.message; return; }
  if (seq !== revSeq || tab !== 'ripasso') return;
  revPlan = T.reviewPlan(res.st.notes, barStarts);
  if (!res.st.runs) { what.textContent = `Su ${where} non hai ancora prove con il dettaglio: suona qualche prova e qui compare cosa ripassare.`; return; }
  if (!revPlan.length) { what.textContent = `Su ${where} nessun punto debole (servono almeno ${T.REVIEW.MIN_RUNS} prove di una nota e il ${Math.round(T.REVIEW.MIN_RATE * 100)}% di errori sul tuo storico, contando di più le prove recenti). Bene così: torna dopo altre prove.`; return; }
  what.textContent = `Ripasso su ${where}: ${revPlan.length} ${revPlan.length === 1 ? 'tratto' : 'tratti'}, dal più grave. Da tutto lo storico di ogni nota, con più peso alle prove recenti.`;
  revPlan.forEach((d, i) => {
    const li = document.createElement('li'), b = document.createElement('b'), ul = document.createElement('ul');
    b.textContent = `${i + 1}. ${REV_KIND[d.kind]} · ${revBars(d)}`;
    d.spots.forEach((s) => { const x = document.createElement('li'); x.textContent = revSpotText(s); ul.appendChild(x); });
    li.append(b, ul);
    list.appendChild(li);
  });
  $('revgo').disabled = false;
}

// Barra in Pratica e badge nel riquadro fisso: dove sei nel ripasso.
function renderReviewBar(ok) {
  const bar = $('reviewbar'), badge = $('revbadge');
  if (!review) { badge.hidden = true; return; }
  const d = review.plan[review.i], n = review.plan.length, st = review.st;
  $('reviewtext').textContent = `Ripasso ${review.i + 1} di ${n} · ${REV_KIND[d.kind]} · ${revBars(d)} · giri buoni di fila ${st.streak} su ${T.REVIEW.NEED_GOOD} (giro ${st.laps} di al massimo ${T.REVIEW.MAX_LAPS})${ok === undefined ? '' : ok ? ' · ultimo giro buono' : ' · ultimo giro da migliorare'}`;
  $('revskip').hidden = false; $('revexit').textContent = 'Esci dal ripasso';
  bar.hidden = false;
  badge.innerHTML = `<small>Ripasso ${review.i + 1}/${n}</small><b>${st.streak}/${T.REVIEW.NEED_GOOD}</b>`;
  badge.hidden = false;
}

// Dove sta la scheda di gioco: 'ripasso' (durante «Punti deboli», l'elenco si nasconde) o 'pratica' (al suo posto, prima di Progressi). Si può chiamare più volte.
function stageTo(where) {
  const stage = $('stage'), inRev = where === 'ripasso';
  if (inRev && stage.parentNode !== $('revstage')) $('revstage').appendChild(stage);
  if (!inRev && stage.parentNode !== $('tab-pratica')) $('tab-pratica').insertBefore(stage, $('progcard'));
  $('revhub').hidden = inRev;
}
function startReview() {
  if (!revPlan.length || review) return;
  readingStop(); rhythmStop(); quizStop();
  review = { plan: revPlan, i: 0, st: { streak: 0, laps: 0 }, results: [], busy: false, saved: { from: fromBar, to: toBar, loop: $('loop').checked } };
  stageTo('ripasso');
  beginDrill();
}
function beginDrill() {
  const d = review.plan[review.i];
  review.st = { streak: 0, laps: 0 }; review.busy = false;
  if (!$('loop').checked) { $('loop').checked = true; $('loop').onchange(); }
  setRange(d.fromBar, d.toBar);
  renderReviewBar();
  start();
}
// Chiamata da recordLap dopo ogni giro registrato: aggiorna la serie e, finito il tratto, passa al successivo dopo un respiro (il giro dopo intanto è già partito, ma non viene registrato).
function reviewLap(g) {
  if (!review || review.busy) return;
  const ok = T.reviewLapOk(review.plan[review.i], T.runNotes(session), g.percent);
  review.st = T.reviewStep(review.st, ok);
  renderReviewBar(ok);
  if (review.st.action === 'continue') return;
  review.busy = true;
  review.results.push({ drill: review.plan[review.i], outcome: review.st.action, laps: review.st.laps });
  setTimeout(nextDrill, 1500);
}
function nextDrill() {
  if (!review) return;
  review.i++;
  if (review.i >= review.plan.length) finishReview(); else beginDrill();
}
function restoreAfterReview(r) {
  if (!$('loop').checked === !r.saved.loop) return;
  $('loop').checked = r.saved.loop;
  $('loop').onchange();
}
function finishReview() {
  const r = review; review = null;
  stop(); renderScore();
  setRange(r.saved.from, r.saved.to); restoreAfterReview(r);
  const ok = r.results.filter((x) => x.outcome === 'passed').length, hard = r.results.filter((x) => x.outcome !== 'passed').map((x) => revBars(x.drill));
  const text = `Ripasso finito: ${ok} ${ok === 1 ? 'tratto superato' : 'tratti superati'} su ${r.plan.length}${hard.length ? '. Da rivedere: ' + hard.join(', ') : ''}.`;
  $('reviewtext').textContent = text; $('revskip').hidden = true; $('revexit').textContent = 'Chiudi'; $('reviewbar').hidden = false; $('revbadge').hidden = true;
  setStatus(text);
}
// Esci (da pulsante, Ferma o Esc, o cambiando spartito, mano o modalità): rimette le battute e «Ripeti» come erano. `restore` false se lo spartito è cambiato (le battute vecchie non valgono più).
function reviewExit(restore = true) {
  if (!review) return;
  const r = review; review = null;
  $('reviewbar').hidden = true; $('revbadge').hidden = true;
  stageTo('pratica');
  if (restore) { setRange(r.saved.from, r.saved.to); restoreAfterReview(r); }
}

$('revgo').onclick = startReview;
$('revskip').onclick = () => { if (!review || review.busy) return; review.busy = true; review.results.push({ drill: review.plan[review.i], outcome: 'skipped', laps: review.st.laps }); nextDrill(); };
$('revexit').onclick = () => {
  if (review) { reviewExit(); stop(); renderScore(); setStatus('Ripasso interrotto. ' + idleStatus()); renderReviewTab(); }
  else { $('reviewbar').hidden = true; stageTo('pratica'); renderReviewTab(); }
};
