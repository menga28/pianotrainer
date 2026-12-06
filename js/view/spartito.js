function noteLabel(svg, x, y, text, bold, size, tag) {
  const t = document.createElementNS('http://www.w3.org/2000/svg', 'text');
  if (tag !== undefined) t.setAttribute('data-t', tag);
  t.setAttribute('x', x); t.setAttribute('y', y); t.setAttribute('text-anchor', 'middle');
  t.setAttribute('font-size', size || '11'); t.setAttribute('font-weight', bold ? '700' : '400');
  t.setAttribute('fill', bold ? '#333' : '#777'); t.setAttribute('font-family', 'system-ui, sans-serif');
  t.textContent = text;
  svg.appendChild(t);
  return t;
}

// Il perché di ogni nota non verde (T.problemOf: «manca D4», «lasciata presto 656 su 750 ms», «presto 190 ms»…) scritto sopra la nota, nel suo stesso colore, finché dura la prova e dopo la fine fino alla prossima; sparisce con una nuova prova o cambiando spartito, mano o modalità. Non è un colore nuovo: usa quelli dei tempi.
//TODO: etichette provate solo con tasti sintetici in Chromium headless (VexFlow e OSMD): da vedere durante una prova con la Q49 e su telefono; con note molto vicine (crome) le scritte possono toccarsi
function paintErrors() {
  document.querySelectorAll('#score .errmark').forEach((el) => el.remove());
  const svg = $('score').querySelector('svg');
  if (!svg || !ex || !session || listenRun) return;
  const NS = 'http://www.w3.org/2000/svg';
  session.results.forEach((r, i) => {
    const lines = T.problemOf(session.targets[i], r, T.noteNameBoth), b = lines.length ? weakBox(i) : null;
    if (!b) return;
    const c = COLORS[r.status === 'pending' ? 'wrong' : r.status];
    const t = document.createElementNS(NS, 'text');
    t.setAttribute('class', 'errmark'); t.setAttribute('x', b.x); t.setAttribute('text-anchor', 'middle');
    t.setAttribute('font-size', '11'); t.setAttribute('font-weight', '700'); t.setAttribute('font-family', 'system-ui, sans-serif');
    t.setAttribute('fill', c); t.setAttribute('stroke', '#fff'); t.setAttribute('stroke-width', '3'); t.setAttribute('paint-order', 'stroke');
    t.setAttribute('pointer-events', 'none');
    lines.forEach((l, k) => {
      const sp = document.createElementNS(NS, 'tspan');
      sp.setAttribute('x', b.x); sp.setAttribute('y', b.top - 22 - (lines.length - 1 - k) * 13);
      sp.textContent = l;
      t.appendChild(sp);
    });
    svg.appendChild(t);
  });
}

