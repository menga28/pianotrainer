// ---------- Più informazioni: clic/tocco su un elemento dello spartito = pannello di dettaglio, al posto di scegliere la battuta di partenza (interruttore in alto a destra della sezione Spartito)
// Le frasi su note, accordi, battute e simboli sono scritte da trainer.js (noteInfo, chordDetail, barInfo, symbolInfo: testate); qui solo il collegamento con lo SVG di OSMD. Il pannello non tocca la prova: legge solo `targets`, i dati di OSMD letti al caricamento e la tastiera scelta.
// Non provato con la pianola vera né su telefono vero; limiti: per gli spartiti `score` (VexFlow) solo le battute; le articolazioni compaiono solo nel pannello della nota a cui si riferiscono (nessun clic diretto sul segno; la dinamica si può toccare), le dinamiche sono cercate per rigo e poi su tutti i righi.
//TODO: clic diretto sui segni di articolazione, sulle legature e sulle pause (oggi non sono bersagli); gli spartiti `score` (VexFlow) non danno informazioni sulle note; nomi dei gradi solo in tonalità maggiore o minore naturale (nessuna scala armonica/melodica); verificato su tutto solo in Chromium headless
const INFO_COLOR = '#db2777';
let infoSel = null;

// Armatura e modo del brano ({ fifths, mode }) dal primo gruppo di istruzioni di OSMD, null se non si leggono. I nomi delle note e le sigle seguono questa tonalità (bemolli con armatura a bemolli).
//TODO: vale l'armatura della prima battuta: un cambio di tonalità a metà brano non cambia i nomi (nessun MusicXML provato ne ha uno)
function osmdKey(osmd) {
  try {
    for (const se of osmd.Sheet.SourceMeasures[0].FirstInstructionsStaffEntries || []) {
      for (const ins of se ? se.Instructions : []) if ('keyType' in ins) return { fifths: ins.keyType, mode: ins.mode === 1 ? 'minor' : 'major' };
    }
  } catch (e) { console.warn('[INFO] armatura non letta da OSMD', e.message); }
  return null;
}

// Dati letti da OSMD per le informazioni: armatura e modo (primo gruppo di istruzioni), chiave di ogni rigo, per ogni bersaglio dito/articolazioni/dinamica e la posizione nello SVG (hits).
function osmdInfoData(osmd, tg, steps, info, boxes) {
  const out = { fifths: null, mode: 'major', clefs: [], hits: tg.map(() => null), extras: tg.map(() => ({ finger: null, articulations: [], dynamic: null })) };
  const ns = window.opensheetmusicdisplay, sm = osmd.Sheet.SourceMeasures;
  const key = osmdKey(osmd);
  if (key) { out.fifths = key.fifths; out.mode = key.mode; }
  try {
    (sm[0].FirstInstructionsStaffEntries || []).forEach((se, st) => (se ? se.Instructions : []).forEach((ins) => {
      if ('clefType' in ins) out.clefs[st] = ['G', 'F', 'C'][ins.clefType] || null;
    }));
  } catch (e) { console.warn('[INFO] chiavi non lette da OSMD', e.message); }
  const dyn = { all: [], byStaff: {} };
  try {
    sm.forEach((m) => (m.staffLinkedExpressions || []).forEach((list, st) => (list || []).forEach((e) => {
      const d = e.instantaneousDynamic;
      if (!d || !e.AbsoluteTimestamp) return;
      const item = { at: e.AbsoluteTimestamp.RealValue * 4, id: ns.DynamicEnum[d.dynamicEnum] };
      dyn.all.push(item); (dyn.byStaff[st] = dyn.byStaff[st] || []).push(item);
    })));
  } catch (e) { console.warn('[INFO] dinamiche non lette da OSMD', e.message); }
  tg.forEach((t, i) => {
    try {
      const gs = info[t.step].gnotes.filter((gn, k) => { const n = steps[t.step].notes[k]; return n.staff === t.staff && !n.rest && !n.tiedFrom; });
      const ves = [...new Set(gs.map((g) => g.sourceNote && g.sourceNote.ParentVoiceEntry).filter(Boolean))];
      const fingers = ves.flatMap((ve) => ve.TechnicalInstructions.filter((x) => x.type === 0).map((x) => x.value));
      out.extras[i] = {
        finger: fingers.length ? [...new Set(fingers)].join('-') : null,
        articulations: [...new Set(ves.flatMap((ve) => ve.Articulations.map((a) => ns.ArticulationEnum[a.articulationEnum])).filter(Boolean))],
        dynamic: T.dynamicAt((dyn.byStaff[t.staff - 1] || []).length ? dyn.byStaff[t.staff - 1] : dyn.all, t.beat),
      };
      const g = gs[0], b = boxes && boxes[info[t.step].measure].staves[t.staff - 1];
      if (g && b) out.hits[i] = { cx: g.PositionAndShape.AbsolutePosition.x * 10, top: b.top, bottom: b.bottom };
    } catch (e) { console.warn('[INFO] dati della nota ' + i + ' non letti da OSMD', e.message); }
  });
  return out;
}

