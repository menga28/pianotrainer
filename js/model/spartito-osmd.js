// ---------- Spartito da file MusicXML (OSMD)
//TODO: i passi si leggono dal cursore di OSMD (cursor.Iterator, NotesUnderCursor); una nota legata a due note (catena di legature) non è provata (più voci sullo stesso rigo sì, con un file di prova: due voci, pausa in una voce, abbellimento ignorato); vedi anche targetsFromSteps in trainer.js
function stepsFromOsmd(osmd) {
  const cur = osmd.cursor, steps = [], info = [];
  cur.show(); cur.reset();
  const it = cur.Iterator;
  while (!it.EndReached) {
    // Gli abbellimenti (IsGraceNote) stanno nello stesso passo della nota principale ma non si suonano: fuori da note e disegni (gli indici restano allineati).
    const all = cur.NotesUnderCursor(), allG = cur.GNotesUnderCursor(), keep = all.map((n, k) => k).filter((k) => !all[k].IsGraceNote);
    const ns = keep.map((k) => all[k]), gs = keep.map((k) => allG[k]);
    steps.push({ time: it.CurrentSourceTimestamp.RealValue, notes: ns.map((n) => ({
      halfTone: n.halfTone, length: n.Length.RealValue, rest: n.isRest(),
      staff: n.ParentStaffEntry.ParentStaff.idInMusicSheet + 1, tiedFrom: !!(n.NoteTie && n.NoteTie.StartNote !== n),
    })) });
    info.push({ measure: it.CurrentMeasureIndex, gnotes: gs });
    it.moveToNext();
  }
  cur.reset(); cur.hide();
  // OSMD segue «D.C. al Fine» e i ritornelli: il giro dopo il salto non si legge (lo spartito resta come stampato)
  //TODO: il giro del «D.C. al Fine» (battute 1-8 di Dinah dopo la 16) non si suona né si valuta: serve un calendario di passi con ripresa (fase 2)
  const n = T.firstPassLength(info.map((x) => x.measure));
  steps.length = n; info.length = n;
  return { steps, info };
}

//TODO: gli id dei gruppi SVG delle misure (osmd-m<battuta>-<rigo>) sono un dettaglio interno di OSMD 3.0.0: se mancano, cursore e nomi sotto le note spariscono (lo spartito e la valutazione restano); da ricontrollare a ogni aggiornamento di OSMD
function osmdBoxes(svg, nMeasures, nStaves) {
  const boxes = [];
  for (let mi = 0; mi < nMeasures; mi++) {
    const bs = [];
    for (let st = 0; st < nStaves; st++) {
      const g = svg.querySelector(`#osmd-m${mi}-${st}`);
      if (!g) return null;
      const b = g.getBBox();
      bs.push({ left: b.x, right: b.x + b.width, top: b.y, bottom: b.y + b.height });
    }
    boxes.push({ staves: bs, left: Math.min(...bs.map((b) => b.left)), right: Math.max(...bs.map((b) => b.right)), top: Math.min(...bs.map((b) => b.top)), bottom: Math.max(...bs.map((b) => b.bottom)) });
  }
  return boxes;
}

