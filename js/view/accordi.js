function applyChordHl() {
  document.querySelectorAll('#keyboard .chord').forEach((g) => g.classList.remove('chord'));
  const info = chordInfoSel(), n = Number($('keys').value), out = T.outOfRange(info.midis, n);
  info.midis.forEach((m) => document.querySelectorAll(`#keyboard [data-midi="${m}"]`).forEach((g) => g.classList.add('chord')));
  document.querySelectorAll('#chordstaves .staffpick').forEach((b) => {
    const clef = b.dataset.clef, ci = chordInfoSel(chordSel.id, chordSel.inv, clef);
    b.setAttribute('aria-pressed', String(clef === chordSel.clef));
    b.setAttribute('aria-label', `Rigo in chiave di ${clef === 'bass' ? 'basso' : 'violino'}: accordo ${ci.symbol}, note ${ci.notes.join(', ')}. ${clef === chordSel.clef ? 'Mostrato sulla tastiera.' : 'Tocca per mostrarlo sulla tastiera.'}`);
    renderChordStaff(ci, clef, b.querySelector('.stbox'));
  });
  const type = T.CHORD_TYPES.find((c) => c.id === chordSel.id), box = $('chordinfo');
  const line = (cls, text) => { const d = document.createElement('div'); d.className = cls; d.textContent = text; box.appendChild(d); };
  box.textContent = '';
  line('main', `${info.symbol} = ${info.nameIt}, ${info.inversionIt}: ${info.notes.join(' – ')} (${info.notesIt.join(' – ')})`
    + (out.length ? `. Con ${n} tasti non arrivi a: ${out.map((m) => T.noteNameBoth(m)).join(', ')}` : ''));
  line('sub', `Formula: ${type.degrees} (${type.intervals.slice(1).map((v, k) => v - type.intervals[k]).join(' + ')} semitoni). ${type.color}`);
  if (info.readAs) line('sub', `Le stesse note, lette dal programma (come sopra il rigo del basso), si chiamano ${info.readAs}.`);
}
function revealChord() {
  const ms = chordInfoSel().midis, m = ms[Math.floor(ms.length / 2)];
  const box = $('keyboard'), el = box.querySelector(`g[data-midi="${m}"]`);
  if (el) revealIn(box, el);
}

// Pentagramma dell'accordo scelto: le sue note impilate (si suonano insieme) nella chiave data ('bass' = mano sinistra, come l'accordo di accompagnamento negli spartiti con due righi; 'treble'), con la sigla sopra, dentro box.
function renderChordStaff(info, clef, box) {
  box.innerHTML = '';
  try {
    const VF = Vex.Flow, W = 230, H = 200, NONE = VF.Barline.type.NONE;
    const r = new VF.Renderer(box, VF.Renderer.Backends.SVG);
    r.resize(W, H);
    const ctx = r.getContext(), st = new VF.Stave(8, 70, W - 16).addClef(clef).setEndBarType(NONE);
    st.setContext(ctx).draw();
    const keys = info.pitches.map((p) => p.replace(/^([A-G])(#{0,2}|b{0,2})(\d+)$/, (x, l, a, o) => l.toLowerCase() + a + '/' + o));
    const note = new VF.StaveNote({ keys, duration: 'w', clef });
    info.pitches.forEach((p, i) => { const a = /^[A-G](#{1,2}|b{1,2})/.exec(p); if (a) note.addModifier(new VF.Accidental(a[1]), i); });
    const voice = new VF.Voice({ num_beats: 4, beat_value: 4 }).setStrict(false).addTickables([note]);
    new VF.Formatter().joinVoices([voice]).format([voice], 100);
    voice.draw(ctx, st);
    const svg = box.querySelector('svg'), t = document.createElementNS('http://www.w3.org/2000/svg', 'text');
    t.setAttribute('x', (note.getNoteHeadBeginX() + note.getNoteHeadEndX()) / 2); t.setAttribute('text-anchor', 'middle'); t.setAttribute('font-size', '22'); t.setAttribute('font-weight', '700');
    t.setAttribute('font-family', 'system-ui, sans-serif'); t.setAttribute('fill', '#15171c'); t.textContent = info.symbol;
    svg.appendChild(t);
    const ys = note.getYs(), top = Math.max(0, Math.min(st.getYForLine(0), ...ys) - 44), bottom = Math.min(H, Math.max(st.getYForLine(4), ...ys) + 24);
    t.setAttribute('y', top + 26);
    svg.setAttribute('viewBox', `0 ${top} ${W} ${bottom - top}`); svg.removeAttribute('width'); svg.removeAttribute('height'); svg.style.width = '340px'; svg.style.maxWidth = '100%'; svg.style.height = 'auto'; svg.style.display = 'block'; svg.style.pointerEvents = 'none';
    svg.setAttribute('aria-hidden', 'true');
  } catch (e) {
    console.error('[TEORIA] disegno dello spartito dell\'accordo fallito', e);
    box.textContent = `Non riesco a disegnare lo spartito dell'accordo (${e.message}).`;
  }
}
//TODO: selezione dei righi e dei rivolti provata solo con clic e Invio sintetici in Chromium headless (non con touch, lettore di schermo e tastiera vera).
function renderChords() {
  chordSel.inv = Math.min(chordSel.inv, T.maxInversion(chordSel.id));
  $('chordinv').innerHTML = T.INVERSIONS_IT.slice(0, T.maxInversion(chordSel.id) + 1).map((nm, k) => `<button type="button" data-inv="${k}" aria-pressed="${k === chordSel.inv}">${nm[0].toUpperCase() + nm.slice(1)}</button>`).join('');
  // le schede mostrano sempre lo stato fondamentale: il rivolto scelto compare nella riga qui sotto, nello spartito e sulla tastiera
  $('chords').innerHTML = T.CHORD_TYPES.map((c) => {
    const i = chordInfoSel(c.id, 0), steps = c.intervals.slice(1).map((v, k) => v - c.intervals[k]).join(' + ');
    return `<button type="button" data-id="${c.id}" aria-pressed="${c.id === chordSel.id}"><span class="sym">${i.symbol}</span><span class="nm">${i.nameIt}</span><span class="nt">${i.notes.join(' ')} · ${i.notesIt.join(' ')}</span><span class="nt">${c.degrees} · ${steps} semitoni</span></button>`;
  }).join('');
  applyChordHl();
}
$('chordinv').onclick = (e) => {
  const b = e.target.closest('button[data-inv]');
  if (!b) return;
  chordSel.inv = Number(b.dataset.inv);
  renderChords();
  revealChord();
};
$('chords').onclick = (e) => {
  const b = e.target.closest('button[data-id]');
  if (!b) return;
  chordSel.id = b.dataset.id;
  renderChords();
  revealChord();
};
for (let pc = 0; pc < 12; pc++) $('chordroot').add(new Option(T.CHORD_ROOTS[pc] + ' · ' + T.syllableOf(T.CHORD_ROOTS[pc]), pc));
$('chordstaves').onclick = (e) => {
  const b = e.target.closest('button[data-clef]');
  if (!b) return;
  chordSel.clef = b.dataset.clef;
  renderChords();
  revealChord();
};
$('chordroot').onchange = () => { chordSel.pc = Number($('chordroot').value); renderChords(); revealChord(); };