const infoCtx = () => ({ fifths: osmdInfo && osmdInfo.fifths !== null ? osmdInfo.fifths : undefined, mode: osmdInfo ? osmdInfo.mode : 'major', beatsPerBar: ex.beatsPerBar, barStarts, keys: Number($('keys').value) });

// L'elemento sotto il clic (coordinate della finestra): la nota (o il suo nome/sigla) o il simbolo più vicino entro 22 px (bersaglio da 44 px), altrimenti la battuta.
function infoHit(e) {
  const svg = $('score').querySelector('svg');
  if (!svg) return null;
  const x = e.clientX, y = e.clientY, R = 22;
  const dist = (r) => Math.hypot(Math.max(r.left - x, 0, x - r.right), Math.max(r.top - y, 0, y - r.bottom));
  let best = null;
  const cand = (hit, d, pref) => { if (d <= R && (!best || d < best.d || (d === best.d && pref))) best = { hit, d }; };
  if (ex.xml && osmdInfo) {
    targets.forEach((t, i) => {
      const rs = osmdEls[i].map((g) => g.getBoundingClientRect()).filter((r) => r.width);
      if (rs.length) cand({ kind: 'note', i }, Math.min(...rs.map(dist)), true);
    });
    svg.querySelectorAll('text[data-t]').forEach((el) => cand({ kind: 'note', i: Number(el.getAttribute('data-t')) }, dist(el.getBoundingClientRect()), false));
    svg.querySelectorAll('.osmd-dynamic').forEach((el) => cand({ kind: 'symbol', which: 'dynamic', el }, dist(el.getBoundingClientRect()), false));
    svg.querySelectorAll('.vf-clef, .vf-keysignature, .vf-timesignature').forEach((el) => {
      const m = /^osmd-m(\d+)-(\d+)$/.exec((el.closest('g[id^="osmd-m"]') || {}).id || '');
      const which = el.classList.contains('vf-clef') ? 'clef' : el.classList.contains('vf-keysignature') ? 'key' : 'time';
      cand({ kind: 'symbol', which, el, bar: m ? Number(m[1]) : 0, staff: m ? Number(m[2]) : 0 }, dist(el.getBoundingClientRect()), false);
    });
  }
  if (best) return best.hit;
  const ctm = svg.getScreenCTM();
  if (!bars || !ctm) return null;
  const pt = svg.createSVGPoint(); pt.x = x; pt.y = y;
  const p = pt.matrixTransform(ctm.inverse()), i = T.barAt(bars, p.x, p.y, 30);
  return i >= 0 ? { kind: 'bar', i } : null;
}

