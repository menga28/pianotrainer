// ---------- Batti il ritmo (scheda Ripasso)
// Un ritmo su un rigo a una riga: si batte un tasto qualunque della pianola, o un tasto qualunque della tastiera del PC (Esc ferma), a tempo col click. Logica (ritmo, finestre, scarti, punteggio) in T.rhythmPattern / T.RhythmSession (trainer/ritmo.js, testata); qui solo pagina e audio.
// Usa lo stesso orologio delle prove a tempo (audioClock: istante udibile del primo click più la calibrazione) e la tolleranza delle Impostazioni (#tol).
//TODO: provato in Chromium headless con colpi sintetici (istanti calcolati dal click programmato), non con la pianola né con le casse: la sincronia click/colpo con latenza vera, il telefono (si batte toccando? non c'è un bersaglio da toccare) e le opzioni salvate dopo il ricaricamento non sono verificati; il risultato non si salva (nessuno storico del ritmo)
let rhythm = null;
const RH_COUNT = 4, RH_ROW_BARS = 2, RH_ROW_H = 120, RH_W = 700;
const rhythmActive = () => !!rhythm && !rhythm.stopped && !rhythm.done;
const rhSay = (t) => { $('rhstatus').textContent = t; };

function drawRhythm(events, bars) {
  const VF = Vex.Flow, box = $('rhstaff'), rows = Math.ceil(bars / RH_ROW_BARS), barW = (RH_W - 20) / RH_ROW_BARS;
  box.innerHTML = '';
  const r = new VF.Renderer(box, VF.Renderer.Backends.SVG);
  r.resize(RH_W, rows * RH_ROW_H);
  const ctx = r.getContext(), svg = box.querySelector('svg');
  svg.setAttribute('viewBox', `0 0 ${RH_W} ${rows * RH_ROW_H}`); svg.removeAttribute('width'); svg.removeAttribute('height');
  svg.style.width = '100%'; svg.style.height = 'auto'; svg.style.maxWidth = 'none';
  const els = [];
  for (let b = 0; b < bars; b++) {
    const row = Math.floor(b / RH_ROW_BARS), col = b % RH_ROW_BARS, x = 10 + col * barW, top = row * RH_ROW_H + 25;
    const st = new VF.Stave(x, top, barW);
    if (col === 0) st.addClef('percussion');
    if (b === 0) st.addTimeSignature('4/4');
    st.setContext(ctx).draw();
    const barEv = events.filter((e) => e.beat >= b * 4 && e.beat < b * 4 + 4);
    const notes = barEv.map((e) => {
      const n = new VF.StaveNote({ keys: ['b/4'], duration: e.vex.replace('d', '') + (e.rest ? 'r' : ''), clef: 'percussion' });
      if (e.vex.endsWith('d')) VF.Dot.buildAndAttach([n], { all: true });
      return n;
    });
    const voice = new VF.Voice({ num_beats: 4, beat_value: 4 }).setStrict(false).addTickables(notes);
    const beams = VF.Beam.generateBeams(notes);
    new VF.Formatter().joinVoices([voice]).format([voice], barW - (st.getNoteStartX() - x) - 12);
    voice.draw(ctx, st);
    beams.forEach((bm) => bm.setContext(ctx).draw());
    barEv.forEach((e, i) => { if (!e.rest) els.push({ note: notes[i], beam: null }); });
  }
  return { svg, els };
}

function paintRhythm() {
  const { session: s, draw } = rhythm;
  draw.els.forEach((e, i) => {
    const st = s.results[i].status, c = st === 'pending' ? COLORS.idle : COLORS[st];
    const g = e.note.getSVGElement();
    if (g) g.querySelectorAll('path').forEach((p) => { p.setAttribute('fill', c); p.setAttribute('stroke', c); });
  });
}