//TODO: rigo del basso e accordi verificati solo a riposo e con tasti del PC in Chromium headless: da provare durante un esercizio con la Q49 (3 note entro 80 ms), su telefono e con il cursore a tempo sui due righi
function renderScore() {
  if (!ex) return;
  kbPlaced = null;
  if (ex.xml) { paintOsmd(); paintErrors(); placePlayhead(performance.now()); updateGuide(performance.now()); return; }
  const VF = Vex.Flow;
  const box = $('score');
  box.innerHTML = '';
  const hasBass = !!bassMeasures;
  const perRow = 4, mw = 210, firstExtra = 70, rowH = hasBass ? 270 : 130, bassDy = hasBass ? 125 : 100, left = hasBass ? 28 : 10;
  const rows = Math.ceil(measures.length / perRow);
  const W = left + 10 + firstExtra + perRow * mw, H = rows * rowH + 20;
  const renderer = new VF.Renderer(box, VF.Renderer.Backends.SVG);
  renderer.resize(W, H);
  const svg = box.querySelector('svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.removeAttribute('width'); svg.removeAttribute('height'); svg.style.width = '100%'; svg.style.height = 'auto';
  const ctx = renderer.getContext();
  const makeNote = (ev, clef) => {
    const n = new VF.StaveNote({ keys: ev.rest ? [clef === 'bass' ? 'd/3' : 'b/4'] : ev.keys, duration: ev.dur + (ev.dotted ? 'd' : '') + (ev.rest ? 'r' : ''), clef });
    if (ev.dotted) VF.Dot.buildAndAttach([n], { all: true });
    ev.accs.forEach((a, k) => { if (a) n.addModifier(new VF.Accidental(a === '#' ? '#' : 'b'), k); });
    if (!ev.rest) {
      const c = colorOf(targets.indexOf(ev)), st = { fillStyle: c, strokeStyle: c };
      n.setStyle(st); if (n.setStemStyle) n.setStemStyle(st);
    }
    return n;
  };
  const headX = (n) => (n.getNoteHeadBeginX() + n.getNoteHeadEndX()) / 2;
  anchors = []; staveYs = []; bars = []; kbPlaced = null; vfPos = new Map();
  measures.forEach((m, mi) => {
    const row = Math.floor(mi / perRow), col = mi % perRow;
    const x = col === 0 ? left : left + firstExtra + col * mw, y = 10 + row * rowH, w = col === 0 ? mw + firstExtra : mw;
    const stave = new VF.Stave(x, y, w), bstave = hasBass ? new VF.Stave(x, y + bassDy, w) : null;
    const staves = bstave ? [stave, bstave] : [stave];
    if (col === 0) { stave.addClef('treble'); if (bstave) bstave.addClef('bass'); }
    if (mi === 0) staves.forEach((st) => st.addTimeSignature(ex.timeSig));
    if (mi === measures.length - 1) staves.forEach((st) => st.setEndBarType(VF.Barline.type.END));
    if (bstave) { const sx = Math.max(stave.getNoteStartX(), bstave.getNoteStartX()); staves.forEach((st) => st.setNoteStartX(sx)); }
    staves.forEach((st) => st.setContext(ctx).draw());
    if (bstave) {
      const C = VF.StaveConnector.type;
      const link = (type) => new VF.StaveConnector(stave, bstave).setType(type).setContext(ctx).draw();
      if (col === 0) { link(C.BRACE); link(C.SINGLE_LEFT); }
      link(mi === measures.length - 1 ? C.BOLD_DOUBLE_RIGHT : C.SINGLE_RIGHT);
    }
    const notes = m.map((ev) => makeNote(ev, 'treble'));
    const voice = new VF.Voice({ num_beats: ex.beatsPerBar, beat_value: 4 }).setStrict(false).addTickables(notes);
    const bnotes = bstave ? bassMeasures[mi].map((ev) => makeNote(ev, 'bass')) : [];
    const bvoice = bstave ? new VF.Voice({ num_beats: ex.beatsPerBar, beat_value: 4 }).setStrict(false).addTickables(bnotes) : null;
    const beams = VF.Beam.generateBeams(notes);
    const fmt = new VF.Formatter().joinVoices([voice]);
    if (bvoice) fmt.joinVoices([bvoice]);
    fmt.format(bvoice ? [voice, bvoice] : [voice], stave.getNoteEndX() - stave.getNoteStartX() - 12);
    voice.draw(ctx, stave);
    if (bvoice) bvoice.draw(ctx, bstave);
    beams.forEach((b) => b.setContext(ctx).draw());
    const pts = notes.map((n, k) => ({ beat: m[k].beat, x: headX(n) }));
    const last = m[m.length - 1];
    pts.push({ beat: last.beat + last.beats, x: stave.getX() + stave.getWidth() });
    anchors.push(pts);
    m.forEach((ev, k) => vfPos.set(ev, { x: pts[k].x, top: stave.getYForLine(0), bottom: stave.getYForLine(4) }));
    if (bstave) bassMeasures[mi].forEach((ev, k) => vfPos.set(ev, { x: headX(bnotes[k]), top: bstave.getYForLine(0), bottom: bstave.getYForLine(4) }));
    staveYs.push({ top: stave.getYForLine(0), bottom: (bstave || stave).getYForLine(4) });
    bars.push({ left: stave.getX(), right: stave.getX() + stave.getWidth(), top: stave.getYForLine(0), bottom: (bstave || stave).getYForLine(4) });
    m.forEach((ev, k) => {
      if (ev.rest) return;
      noteLabel(svg, pts[k].x, stave.getYForLine(4) + 34, T.noteName(ev.midi, ev.acc === 'b' ? 'b' : undefined), true);
      noteLabel(svg, pts[k].x, stave.getYForLine(4) + 47, T.noteNameIt(ev.midi, ev.acc === 'b' ? 'b' : undefined), false);
    });
    if (bstave) bassMeasures[mi].forEach((ev, k) => {
      if (ev.rest) return;
      const sym = T.chordSymbol(ev.midis), cx = headX(bnotes[k]);
      if (sym) noteLabel(svg, cx, y + 18, sym, true, '17');
      noteLabel(svg, cx, bstave.getYForLine(4) + 34, ev.midis.map((m, i) => T.noteName(m, ev.accs[i] === 'b' ? 'b' : undefined)).join('+'), true);
      noteLabel(svg, cx, bstave.getYForLine(4) + 47, ev.midis.map((m, i) => T.noteNameIt(m, ev.accs[i] === 'b' ? 'b' : undefined)).join('+'), false);
    });
  });
  anchors = T.bridgeAnchors(anchors, perRow);
  drawStartMark();
  paintWeakCached();
  paintPicked();
  paintErrors();
  playEl = document.createElementNS('http://www.w3.org/2000/svg', 'line');
  playEl.setAttribute('stroke', '#15171c'); playEl.setAttribute('stroke-width', '3'); playEl.setAttribute('stroke-linecap', 'round'); playEl.setAttribute('opacity', '.6');
  playEl.setAttribute('display', 'none');
  svg.appendChild(playEl);
  placePlayhead(performance.now());
  updateGuide(performance.now());
}

//TODO: sincronia misurata solo sugli istanti programmati in Chromium headless (scarto dal click < 3 ms, vedi docs/claude/sincronia-audio.md), non con lo schermo e le casse vere: restano ignorati il ritardo del display e il vero ritardo di uscita dell'audio; cursore, pallini e «Via!» seguono il click (la Calibrazione sposta solo la valutazione: session.startMs la include, i visuali la tolgono con runCalibMs); non verificato con la pianola vera se la Calibrazione che serve a compensare la latenza di una pianola sia poi quella che si vuole vedere sul cursore
// Durante una prova o un ascolto la pagina scorre da sola e porta al centro della finestra il rigo in cui si sta suonando; lo fa solo quando si cambia rigo (così chi scorre a mano non viene contrastato fino al rigo dopo). Con prefers-reduced-motion lo scorrimento è immediato.
//TODO: provato dall'utente sul desktop (2026-12-05); non provato su telefono/tablet veri
function followScore(bar) {
  const y = staveYs[bar], svg = $('score').querySelector('svg'), ctm = svg && svg.getScreenCTM();
  if (!y || !ctm) return;
  kbBar = bar; placeKbPanel();
  if (followRow !== null && Math.abs(y.top - followRow) < 40) return; // la y del rigo oscilla di qualche px a ogni ridisegno: è lo stesso rigo; i righi distano molto di più
  followRow = y.top;
  const pt = svg.createSVGPoint();
  pt.y = y.top - 14; const top = pt.matrixTransform(ctm).y;
  pt.y = y.bottom + 34; let bottom = pt.matrixTransform(ctm).y;
  if (!$('kbfabpanel').hidden) bottom = Math.max(bottom, $('kbfabpanel').getBoundingClientRect().bottom + 8);
  const dy = T.centerScrollDelta(top, bottom, window.innerHeight);
  if (Math.abs(dy) >= 4) window.scrollBy({ top: dy, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
}
// «Aspetta»: il rigo della battuta in cui c'è la nota da suonare ora.
function followWait() {
  if (!session || !targets.length) return;
  const i = T.focusOf(session.targets, session.results)[0];
  followScore(T.beatPosition(i === undefined ? fromBeatNow() : session.targets[i].beat, barStarts).bar - 1);
}

// Cursore e pallini dei battiti: solo a tempo e con la prova in corso; il cursore arriva sulla nota nell'istante in cui va suonata.
function placePlayhead(now) {
  if (!playEl) return;
  const clk = listenRun && !listenRun.pending ? { startMs: listenRun.startMs, beatMs: listenRun.beatMs, fromBeat: listenRun.fromBeat }
    : mode === 'timed' && running && session ? { startMs: session.startMs - runCalibMs, beatMs: session.beatMs, fromBeat: session.fromBeat } : null;
  if (!clk || !anchors.length) { playEl.setAttribute('display', 'none'); return; }
  const beat = T.beatAt(now, clk.startMs, clk.beatMs), counting = beat < clk.fromBeat;
  const p = T.playheadAt(Math.max(beat, clk.fromBeat), anchors), y = staveYs[p.m];
  followScore(p.m);
  playEl.setAttribute('x1', p.x); playEl.setAttribute('x2', p.x);
  playEl.setAttribute('y1', y.top - 14); playEl.setAttribute('y2', y.bottom + 14);
  playEl.removeAttribute('display');
  const idx = T.beatInBar(beat, ex.beatsPerBar), key = counting ? 'c' : String(idx);
  if (key !== lastBeatKey) {
    lastBeatKey = key;
    beatEls.forEach((el, i) => el.classList.toggle('on', !counting && i === idx));
  }
}

function buildBeats() {
  const box = $('beats'); box.innerHTML = ''; beatEls = []; lastBeatKey = '';
  for (let i = 0; i < ex.beatsPerBar; i++) {
    const d = document.createElement('span');
    d.className = 'beat'; d.textContent = i + 1;
    box.appendChild(d); beatEls.push(d);
  }
}

function showBeats(on) {
  $('beats').hidden = !on;
  lastBeatKey = '';
  beatEls.forEach((el) => el.classList.remove('on'));
}

function renderChips() {
  const box = $('chips'); box.innerHTML = '';
  if (!session) return;
  session.results.forEach((r, i) => {
    if (r.status === 'skipped') return;
    const d = document.createElement('span');
    const st = r.status === 'pending' && r.wrong.length ? 'missed' : r.status;
    d.className = 'chip ' + st;
    const off = r.offsetMs === null ? '' : ` ${r.offsetMs > 0 ? '+' : ''}${Math.round(r.offsetMs)} ms`;
    d.textContent = `${i + 1}. ${T.labelOf(targets[i].midis)}${off}${r.wrong.length ? ' (✗' + r.wrong.length + ')' : ''}`;
    box.appendChild(d);
  });
}

function setStatus(t) { $('status').textContent = t; }
// «C3+E3+G3 e G4»: le note del gruppo da suonare ora, mano sinistra e destra insieme.
function focusLabel(s) { return T.focusOf(s.targets, s.results).map((i) => T.labelOf(s.targets[i].midis, true)).join(' e '); }
const fromBeatNow = () => T.beatOfBar(barStarts, fromBar);
const toBeatNow = () => T.endBeatOfBar(barStarts, totalBeats, toBar);
function startLabel() { return T.firstGroup(targets, fromBeatNow(), toBeatNow(), handsNow()).map((t) => T.labelOf(t.midis, true)).join(' e '); }
// «», «dalla battuta 3», «dalle battute 3-5» o «sulla battuta 4»: l'intervallo scelto (vuoto se è tutto il brano) e se si ripete.
function rangeText() {
  const all = T.isFullRange(fromBar, toBar, barStarts.length);
  const r = all ? '' : fromBar === toBar ? `sulla battuta ${fromBar}` : toBar >= barStarts.length ? `dalla battuta ${fromBar}` : `dalle battute ${fromBar}-${toBar}`;
  return r + (loopRun || $('loop').checked ? (r ? ', ' : '') + 'in ripetizione' : '');
}
function autoStartOn() { return $('autostart').checked; }
function idleStatus() { const r = rangeText(); return !targets.length ? 'Carico lo spartito…' : autoStartOn() ? `Suona ${startLabel()} per partire${r ? ' ' + r : ''}, o premi Inizia.` : `Premi Inizia${r ? ' ' + r : ''}.`; }