function clearInfoMark() { document.querySelectorAll('#score .infomark').forEach((el) => el.remove()); }
// Riquadro rosa (non è un colore dei tempi) intorno all'elemento scelto, in coordinate dello SVG.
function drawInfoMark(r) {
  clearInfoMark();
  const svg = $('score').querySelector('svg');
  if (!svg || !r) return;
  const el = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
  el.setAttribute('class', 'infomark'); el.setAttribute('x', r.x); el.setAttribute('y', r.y); el.setAttribute('width', r.w); el.setAttribute('height', r.h); el.setAttribute('rx', 6);
  el.setAttribute('fill', INFO_COLOR); el.setAttribute('fill-opacity', '.10'); el.setAttribute('stroke', INFO_COLOR); el.setAttribute('stroke-width', '2'); el.setAttribute('pointer-events', 'none');
  svg.insertBefore(el, svg.firstChild);
}

// Pannello: titolo, righe etichetta/testo e, se ci sono note, una tastiera con i loro tasti illuminati (rosa).
function renderInfoPanel(d, midis) {
  $('infotitle').textContent = d.title;
  const dl = $('inforows');
  dl.textContent = '';
  d.rows.forEach(([k, v]) => {
    const dt = document.createElement('dt'), dd = document.createElement('dd');
    dt.textContent = k; dd.textContent = v;
    dl.append(dt, dd);
  });
  $('infopanel').hidden = false;
  const kb = $('infokb'), n = Number($('keys').value);
  kb.hidden = !midis.length;
  if (midis.length) {
    buildKeyboard(kb, n, false, midis[Math.floor(midis.length / 2)]);
    midis.forEach((m) => kb.querySelectorAll(`[data-midi="${m}"]`).forEach((g) => g.classList.add('info-hl')));
  }
}

function showInfo(hit) {
  if (!hit) return;
  infoSel = hit;
  const ctx = infoCtx(), svg = $('score').querySelector('svg');
  let d, midis = [], mark = null;
  if (hit.kind === 'note') {
    const t = targets[hit.i], x = osmdInfo.extras[hit.i], h = osmdInfo.hits[hit.i];
    let prev = null;
    for (let j = hit.i - 1; j >= 0 && !prev; j--) if (targets[j].part === t.part && targets[j].staff === t.staff && targets[j].beat < t.beat && !targets[j].chord) prev = { midi: targets[j].midi };
    const c = { ...ctx, prev, finger: x.finger, articulations: x.articulations, dynamic: x.dynamic, clef: osmdInfo.clefs[t.staff - 1] || undefined };
    d = t.chord ? T.chordDetail(t, c) : T.noteInfo(t, c);
    midis = t.midis;
    if (h) { const up = t.chord && t.part === 'bass' ? 28 : 12; mark = { x: h.cx - 16, y: h.top - up, w: 32, h: h.bottom - h.top + up + 34 }; }
  } else if (hit.kind === 'symbol') {
    const clef = osmdInfo.clefs[hit.staff] || undefined;
    const dyn = hit.which === 'dynamic' ? T.dynamicInfo(hit.el.textContent.trim()) : null;
    const s = dyn ? { title: `Dinamica: ${dyn.id} (${dyn.name})`, text: `${dyn.text}. Vale per le note che seguono, fino alla prossima dinamica.` } : T.symbolInfo(hit.which, { clef, fifths: ctx.fifths, mode: ctx.mode, timeSig: ex.timeSig });
    d = s ? { title: s.title, rows: [['Cos\'è', s.text]] } : { title: 'Simbolo', rows: [['Cos\'è', 'Nessuna spiegazione disponibile per questo simbolo.']] };
    const b = hit.el.getBBox();
    mark = { x: b.x - 4, y: b.y - 4, w: b.width + 8, h: b.height + 8 };
  } else {
    d = T.barInfo(targets, barStarts, totalBeats, hit.i + 1, ctx);
    const b = bars && bars[hit.i];
    if (b) mark = { x: b.left, y: b.top - 18, w: b.right - b.left, h: b.bottom - b.top + 52 };
    midis = [];
  }
  renderInfoPanel(d, midis);
  if (svg) drawInfoMark(mark);
}

function infoClose() { infoSel = null; $('infopanel').hidden = true; clearInfoMark(); }
function applyInfoMode() { $('infohint').hidden = !infoOn(); if (!infoOn()) infoClose(); }
$('info').onchange = applyInfoMode;