//TODO: timeSig e beatsPerBar della voce di SPARTITI sono confrontati con il file MusicXML solo da test.js (per i file di spartiti/), non a runtime: un file caricato da altrove con un tempo diverso darebbe battiti e metronomo sbagliati senza avvisi; il bpm non è confrontabile (il file non lo dice)
async function loadOsmd(entry, seq) {
  const res = await fetch(entry.xml);
  if (!res.ok) throw new Error(`${entry.xml}: risposta ${res.status}`);
  const xml = await res.text();
  if (seq !== loadSeq) return null;
  const box = $('score');
  box.innerHTML = '';
  const osmd = new opensheetmusicdisplay.OpenSheetMusicDisplay(box, { autoResize: false, drawTitle: false, drawPartNames: false, autoBeam: true, followCursor: false, drawMeasureNumbers: false });
  await osmd.load(xml);
  if (seq !== loadSeq) return null;
  osmd.EngravingRules.MinimumStaffLineDistance = 12; // tra i righi stanno i due nomi sotto la melodia e la sigla sopra l'accordo di sinistra: con meno spazio si coprono
  osmd.EngravingRules.MinimumDistanceBetweenSystems = 12; // tra due righe di sistema stanno i nomi sotto il basso (anche impilati su 3 righe, es. Dinah) e «Fine»/«D.C. al Fine»: OSMD non conosce i nomi e li lascerebbe toccare «Fine»
  osmd.EngravingRules.NewSystemAtXMLNewSystemAttribute = true;
  osmd.EngravingRules.StretchLastSystemLine = true;
  osmdW = box.clientWidth;
  osmd.render();
  const svg = box.querySelector('svg');
  if (!svg) throw new Error('OSMD non ha disegnato lo spartito (contenitore nascosto o senza larghezza)');
  svg.style.width = '100%'; svg.style.height = 'auto'; svg.removeAttribute('width'); svg.removeAttribute('height');
  const { steps, info } = stepsFromOsmd(osmd);
  const tg = T.targetsFromSteps(steps);
  if (!tg.length) throw new Error('lo spartito non contiene note da suonare');
  const sm = osmd.Sheet.SourceMeasures, nStaves = osmd.Sheet.Instruments.reduce((n, i) => n + i.Staves.length, 0);
  const els = tg.map((t) => info[t.step].gnotes
    .filter((g, k) => { const n = steps[t.step].notes[k]; return n.staff === t.staff && !n.rest && !n.tiedFrom; })
    .map((g) => g.getSVGGElement()).filter(Boolean));
  const X = (g) => g.PositionAndShape.AbsolutePosition.x * 10;
  let anchors = [], staveYs = [];
  const tonality = osmdKey(osmd);
  const boxes = osmdBoxes(svg, sm.length, nStaves);
  if (boxes) {
    const per = sm.map(() => []);
    steps.forEach((st, i) => { const k = T.anchorNote(st.notes), g = info[i].gnotes[k]; if (g) per[info[i].measure].push({ beat: st.time * 4, x: X(g) }); });
    if (per.every((pts) => pts.length)) {
      per.forEach((pts, mi) => pts.push({ beat: (sm[mi].AbsoluteTimestamp.RealValue + sm[mi].Duration.RealValue) * 4, x: boxes[mi].right }));
      const rows = [];
      boxes.forEach((b, mi) => { if (!rows.length || b.left < boxes[mi - 1].left) rows.push([]); rows[rows.length - 1].push(mi); });
      rows.forEach((r) => anchors.push(...T.bridgeAnchors(r.map((mi) => per[mi]), r.length)));
      staveYs = boxes.map((b) => ({ top: b.top + 4, bottom: b.bottom - 4 }));
    } else anchors = [];
    const labs = [];
    tg.forEach((t, ti) => {
      const g = info[t.step].gnotes.find((gn, k) => steps[t.step].notes[k].staff === t.staff && !steps[t.step].notes[k].rest);
      const b = boxes[info[t.step].measure].staves[t.staff - 1];
      if (!g || !b) return;
      const x = X(g);
      if (t.chord && t.part === 'bass') { const sym = T.chordSymbol(t.midis, tonality); if (sym) noteLabel(svg, x, b.top - 6, sym, true, '17', ti); }
      // un accordo riconosciuto ha le note con la lettera del loro grado (come la sigla e il pannello); le altre note i nomi della tonalità
      const an = t.chord ? T.chordAnalysis(t.midis, tonality) : null;
      labs.push({ ti, x, key: t.staff + ':' + b.top, y: b.bottom + 14,
        en: an ? an.notes.map((n) => n.name) : t.midis.map((m) => T.noteNameIn(m, tonality && tonality.fifths, tonality && tonality.mode)),
        it: an ? an.notes.map((n) => n.nameIt) : t.midis.map((m) => T.noteNameItIn(m, tonality && tonality.fifths, tonality && tonality.mode)) });
    });
    // Lo spazio di un'etichetta è la distanza dalla nota vicina sullo stesso rigo: se l'accordo scritto su una riga («D4+F#4») non ci sta, le note vanno una per riga (prima i nomi inglesi, poi quelli italiani)
    const byRow = {};
    labs.forEach((l) => (byRow[l.key] = byRow[l.key] || []).push(l));
    Object.values(byRow).forEach((row) => {
      row.sort((a, b2) => a.x - b2.x);
      const singles = [];
      let scale = 1;
      row.forEach((l, i) => {
        const avail = Math.min(i ? l.x - row[i - 1].x : Infinity, i < row.length - 1 ? row[i + 1].x - l.x : Infinity);
        const one = [noteLabel(svg, l.x, l.y, l.en.join('+'), true, undefined, l.ti), noteLabel(svg, l.x, l.y + 13, l.it.join('+'), false, undefined, l.ti)];
        const wide = Math.max(...one.map((e) => e.getBBox().width));
        if (l.en.length > 1 && wide > avail - 4) {
          one.forEach((e) => e.remove());
          const lines = [...l.en.map((n, k) => noteLabel(svg, l.x, l.y + 12 * k, n, true, undefined, l.ti)), ...l.it.map((n, k) => noteLabel(svg, l.x, l.y + 12 * (l.en.length + k) + 1, n, false, undefined, l.ti))];
          singles.push(lines); scale = Math.min(scale, (avail - 3) / Math.max(...lines.map((e) => e.getBBox().width)));
        } else { singles.push(one); scale = Math.min(scale, (avail - 3) / wide); }
      });
      // una sola dimensione per tutte le etichette del rigo (sotto 8,5 non si leggerebbe comunque meglio)
      if (scale < 1) singles.forEach((one) => one.forEach((e) => e.setAttribute('font-size', String(Math.max(8.5, 11 * scale)))));
    });
  }
  const beamSegs = beamParts(svg, els);
  const pl = document.createElementNS('http://www.w3.org/2000/svg', 'line');
  pl.setAttribute('stroke', '#15171c'); pl.setAttribute('stroke-width', '3'); pl.setAttribute('stroke-linecap', 'round'); pl.setAttribute('opacity', '.6');
  pl.setAttribute('display', 'none');
  svg.appendChild(pl);
  const last = sm[sm.length - 1];
  const r6 = (x) => Math.round(x * 1e6) / 1e6;
  const infoData = osmdInfoData(osmd, tg, steps, info, boxes);
  return { info: infoData, targets: tg, playNotes: T.playbackNotes(steps), els, beamSegs, anchors, staveYs, playEl: pl, bars: boxes ? boxes.map((b) => ({ left: b.left, right: b.right, top: b.top, bottom: b.bottom })) : null, barStarts: sm.map((m) => r6(m.AbsoluteTimestamp.RealValue * 4)), totalBeats: (last.AbsoluteTimestamp.RealValue + last.Duration.RealValue) * 4 };
}

