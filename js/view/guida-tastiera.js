//TODO: pulsante tastiera (kbfab) e pannello sotto il rigo attuale (placeKbPanel, anello ora+dopo, riaccensione a ogni attacco, «Ascolta» con note ripetute) non provati in un browser vero: posizione sticky, rigo centrato sopra il pannello in followScore, ultimo rigo, 390px, OSMD, console; il comando di prova in Chromium headless è stato negato nella sessione
//TODO: guida sulla tastiera non provata con pianola e audio veri: a tempo il tasto «ora» segue il click (getOutputTimestamp, senza Calibrazione), quindi può essere sfasato rispetto al suono vero delle casse
let guideKey = '', guideId = 0, guideFresh = true;
function updateGuide(now) {
  if (!$('guide').checked) return;
  placeKbPanel();
  let g;
  if (listenRun && !listenRun.pending) {
    const beat = T.beatAt(now, listenRun.startMs, listenRun.beatMs);
    const heard = T.playbackPick(playNotes, listenRun.pick);
    g = beat < listenRun.fromBeat ? { now: [], next: T.playbackGuide(heard.filter((x) => x.beat >= listenRun.fromBeat - 1e-9), listenRun.fromBeat - 1).next } : T.playbackGuide(heard, beat);
  } else if (running && session) {
    const timed = mode === 'timed';
    g = T.keyGuide(session.targets, session.results, timed ? T.beatAt(now, session.startMs - runCalibMs, session.beatMs) : null, timed ? session.tolMs / session.beatMs : 0);
  } else if (!session) { const fb = fromBeatNow(), tb = toBeatNow(); g = T.keyGuide(targets, targets.map((t) => ({ status: t.beat < fb || t.beat >= tb || !T.inHands(t, handsNow()) ? 'skipped' : 'pending' })), null, 0); }
  else g = { now: [], next: [] };
  // id = prossimo bersaglio da suonare: cambia solo quando il gruppo avanza, così un tasto uguale al precedente si accorge di essere ripartito (in «Ascolta» ci pensa lo stacco di playbackGuide)
  const id = listenRun && !listenRun.pending ? 0 : session ? session.results.findIndex((r) => r.status === 'pending') : 0;
  const key = g.now.join(',') + '/' + g.next.join(',') + '#' + id;
  if (key === guideKey) return;
  const again = id !== guideId, quiet = guideFresh;
  guideKey = key; guideId = id; guideFresh = false;
  const box = $('guidepop');
  if (!box.firstChild) return;
  // Si toccano solo i tasti che cambiano: un accordo non lampeggia per le note che restano accese. L'animazione (classe pulse) parte solo per i tasti appena diventati «ora», non a ogni ricostruzione della tastiera.
  box.querySelectorAll('.g-now').forEach((e) => { if (!g.now.includes(Number(e.dataset.midi))) e.classList.remove('g-now', 'pulse'); });
  box.querySelectorAll('.g-next').forEach((e) => { if (!g.next.includes(Number(e.dataset.midi))) e.classList.remove('g-next'); });
  const els = (ms) => ms.map((m) => box.querySelector(`[data-midi="${m}"]`)).filter(Boolean);
  const nextEls = els(g.next), nowEls = els(g.now);
  nextEls.forEach((el) => el.classList.add('g-next'));
  nowEls.forEach((el) => {
    const had = el.classList.contains('g-now');
    if (had && !again) return;
    el.classList.add('g-now');
    el.classList.remove('pulse');
    if (!quiet) { void el.getBoundingClientRect(); el.classList.add('pulse'); }
  });
  const t = nowEls[0] || nextEls[0];
  if (t) revealIn(box, t);
}

// Pulsante tastiera in basso a destra dello spartito: apre il pannello con la guida sui tasti (unico posto in cui compare). Il pannello sta centrato sotto il rigo attuale (kbBar durante prova/ascolto, altrimenti il rigo della battuta di partenza); sotto l'ultimo rigo #scorewrap si allunga (padding) perché non lo copra.
function setKbFab(open) {
  const on = open && $('guide').checked;
  $('kbfabpanel').hidden = !on;
  $('kbfabbtn').setAttribute('aria-expanded', String(on));
  $('kbfabbtn').setAttribute('aria-label', on ? 'Nascondi i tasti da premere' : 'Mostra i tasti da premere');
  $('kbfabbtn').title = $('kbfabbtn').getAttribute('aria-label');
  if (on) renderKeyboard();
  else $('scorewrap').style.paddingBottom = '';
  kbPlaced = null; placeKbPanel();
}
let kbBar = null, kbPlaced = null;
function placeKbPanel() {
  const panel = $('kbfabpanel');
  if (panel.hidden) return;
  const bar = running && kbBar !== null ? kbBar : fromBar - 1;
  if (bar === kbPlaced) return;
  const svg = $('score').querySelector('svg'), y = staveYs[bar], ctm = svg && svg.getScreenCTM(), wrap = $('scorewrap');
  if (!y || !ctm) { panel.style.top = '0px'; return; }
  kbPlaced = bar;
  const pt = svg.createSVGPoint(); pt.y = y.bottom + (ex && ex.xml ? 48 : 64); // sotto i nomi delle note (VexFlow: fino a +47 dal rigo, OSMD: +31) più il corpo del testo
  const top = pt.matrixTransform(ctm).y - wrap.getBoundingClientRect().top;
  panel.style.top = top + 'px';
  wrap.style.paddingBottom = Math.max(0, top + panel.offsetHeight + 8 - $('score').offsetHeight) + 'px';
}
window.addEventListener('resize', () => { kbPlaced = null; placeKbPanel(); });
$('kbfabbtn').onclick = () => setKbFab($('kbfabpanel').hidden);