async function startRhythm() {
  if (running || review) return;
  readingStop(); quizStop(); if (typeof mf !== 'undefined' && mf.on) mfStop();
  const ae = document.activeElement;
  if (ae && /^(INPUT|SELECT|TEXTAREA)$/.test(ae.tagName)) ae.blur();
  rhythmStop(true);
  const level = Number($('rhlevel').value), bars = Number($('rhbars').value), bpm = Number($('rhbpm').value), beatMs = 60000 / bpm;
  const events = T.rhythmPattern({ bars, level });
  let draw;
  try { draw = drawRhythm(events, bars); }
  catch (e) { console.error('[RITMO] disegno fallito', e); rhSay('Non riesco a disegnare il ritmo: ' + e.message); return; }
  const id = ++rhythmSeq;
  rhSay('Attivo l\'audio…');
  const ctx = await audioReady();
  if (id !== rhythmSeq) return;
  if (!ctx) { rhSay('L\'audio del computer non si attiva (bloccato dal browser o dispositivo occupato): riprova.'); return; }
  await audioSettled(ctx);
  if (id !== rhythmSeq) return;
  const clk = audioClock(Number($('calib').value) || 0), tolMs = Number($('tol').value) || 80;
  const startMs = clk.firstClickMs + RH_COUNT * beatMs;
  const bus = ctx.createGain(); bus.gain.value = 1; bus.connect(ctx.destination);
  const oscs = [];
  for (let k = 0; k < RH_COUNT + bars * 4; k++) oscs.push(tone(k % 4 === 0 ? 1500 : 1000, clk.a0 + (k * beatMs) / 1000, 0.04, 0.3, 'square', bus));
  rhythm = { events, draw, bars, beatMs, bpm, startMs, firstMs: clk.firstClickMs, session: new T.RhythmSession(events, { beatMs, startMs, tolMs }), oscs, bus, stopped: false, done: false, raf: 0, id };
  $('rhgo').textContent = 'Ricomincia'; $('rhstop').disabled = false; $('rhresult').hidden = true;
  paintRhythm();
  rhythm.raf = requestAnimationFrame(rhFrame);
}

function rhFrame() {
  if (!rhythmActive()) return;
  const r = rhythm, now = performance.now(), s = r.session;
  if (now < r.startMs - r.beatMs / 2) {
    const left = Math.max(1, Math.ceil((r.startMs - now) / r.beatMs - 0.5));
    rhSay(`Conta: ${left}…`);
  } else if (!s.finished) rhSay('Batti!');
  if (s.tick(now)) paintRhythm();
  if (s.finished) { rhythmFinish(true); return; }
  r.raf = requestAnimationFrame(rhFrame);
}

function rhythmStopSound() {
  const r = rhythm;
  if (!r) return;
  cancelAnimationFrame(r.raf);
  r.oscs.forEach((o) => { try { o.stop(); } catch (e) { console.warn('[AUDIO] click già fermo', e.message); } });
  r.oscs = [];
  if (r.bus) { r.bus.disconnect(); r.bus = null; }
}
// Ferma la prova (pulsante, Esc, cambio scheda); `silent` = senza riepilogo (si sta per ricominciare).
function rhythmStop(silent) {
  rhythmSeq++;
  if (!rhythmActive()) return;
  rhythm.stopped = true;
  rhythmStopSound();
  $('rhstop').disabled = true;
  paintRhythm();
  if (!silent) rhSay('Fermato.');
}

function rhythmFinish() {
  const r = rhythm;
  r.done = true;
  rhythmStopSound();
  $('rhstop').disabled = true;
  paintRhythm();
  const m = T.rhythmSummary(r.session), g = T.rhythmGrade(m), box = $('rhresult');
  box.textContent = '';
  const line = (tag, text) => { const e = document.createElement(tag); e.textContent = text; box.appendChild(e); };
  line('b', `${m.ok} figure a tempo su ${m.total} (${g.percent}%)`);
  line('p', `Presto: ${m.early}, tardi: ${m.late}, mancate: ${m.missed}, colpi in più: ${m.extra}.`);
  if (m.meanOffsetMs !== null) {
    const mean = Math.round(m.meanOffsetMs), spread = Math.round(m.spreadMs);
    const lean = Math.abs(mean) < 15 ? 'Sei in media sul click.' : mean < 0 ? `In media batti ${-mean} ms prima del click: tendi ad anticipare.` : `In media batti ${mean} ms dopo il click: tendi a ritardare.`;
    line('p', `${lean} Regolarità: ±${spread} ms (più è piccolo, più sei costante).`);
  }
  box.hidden = false;
  rhSay(`Finito: ${g.percent}%.`);
}

function rhythmPress(t) {
  if (!rhythmActive()) return;
  const r = rhythm.session.press(t);
  if (r.type === 'ignored') return;
  paintRhythm();
  if (r.type === 'extra') rhSay('Colpo in più: non c\'è una figura da battere qui.');
  else if (r.type !== 'ok') rhSay(`${r.type === 'early' ? 'Presto' : 'Tardi'} di ${Math.abs(Math.round(r.offsetMs))} ms.`);
  if (rhythm.session.finished) rhythmFinish();
}

let rhythmSeq = 0;
$('rhgo').onclick = startRhythm;
$('rhstop').onclick = () => rhythmStop();

// Tasto qualunque della tastiera del PC (Esc ferma).
addEventListener('keydown', (e) => {
  if (!rhythmActive() || tab !== 'ripasso' || e.repeat || e.ctrlKey || e.metaKey || e.altKey || $('importdlg').open) return;
  if (e.key === 'Escape') { rhythmStop(); return; }
  if (/^(INPUT|SELECT|TEXTAREA|BUTTON)$/.test(e.target.tagName) || e.key === 'Shift' || e.key === 'Tab') return;
  e.preventDefault();
  rhythmPress(e.timeStamp);
});
