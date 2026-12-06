// ---------- Leggi le note (scheda Ripasso)
// Esercizio di lettura: note sul rigo (VexFlow), da premere dalla pianola (ottava esatta) o scrivendo la lettera sulla tastiera del PC (T.readingKey: nome della nota, non la mappa «a w s e…» che suona il pianoforte). Logica e valutazione in T.readingNotes / T.ReadSession (trainer/lettura.js, testata); qui solo pagina.
//TODO: provato in Chromium headless con tasti sintetici (letture giuste, sbagliate, diesis, Esc, cambio scheda); non provato con la pianola vera né su telefono (la tastiera del PC non c'è: serve la pianola o una tastiera collegata); la lettura adattiva (T.readingWeights) non è tarata su uno storico lungo
let reading = null;
const READ_ROW = 8, READ_ROW_H = 150, READ_W = 700;
const readingActive = () => !!reading && !reading.stopped && !reading.session.finished;
// La tastiera del PC scrive note solo con la prova in corso nella scheda Ripasso (altrimenti vale la mappa del pianoforte).
const typedReadingOn = () => tab === 'ripasso' && !review && readingActive();
let readPending = '';
const readSay = (t) => { $('readstatus').textContent = t; };
const readSecs = (ms) => (ms / 1000).toFixed(1).replace('.', ',') + ' s';

