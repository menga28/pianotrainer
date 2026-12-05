function paintOsmd() {
  targets.forEach((t, i) => {
    const c = colorOf(i);
    if (osmdPainted[i] === c) return;
    osmdPainted[i] = c;
    osmdEls[i].forEach((g) => g.querySelectorAll('path').forEach((p) => { p.setAttribute('fill', c); p.setAttribute('stroke', c); }));
  });
  beamSegs.forEach((b) => { const c = colorOf(b.i); if (b.el.getAttribute('fill') !== c) { b.el.setAttribute('fill', c); b.el.setAttribute('stroke', c); } });
}

function colorOf(i) {
  if (listenRun) return listenKey && listenKey.split(',').includes(String(i)) ? COLORS.current : COLORS.idle;
  if (!T.inHands(targets[i], session ? session.hands : handsNow())) return COLORS.off;
  if (session) {
    const r = session.results[i];
    if (r.status === 'skipped') return COLORS.idle;
    if (r.status !== 'pending') return COLORS[r.status];
    if (r.wrong.length) return COLORS.wrong;
    if (running && T.focusOf(session.targets, session.results).includes(i)) return COLORS.current;
  } else if (mode === 'wait' && running && T.firstGroup(targets, fromBeatNow(), toBeatNow(), handsNow()).includes(targets[i])) return COLORS.current;
  return COLORS.idle;
}

//TODO: etichette dei nomi note (C4 / Do4) verificate solo a riposo in Chromium headless: a 390px sono molto piccole (come tutto lo spartito), da valutare su telefono vero e durante un esercizio
//TODO: spartito di Teoria (chiave a sinistra e barra finale a destra fisse, note che scorrono in mezzo) verificato solo in Chromium headless: da guardare su telefono e con 88 tasti (molte linee addizionali); la nota illuminata dipende da getSVGElement() di VexFlow 4.2.5
function renderTheoryStaff(n) {
  const VF = Vex.Flow, L = T.keyboardLayout(n), box = $('theorystaff');
  box.innerHTML = '';
  const SP = 42, X0 = 24, clefW = 60, RW = 14, MW = n * SP + 20;
  const step = (m) => (Math.floor(m / 12) - 1) * 7 + [0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6][m % 12];
  const topExtra = Math.max(0, (step(L.high) - 38) * 5) + 10, botExtra = Math.max(0, (18 - step(L.low)) * 5) + 10;
  const tY = 20 + topExtra - 40, bY = tY + 160;
  const lab1 = bY + 80 + botExtra + 22, lab2 = lab1 + 14, H = lab2 + 12;
  const part = (cls, w) => {
    const div = document.createElement('div'); div.className = cls; box.appendChild(div);
    const r = new VF.Renderer(div, VF.Renderer.Backends.SVG);
    r.resize(w, H);
    const sv = div.querySelector('svg');
    sv.setAttribute('viewBox', `0 0 ${w} ${H}`);
    sv.style.width = w + 'px'; sv.style.height = H + 'px'; sv.style.maxWidth = 'none';
    return { div, svg: sv, ctx: r.getContext() };
  };
  const NONE = VF.Barline.type.NONE;
  const left = part('stl', X0 + clefW), mid = part('stm', MW), right = part('str', RW);
  const svg = mid.svg, ctx = mid.ctx;
  const lt = new VF.Stave(X0, tY, clefW).setEndBarType(NONE).addClef('treble'), lb = new VF.Stave(X0, bY, clefW).setEndBarType(NONE).addClef('bass');
  lt.setContext(left.ctx).draw(); lb.setContext(left.ctx).draw();
  new VF.StaveConnector(lt, lb).setType(VF.StaveConnector.type.BRACE).setContext(left.ctx).draw();
  new VF.StaveConnector(lt, lb).setType(VF.StaveConnector.type.SINGLE_LEFT).setContext(left.ctx).draw();
  const treble = new VF.Stave(0, tY, MW).setBegBarType(NONE).setEndBarType(NONE), bass = new VF.Stave(0, bY, MW).setBegBarType(NONE).setEndBarType(NONE);
  treble.setContext(ctx).draw(); bass.setContext(ctx).draw();
  const rt = new VF.Stave(0, tY, RW).setBegBarType(NONE).setEndBarType(VF.Barline.type.END), rb = new VF.Stave(0, bY, RW).setBegBarType(NONE).setEndBarType(VF.Barline.type.END);
  rt.setContext(right.ctx).draw(); rb.setContext(right.ctx).draw();
  new VF.StaveConnector(rt, rb).setType(VF.StaveConnector.type.SINGLE_RIGHT).setContext(right.ctx).draw();
  const tn = [], bn = [], real = [];
  L.keys.forEach((k) => {
    const m = k.midi, nm = T.noteName(m), up = m >= 60;
    const key = nm.replace(/^([A-G])(#?)(\d+)$/, (x, a, b, c) => a.toLowerCase() + b + '/' + c);
    const note = new VF.StaveNote({ keys: [key], duration: 'q', clef: up ? 'treble' : 'bass' });
    if (nm.includes('#')) note.addModifier(new VF.Accidental('#'));
    (up ? tn : bn).push(note); (up ? bn : tn).push(new VF.GhostNote({ duration: 'q' }));
    real.push({ m, note });
  });
  const vt = new VF.Voice({ num_beats: n, beat_value: 4 }).setStrict(false).addTickables(tn);
  const vb = new VF.Voice({ num_beats: n, beat_value: 4 }).setStrict(false).addTickables(bn);
  new VF.Formatter().joinVoices([vt]).joinVoices([vb]).format([vt, vb], n * SP - 10);
  vt.draw(ctx, treble); vb.draw(ctx, bass);
  real.forEach(({ m, note }) => {
    const el = note.getSVGElement();
    if (el) { el.classList.add('sn'); el.setAttribute('data-midi', m); }
    const x = (note.getNoteHeadBeginX() + note.getNoteHeadEndX()) / 2;
    [[T.noteNameBoth(m), lab1, true], [T.noteNameItBoth(m), lab2, false]].forEach(([txt, y, bold]) => {
      const t = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      t.setAttribute('x', x); t.setAttribute('y', y); t.setAttribute('text-anchor', 'middle'); t.setAttribute('font-size', txt.includes('/') ? '9.5' : '10.5');
      t.setAttribute('font-weight', bold ? '700' : '400'); t.setAttribute('fill', bold ? '#333' : '#777'); t.setAttribute('font-family', 'system-ui, sans-serif');
      t.setAttribute('class', 'sn'); t.setAttribute('data-midi', m); t.textContent = txt;
      svg.appendChild(t);
    });
  });
  const kc = real.find((r) => r.m === 60);
  mid.div.scrollLeft = kc ? kc.note.getNoteHeadBeginX() - mid.div.clientWidth / 2 : 0;
  held.forEach((m) => setPressed(m, true));
}