// Nelle note legate l'asta e la trave non stanno nel gruppo della nota: sono elementi a parte (path.vf-stem fuori da .vf-stavenote e path.vf-beam).
// L'asta si assegna alla nota la cui testa le sta sotto (T.stemOwner); la trave si copia sopra l'originale, una copia per nota, ritagliata sulla metà di trave
// intorno alla sua asta (T.beamClips). Le aste senza nota da colorare (note legate dalla precedente) dividono la trave ma restano nere come la loro testa.
// Ritorna [{ el, i }]: elementi da colorare come la nota i.
// Verificato in Chromium headless (vedi docs/claude/spartiti-osmd.md): crome e semicrome (doppia trave, uncini, puntate), accordi anche con seconde, pause nel gruppo, rigo del basso,
// terzine, due voci sullo stesso rigo, note legate (anche a catena). OSMD 3.0.0 non disegna travi tra battute né tra righe (anche se il MusicXML le chiede).
//TODO: travi tra righe diverse (sistemi), travi tra i due righi (cross-staff) e note con le aste di versi opposti nella stessa trave non provate: OSMD 3.0.0 non le disegna dal MusicXML provato, da ricontrollare se si aggiorna OSMD
function beamParts(svg, els) {
  const NS = 'http://www.w3.org/2000/svg', parts = [], stems = [];
  const heads = els.map((gs) => gs.flatMap((g) => [...g.querySelectorAll('path.vf-notehead')].map((h) => h.getBBox())));
  svg.querySelectorAll('path.vf-stem').forEach((el) => {
    if (el.closest('.vf-stavenote')) return;
    const sb = el.getBBox(), st = { x: sb.x + sb.width / 2, y1: sb.y, y2: sb.y + sb.height };
    const i = T.stemOwner(st, heads);
    if (i !== null) parts.push({ el, i });
    stems.push({ ...st, i });
  });
  let defs = null, n = 0;
  svg.querySelectorAll('path.vf-beam').forEach((beam) => {
    const bb = beam.getBBox();
    const near = stems.filter((st) => st.y1 <= bb.y + bb.height + 2 && st.y2 >= bb.y - 2);
    T.beamClips(bb, near).forEach((c) => {
      if (!defs) { defs = document.createElementNS(NS, 'defs'); svg.insertBefore(defs, svg.firstChild); }
      const id = 'beamclip' + (n++), cp = document.createElementNS(NS, 'clipPath'), r = document.createElementNS(NS, 'rect');
      cp.setAttribute('id', id);
      r.setAttribute('x', c.from); r.setAttribute('y', bb.y - 2); r.setAttribute('width', c.to - c.from); r.setAttribute('height', bb.height + 4);
      cp.appendChild(r); defs.appendChild(cp);
      const copy = beam.cloneNode(false);
      copy.removeAttribute('id'); copy.setAttribute('class', 'beamseg'); copy.setAttribute('clip-path', `url(#${id})`);
      beam.after(copy);
      parts.push({ el: copy, i: c.i });
    });
  });
  return parts;
}

// OSMD non disegna in un contenitore nascosto (larghezza 0): se il caricamento è fallito con la scheda Pratica chiusa si rifà quando si riapre.
let scoreFailedHidden = false;
function scoreError(entry, e) {
  scoreFailedHidden = $('tab-pratica').hidden;
  const msg = `Impossibile caricare lo spartito «${entry.name}»: ${e.message}. Se hai aperto il file direttamente, avvia il server locale (python3 -m http.server 8000) e apri http://localhost:8000.`;
  $('score').textContent = msg;
  setStatus(msg);
  log(msg);
}