function drawReadStaff(notes) {
  const VF = Vex.Flow, box = $('readstaff'), W = READ_W, H = READ_ROW_H, rows = Math.ceil(notes.length / READ_ROW);
  box.innerHTML = '';
  const r = new VF.Renderer(box, VF.Renderer.Backends.SVG);
  r.resize(W, rows * H);
  const ctx = r.getContext(), svg = box.querySelector('svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${rows * H}`); svg.removeAttribute('width'); svg.removeAttribute('height');
  svg.style.width = '100%'; svg.style.height = 'auto'; svg.style.maxWidth = 'none';
  const els = [];
  for (let row = 0; row < rows; row++) {
    const slice = notes.slice(row * READ_ROW, (row + 1) * READ_ROW), top = row * H + 15;
    const st = new VF.Stave(10, top, W - 20).addClef(slice[0].clef).setEndBarType(VF.Barline.type.NONE);
    st.setContext(ctx).draw();
    const sn = slice.map((n) => {
      const note = new VF.StaveNote({ keys: [n.key], duration: 'q', clef: n.clef });
      if (n.acc) note.addModifier(new VF.Accidental(n.acc));
      return note;
    });
    const voice = new VF.Voice({ num_beats: slice.length, beat_value: 4 }).setStrict(false).addTickables(sn);
    const avail = W - 20 - (st.getNoteStartX() - 10) - 30;
    new VF.Formatter().joinVoices([voice]).format([voice], (avail * slice.length) / READ_ROW);
    voice.draw(ctx, st);
    sn.forEach((note) => els.push({ note, x: (note.getNoteHeadBeginX() + note.getNoteHeadEndX()) / 2, y: top + 130 }));
  }
  return { svg, els, texts: [] };
}

// Colori come nelle prove: nero = da leggere, blu = quella da premere, verde = giusta al primo colpo, rosso = trovata dopo un errore.
function paintReading() {
  const { session: s, draw } = reading;
  draw.els.forEach((e, i) => {
    const r = s.results[i];
    const c = r.status === 'ok' ? COLORS.ok : r.status === 'wrong' ? COLORS.wrong : (i === s.index && readingActive() ? COLORS.current : COLORS.idle);
    const g = e.note.getSVGElement();
    if (g) g.querySelectorAll('path').forEach((p) => { p.setAttribute('fill', c); p.setAttribute('stroke', c); });
    if (r.ms !== undefined && !draw.texts[i]) {
      const t = document.createElementNS('http://www.w3.org/2000/svg', 'text'), n = reading.notes[i];
      t.setAttribute('x', e.x); t.setAttribute('y', e.y); t.setAttribute('text-anchor', 'middle'); t.setAttribute('font-size', '15'); t.setAttribute('font-weight', '700');
      t.setAttribute('font-family', 'system-ui, sans-serif'); t.setAttribute('fill', c); t.textContent = n.letter.toUpperCase() + n.acc;
      draw.svg.appendChild(t); draw.texts[i] = t;
    }
    if (draw.texts[i]) draw.texts[i].setAttribute('fill', c);
  });
}

function startReading() {
  if (running || review) return;
  rhythmStop(); quizStop();
  const ae = document.activeElement;
  if (ae && /^(INPUT|SELECT|TEXTAREA)$/.test(ae.tagName)) ae.blur();
  const notes = T.readingNotes({ clef: $('readclef').value, count: Number($('readcount').value), accidentals: $('readacc').checked, range: $('readrange').value, perRow: READ_ROW, weights: $('readadapt').checked ? T.readingWeights(progress.reading) : {} });
  let draw;
  try { draw = drawReadStaff(notes); }
  catch (e) { console.error('[LETTURA] disegno fallito', e); reading = null; readSay('Non riesco a disegnare le note: ' + e.message); return; }
  reading = { notes, draw, session: new T.ReadSession(notes, performance.now()), stopped: false, opts: { clef: $('readclef').value, range: $('readrange').value, accidentals: $('readacc').checked } };
  readPending = '';
  $('readgo').textContent = 'Ricomincia'; $('readstop').disabled = false; $('readresult').hidden = true; $('readtrend').hidden = true;
  paintReading();
  readSay(`Nota 1 di ${notes.length}: premila sulla pianola o scrivi la lettera.`);
}

// Ferma la prova (pulsante, Esc o cambio scheda); con almeno una nota fatta mostra il riepilogo parziale.
function readingStop() {
  if (!readingActive()) return;
  reading.stopped = true; readPending = '';
  $('readstop').disabled = true;
  paintReading();
  if (reading.session.summary().done) showReadResult(false); else readSay('Fermato.');
}

function readingPress(ans, t, src) {
  if (!readingActive()) return;
  const s = reading.session, n = reading.notes[s.index], r = s.press(ans, t);
  paintReading();
  const given = ans.midi !== undefined ? T.noteNameBoth(ans.midi) : ans.text;
  if (r.type === 'wrong') {
    readSay(r.givenPc === r.expectedPc ? `Il nome è giusto ma l'ottava no (${given}): riprova.` : `${given} non è la nota: riprova.`);
    log(`${src}: ${ans.midi !== undefined ? T.keyLabel(ans.midi) : ans.text} -> sbagliata (serviva ${T.readingLabel(n)})`);
  } else if (s.finished) { log(`${src}: ${ans.midi !== undefined ? T.keyLabel(ans.midi) : ans.text} -> ok, prova finita`); finishReading(); }
  else { readSay(`Bene! Nota ${s.index + 1} di ${reading.notes.length}.`); log(`${src}: ${ans.midi !== undefined ? T.keyLabel(ans.midi) : ans.text} -> ok, ${Math.round(r.ms)} ms`); }
}

function finishReading() {
  $('readstop').disabled = true;
  showReadResult(true);
}
function showReadResult(complete) {
  const m = reading.session.summary(), box = $('readresult');
  box.textContent = '';
  const line = (tag, text) => { const e = document.createElement(tag); e.textContent = text; box.appendChild(e); return e; };
  line('b', `${complete ? 'Fatto' : 'Fermato'}: ${m.firstTry} ${m.firstTry === 1 ? 'nota giusta' : 'note giuste'} al primo colpo su ${m.done} (${m.percent}%)`);
  line('p', `Tempo medio ${readSecs(m.avgMs)} a nota${complete ? `, in tutto ${readSecs(m.totalMs)}` : ''}. Tasti sbagliati: ${m.mistakes}${m.octaveErrors ? ` (di cui ${m.octaveErrors} con l'ottava sbagliata)` : ''}.`);
  if (m.confusions.length) line('p', 'Confusioni: ' + m.confusions.map((c) => `${c.expected} letta come ${c.given}${c.n > 1 ? ' (' + c.n + ' volte)' : ''}`).join(', ') + '.');
  if (m.slowest.length) line('p', 'Le più lente: ' + m.slowest.map((x) => `${T.readingLabel(reading.notes[x.index])} ${readSecs(x.ms)}`).join(', ') + '.');
  box.hidden = false;
  readSay(complete ? `Finito: ${m.percent}% al primo colpo.` : 'Fermato.');
  saveReading(complete);
}

// Registro delle letture (progress.reading, T.readRun): una voce per prova, con almeno T.READ_MIN_DONE note fatte; sale al server con gli altri progressi. Poi si mostra l'andamento del tempo per nota con le stesse impostazioni.
//TODO: l'andamento è solo un testo (nessun grafico) e il tempo di lettura non entra nel Calendario
function saveReading(complete) {
  const r = reading;
  if (r.saved) return;
  r.saved = true;
  const entry = T.readRun({ summary: r.session.summary(), notes: r.notes, opts: r.opts, complete, at: new Date().toISOString(), results: r.session.results });
  if (entry) { progress = T.addReading(progress, entry); saveLocalProgress(); syncProgress(); }
  showReadTrend(r.opts);
}
function showReadTrend(opts) {
  const box = $('readtrend'), t = T.readingTrend(progress.reading, opts);
  if (!t) { box.hidden = true; return; }
  const secs = (ms) => readSecs(ms);
  let text = `Con queste impostazioni hai ${progress.reading.filter((x) => x.clef === opts.clef && x.range === opts.range && x.acc === !!opts.accidentals).length} letture salvate. Ultime ${t.recent.n}: ${secs(t.recent.avgMs)} a nota, ${Math.round(t.recent.percent)}% al primo colpo.`;
  if (t.before) text += ` Le ${t.before.n} prima: ${secs(t.before.avgMs)} a nota (${t.change < 0 ? '−' : '+'}${Math.abs(Math.round(t.change * 100))}%${t.change < 0 ? ', più veloce' : ', più lento'}).`;
  box.textContent = text; box.hidden = false;
}

$('readgo').onclick = startReading;
$('readstop').onclick = readingStop;

// Lettere della tastiera del PC come nomi di nota. Esc ferma la prova.
addEventListener('keydown', (e) => {
  if (!typedReadingOn() || e.repeat || e.ctrlKey || e.metaKey || e.altKey || $('importdlg').open) return;
  if (e.key === 'Escape') { readingStop(); return; }
  if (/^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) return;
  const k = T.readingKey(e.key, e.shiftKey, readPending);
  if (!k) return;
  e.preventDefault();
  if (k.type === 'acc') { readPending = k.acc; readSay(`${k.acc === '#' ? 'Diesis' : 'Bemolle'}: ora la lettera della nota.`); return; }
  readPending = '';
  readingPress({ pc: k.pc, text: k.text }, e.timeStamp, 'Tastiera');
});

['readclef', 'readrange', 'readacc'].forEach((id) => $(id).addEventListener('change', () => showReadTrend({ clef: $('readclef').value, range: $('readrange').value, accidentals: $('readacc').checked })));
