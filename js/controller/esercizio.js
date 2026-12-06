// ---------- Esercizio e spartito
//TODO: relayoutScore mai provato in un browser (ridimensionando la finestra a metà brano, con Ripeti attivo); gli spartiti VexFlow hanno già un viewBox fisso e non ne hanno bisogno
// Finestra allargata o ristretta dopo il disegno: OSMD ha messo le battute per riga sulla vecchia larghezza (lo SVG poi si adatta al 100%, con note enormi e poche battute per riga). Rifà il disegno senza toccare BPM, intervallo e giri; non durante una prova.
async function relayoutScore() {
  if (!ex || !ex.xml || running || countIn || session) return;
  const w = $('score').clientWidth;
  if (!w || Math.abs(w - osmdW) < 40) return;
  const seq = ++loadSeq;
  let L;
  try { L = await loadOsmd(ex, seq); } catch (e) { if (seq === loadSeq) scoreError(ex, e); return; }
  if (!L || running || countIn || session) return;
  ({ targets, anchors, staveYs, playEl, totalBeats, bars, barStarts } = L);
  osmdEls = L.els; osmdPainted = []; beamSegs = L.beamSegs;
  osmdInfo = L.info; playNotes = L.playNotes;
  infoClose(); renderScore(); drawStartMark(); applyWeak(); paintPicked();
}
async function loadExercise() {
  const seq = ++loadSeq;
  const entry = SPARTITI[Number($('exercise').value)];
  $('scoretitle').textContent = entry.name; $('scoretitle').title = `${entry.category} · ${entry.name}`;
  scoreAsk = false; syncOwnBox();
  reviewExit(false);
  stop();
  if (entry.xml) {
    targets = [];
    setStatus('Carico lo spartito…');
    let L;
    try { L = await loadOsmd(entry, seq); } catch (e) { if (seq === loadSeq) scoreError(entry, e); return; }
    if (!L) return;
    ex = entry; measures = null; bassMeasures = null;
    ({ targets, anchors, staveYs, playEl, totalBeats, bars, barStarts } = L);
    osmdEls = L.els; osmdPainted = []; beamSegs = L.beamSegs;
    osmdInfo = L.info; playNotes = L.playNotes;
  } else {
    ex = entry; osmdInfo = null;
    measures = T.parseExercise(ex.score);
    bassMeasures = ex.bass ? T.parseExercise(ex.bass) : null;
    targets = T.buildTargets(measures, bassMeasures);
    playNotes = T.playbackFromTargets(targets);
    totalBeats = measures.flat().reduce((s, ev) => s + ev.beats, 0);
    barStarts = measures.map((m) => m[0].beat); bars = null;
  }
  $('handsfield').hidden = !T.hasBothHands(targets);
  fromBar = 1; toBar = barStarts.length; $('from').value = 1; $('from').max = barStarts.length; $('to').value = toBar; $('to').max = barStarts.length;
  savedRange = null; syncRangeSwitch();
  resetLaps(); infoClose();
  $('bpm').value = ex.bpm;
  buildBeats();
  renderKeyboard();
  stop(); renderScore(); $('chips').innerHTML = ''; setStatus(idleStatus());
  applyWeak(); paintPicked();
}

