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
  $('readgo').textContent = 'Ricomincia'; $('readstop').disabled = false; $('readresult').hidden = true; $('readtrend').hidden = true; $('readchart').hidden = true; readSel = null; readAsk = false; readSelNote = ''; renderReadSel();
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
//TODO: il tempo di lettura non entra nel Calendario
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
  if (!t) { box.hidden = true; $('readchart').hidden = true; readSel = null; readAsk = false; renderReadSel(); return; }
  const secs = (ms) => readSecs(ms);
  let text = `Con queste impostazioni hai ${progress.reading.filter((x) => x.clef === opts.clef && x.range === opts.range && x.acc === !!opts.accidentals).length} letture salvate. Ultime ${t.recent.n}: ${secs(t.recent.avgMs)} a nota, ${Math.round(t.recent.percent)}% al primo colpo.`;
  if (t.before) text += ` Le ${t.before.n} prima: ${secs(t.before.avgMs)} a nota (${t.change < 0 ? '−' : '+'}${Math.abs(Math.round(t.change * 100))}%${t.change < 0 ? ', più veloce' : ', più lento'}).`;
  box.textContent = text; box.hidden = false;
  renderReadChart(opts);
}

// Grafico dell'andamento (T.readingSeries): due pannelli con lo stesso asse x (una lettura per punto, equidistanti), secondi a nota (più in basso = più veloce) e % al primo colpo (più in alto = meglio); cerchio vuoto = prova fermata prima della fine. Colori neutri: quelli semantici (verde, arancione, viola, rosso, blu) restano riservati alla prova a tempo.
// Un clic (o Invio/Spazio) su un punto lo sceglie e sotto compare il riquadro con i suoi dati e «Elimina» (con conferma, T.removeReading lascia la lapide e la sincronizzazione la porta sul server).
// readSel = `at` della lettura scelta; readAsk = chiesta la conferma; readSelNote = esito dell'ultima eliminazione.
//TODO: non provato con uno storico lungo (60 punti), su telefono vero né con un lettore di schermo; l'eliminazione non si può annullare e non c'è un modo per eliminarne più d'una insieme
let readSel = null, readAsk = false, readSelNote = '', readChartOpts = null;
function renderReadChart(opts) {
  readChartOpts = opts;
  const box = $('readchart'), s = T.readingSeries(progress.reading, opts), n = s.length;
  if (!n) { box.hidden = true; box.textContent = ''; return; }
  if (readSel && !s.some((p) => p.at === readSel)) { readSel = null; readAsk = false; renderReadSel(); }
  box.hidden = false;
  const W = Math.min(700, Math.max(300, box.clientWidth || 640)), L = 38, R = 12, PH = W < 500 ? 96 : 110, GAP = 34, T0 = 18, H = T0 + PH + GAP + PH + 54;
  const x = (i) => (n === 1 ? (L + W - R) / 2 : L + (i * (W - L - R)) / (n - 1));
  const fmtD = (iso) => new Date(iso).toLocaleDateString('it-IT', { day: '2-digit', month: '2-digit' });
  const fmtDT = (iso) => new Date(iso).toLocaleString('it-IT', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  const top = Math.max(1, Math.ceil(Math.max(...s.map((p) => p.avgMs)) / 1000)), lo = T.chartFloor(s.map((p) => p.percent));
  const panel = (y0, title, val, vmin, vmax, ticks) => {
    const y = (v) => y0 + PH - ((v - vmin) * PH) / (vmax - vmin);
    const grid = ticks.map((v) => `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="#d1d5db" stroke-width="1"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${v}</text>`).join('');
    const pts = s.map((p, i) => `${x(i)},${y(val(p))}`).join(' ');
    const dots = s.map((p, i) => `<circle cx="${x(i)}" cy="${y(val(p))}" r="4.5" fill="${p.complete ? 'var(--ink)' : '#fff'}" stroke="var(--ink)" stroke-width="2" class="rcv"></circle>${p.at === readSel ? `<circle cx="${x(i)}" cy="${y(val(p))}" r="9" fill="none" stroke="var(--ink)" stroke-width="2"/>` : ''}`).join('');
    return `<text class="rct" x="${L}" y="${y0 - 6}">${title}</text>${grid}<polyline fill="none" stroke="var(--ink)" stroke-width="2" points="${pts}"/>${dots}`;
  };
  const y1 = T0, y2 = T0 + PH + GAP, first = s[0], last = s[n - 1];
  const tickT = top <= 2 ? [0, top / 2, top] : [0, Math.round(top / 2), top];
  // Aree di tocco (≥ 44 px) trasparenti sopra i punti, una colonna per lettura, focalizzabili da tastiera.
  const hits = s.map((p, i) => `<rect class="rcp" data-at="${p.at}" tabindex="0" role="button" aria-pressed="${p.at === readSel}" aria-label="Lettura del ${fmtDT(p.at)}: ${readSecs(p.avgMs)} a nota, ${Math.round(p.percent)}% al primo colpo. Premi per sceglierla e poterla eliminare" x="${x(i) - Math.max(10, Math.min(22, (W - L - R) / Math.max(1, n - 1) / 2))}" y="${T0}" width="${2 * Math.max(10, Math.min(22, (W - L - R) / Math.max(1, n - 1) / 2))}" height="${y2 + PH - T0}" fill="${p.at === readSel ? 'rgba(17,24,39,.08)' : 'transparent'}"><title>${fmtDT(p.at)} · ${readSecs(p.avgMs)} a nota · ${Math.round(p.percent)}% al primo colpo · ${p.done} note${p.complete ? '' : ' (fermata prima della fine)'}</title></rect>`).join('');
  box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="group" aria-label="${n} ${n === 1 ? 'lettura' : 'letture'} con queste impostazioni, dal ${fmtD(first.at)} al ${fmtD(last.at)}: tempo a nota da ${readSecs(first.avgMs)} a ${readSecs(last.avgMs)}, risposte giuste al primo colpo da ${Math.round(first.percent)}% a ${Math.round(last.percent)}%">` +
    panel(y1, 'Secondi a nota (più in basso = più veloce)', (p) => p.avgMs / 1000, 0, top, tickT) +
    panel(y2, '% giuste al primo colpo (più in alto = meglio)', (p) => p.percent, lo, 100, [...new Set([lo, Math.round((lo + 100) / 2), 100])]) +
    hits +
    `<text x="${L}" y="${H - 36}">${fmtD(first.at)}</text><text x="${W - R}" y="${H - 36}" text-anchor="end">${fmtD(last.at)}</text><text x="${L}" y="${H - 20}">${n} ${n === 1 ? 'lettura' : 'letture'} · cerchio vuoto = fermata prima della fine</text><text x="${L}" y="${H - 6}">Tocca un punto per scegliere o eliminare</text></svg>`;
}
function renderReadSel() {
  const box = $('readsel');
  box.textContent = '';
  const p = readSel && T.readingSeries(progress.reading, readChartOpts).find((x) => x.at === readSel);
  if (!p) {
    box.hidden = !readSelNote;
    if (readSelNote) { const e = document.createElement('p'); e.textContent = readSelNote; e.style.margin = '0'; box.appendChild(e); }
    return;
  }
  const line = document.createElement('p');
  line.textContent = `Lettura del ${new Date(p.at).toLocaleString('it-IT', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })}: ${readSecs(p.avgMs)} a nota, ${Math.round(p.percent)}% al primo colpo, ${p.done} note${p.complete ? '' : ' (fermata prima della fine)'}.${readAsk ? ' Eliminarla davvero? Non si può annullare.' : ''}`;
  const acts = document.createElement('div'); acts.className = 'acts';
  const btn = (text, cls, fn) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = text; if (cls) b.className = cls; b.onclick = fn; acts.appendChild(b); return b; };
  if (readAsk) { btn('Sì, elimina', '', deleteReading); btn('Annulla', 'stop', () => { readAsk = false; renderReadSel(); }); }
  else { btn('Elimina', 'stop', () => { readAsk = true; renderReadSel(); }); btn('Chiudi', 'stop', () => pickReading(readSel)); }
  box.append(line, acts); box.hidden = false;
}
function pickReading(at) {
  readSel = readSel === at ? null : at; readAsk = false; readSelNote = '';
  if (readChartOpts) renderReadChart(readChartOpts);
  renderReadSel();
  const g = readSel && [...$('readchart').querySelectorAll('[data-at]')].find((e) => e.dataset.at === readSel);
  if (g) g.focus({ preventScroll: true });
}
function deleteReading() {
  const at = readSel;
  if (!at) return;
  try { progress = T.removeReading(progress, at); }
  catch (e) { console.error('[LETTURA] eliminazione fallita', e); readSelNote = 'Lettura non eliminata: ' + e.message; renderReadSel(); return; }
  saveLocalProgress(); syncProgress();
  readSel = null; readAsk = false; readSelNote = 'Lettura eliminata.';
  showReadTrend(readChartOpts);
  renderReadSel();
}
$('readchart').addEventListener('click', (e) => { const g = e.target.closest('[data-at]'); if (g) pickReading(g.dataset.at); });
$('readchart').addEventListener('keydown', (e) => { const g = e.target.closest && e.target.closest('[data-at]'); if (g && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); pickReading(g.dataset.at); } });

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

// Andamento e grafico con le opzioni scelte: all'apertura della scheda, al cambio delle opzioni e quando i progressi arrivano dal server (non durante una prova).
function refreshReadTrend() {
  if (readingActive()) return;
  readSelNote = '';
  showReadTrend({ clef: $('readclef').value, range: $('readrange').value, accidentals: $('readacc').checked });
}
['readclef', 'readrange', 'readacc'].forEach((id) => $(id).addEventListener('change', refreshReadTrend));
