// ---------- Rivedi una prova salvata sullo spartito
// Da «Prove» (pulsante «Sullo spartito») e dalla mappa «Battuta per battuta nel tempo» (clic su una riga): apre lo spartito della prova (e mano e modalità), seleziona le battute che quella prova copriva (un giro di Ripeti = quelle n battute) e colora le note come a fine prova, con il motivo dell'errore sopra la nota.
// È una sessione già finita: «Inizia» o una nota d'avvio la sostituiscono, Ferma o un altro spartito la tolgono.
//TODO: non provata con prove vere (solo dati finti in Chromium headless); il dettaglio salvato non porta la tenuta (heldMs) né la tolleranza usata per ogni nota, quindi per «lasciata presto» manca il «X su Y ms»; se lo spartito della prova è stato tolto dal catalogo si dice solo nello stato
let rivediSeq = 0;
async function showRunOnScore(id) {
  const seq = ++rivediSeq;
  let L;
  try { L = await RunDB.get(id); } catch (e) { console.error('[RUNS] prova non letta', e); setStatus('Prova non letta: ' + e.message); return; }
  if (seq !== rivediSeq || !L) return;
  const { name, hands } = T.splitScoreKey(L.score), idx = SPARTITI.findIndex((s) => s.name === name);
  if (idx < 0) { setStatus(`Lo spartito «${name}» di questa prova non c'è più nel catalogo.`); return; }
  reviewExit(); showTab('pratica');
  if (!ex || ex.name !== name || !targets.length) {
    $('exercise').value = idx;
    await loadExercise();
    if (seq !== rivediSeq || !ex || ex.name !== name) return;
  }
  stop();
  $('mode').value = L.mode; mode = L.mode;
  if (L.bpm) $('bpm').value = L.bpm;
  if (T.hasBothHands(targets)) $('hands').value = hands;
  const r = T.runRange(L, barStarts);
  setRange(r.from, r.to);
  const opts = { fromBeat: L.fromBeat, toBeat: toBeatNow(), hands: handsNow() }, st = L.settings || {};
  const s = L.mode === 'timed' ? new T.TimedSession(targets, { ...opts, bpm: L.bpm || 60, startMs: 0, tolMs: st.tolMs || 100 }) : new T.WaitSession(targets, opts);
  s.results = T.replayResults(targets, L.notes);
  session = s;
  renderScore(); renderChips();
  showResult({ percent: L.percent, stars: L.stars }, '', L.mode);
  setStatus(`Prova del ${when(L.at)}: ${summaryText(T.summary(s), L.mode)} Battute ${r.from}–${r.to} selezionate. «Inizia» per riprovare.`);
  $('score').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
}
