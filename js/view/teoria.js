// ===== Teoria: intervalli, scale, tonalità, tempo, dinamiche (inizio) =====
// Un render<Argomento> per argomento, registrato in TEO_RENDER; showTopic chiama teoShow(id). La logica (note, intervalli, armature, battute) è in trainer.js, blocco «Teoria».
//TODO: argomenti Intervalli, Scale, Tonalità, Tempo, Dinamiche verificati solo in Chromium headless (1100px e 390px): da guardare su telefono e tablet veri; la scelta di tonica/tipo/intervallo non si ricorda dopo il ricaricamento (non è in sanitizeSettings)
//TODO: nessun suono (le note scelte non si ascoltano) e nessuna diteggiatura delle scale: servirebbero una tabella verificata per ogni tonalità e l'uscita audio (oggi solo metronomo e anteprima dell'esercizio)
const TNS = 'http://www.w3.org/2000/svg';
const TEO_TONICS = ['C', 'C#', 'Db', 'D', 'D#', 'Eb', 'E', 'F', 'F#', 'Gb', 'G', 'G#', 'Ab', 'A', 'A#', 'Bb', 'B'];
const teoSel = { scale: { tonic: 'C', type: 'maj', clef: 'treble' }, iv: { start: 'C', id: 'M3', clef: 'treble' }, key: { fifths: 0, clef: 'treble' }, time: { ts: '4/4', bpm: 60 } };
let thl = null; // tasti da illuminare nell'argomento aperto: { midis, tonics: Set, labels: { midi: grado } }
const pn = (s) => T.prettyNote(s);
const syl = (n) => T.syllableOf(n);
const degGlyph = (s) => String(s).replace(/#/g, '♯').replace(/b/g, '♭');
const vfAcc = (a) => (a > 0 ? '#'.repeat(a) : a < 0 ? 'b'.repeat(-a) : null);
const keyOfPitch = (p) => `${p.letter.toLowerCase()}${vfAcc(p.acc) || ''}/${p.octave}`;
const countText = (f) => (f === 0 ? '0' : Math.abs(f) + (f > 0 ? '♯' : '♭'));
const signWord = (f) => (f > 0 ? 'diesis' : Math.abs(f) === 1 ? 'bemolle' : 'bemolli');
const teoEsc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// Pentagramma di note per questi argomenti. o = { clef, keySig, timeSig, notes: [{ keys, acc, dur, labels, art, color }], beams: [[i, j, k]], heads: [{ from, to, text }], spacing, aria, after(ctx) }.
// labels: una riga di testo per voce sotto il rigo (stringa o { t, bold, italic, fill }); ritorna { svg, xs, W, H }. Il rigo ha la sua larghezza: il riquadro .tstaff scorre se è più largo dello schermo.
function teoStaff(box, o) {
  const VF = Vex.Flow, clef = o.clef || 'treble', TOP = clef === 'treble' ? 38 : 26, BOT = TOP - 8, SP = o.spacing || 44;
  const dp = (k) => { const m = /^([a-g])[#b]*\/(\d)$/.exec(k); return Number(m[2]) * 7 + 'cdefgab'.indexOf(m[1]); };
  const poss = o.notes.flatMap((n) => n.keys.map(dp));
  const above = (Math.max(TOP, ...poss) - TOP) * 5, below = (BOT - Math.min(BOT, ...poss)) * 5;
  const rows = Math.max(0, ...o.notes.map((n) => (n.labels || []).length)), padTop = o.heads ? 32 : o.notes.some((n) => n.art) ? 28 : 14;
  const topY = padTop + above, botY = topY + 40, lab0 = botY + below + 24, H = lab0 + Math.max(0, rows - 1) * 14 + (rows ? 12 : 6);
  box.innerHTML = '';
  const r = new VF.Renderer(box, VF.Renderer.Backends.SVG), ctx = r.getContext();
  const st = new VF.Stave(2, topY - 40, 800).addClef(clef);
  if (o.keySig) st.addKeySignature(o.keySig);
  if (o.timeSig) st.addTimeSignature(o.timeSig);
  const noteW = o.notes.length * SP, W = Math.ceil(st.getNoteStartX() + noteW + 16);
  st.setWidth(W - 4);
  r.resize(W, H);
  st.setContext(ctx).draw();
  const vf = o.notes.map((n) => {
    const note = new VF.StaveNote({ keys: n.keys, duration: n.dur || 'q', clef, auto_stem: true });
    (n.acc || []).forEach((a, i) => { if (a) note.addModifier(new VF.Accidental(a), i); });
    if (/d$/.test(n.dur || '')) VF.Dot.buildAndAttach([note], { all: true });
    if (n.art) note.addModifier(new VF.Articulation(n.art).setPosition(n.artBelow ? VF.Modifier.Position.BELOW : VF.Modifier.Position.ABOVE), 0);
    if (n.color) note.setStyle({ fillStyle: n.color, strokeStyle: n.color });
    return note;
  });
  const voice = new VF.Voice({ num_beats: o.notes.length, beat_value: 4 }).setStrict(false).addTickables(vf);
  const beams = (o.beams || []).map((idx) => new VF.Beam(idx.map((i) => vf[i])));
  new VF.Formatter().joinVoices([voice]).format([voice], noteW);
  voice.draw(ctx, st);
  beams.forEach((b) => b.setContext(ctx).draw());
  const svg = box.querySelector('svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.removeAttribute('width'); svg.removeAttribute('height');
  svg.style.width = W + 'px'; svg.style.height = H + 'px';
  const xs = vf.map((n) => (n.getNoteHeadBeginX() + n.getNoteHeadEndX()) / 2);
  const text = (x, y, t, s = {}) => {
    const e = document.createElementNS(TNS, 'text');
    e.setAttribute('x', x); e.setAttribute('y', y); e.setAttribute('text-anchor', 'middle'); e.setAttribute('font-size', s.size || 10.5);
    e.setAttribute('font-weight', s.bold ? '700' : '400'); e.setAttribute('fill', s.fill || '#333');
    e.setAttribute('font-family', s.italic ? 'Georgia, serif' : 'system-ui, sans-serif'); if (s.italic) e.setAttribute('font-style', 'italic');
    e.textContent = t; svg.appendChild(e);
  };
  o.notes.forEach((n, i) => (n.labels || []).forEach((lb, k) => {
    if (lb === '' || lb == null) return;
    const s = typeof lb === 'string' ? { t: lb } : lb;
    text(xs[i], lab0 + k * 14, s.t, { bold: s.bold !== undefined ? s.bold : k === 0, italic: s.italic, fill: s.fill || (k === 0 ? '#333' : '#777'), size: s.size });
  }));
  (o.heads || []).forEach((h) => text((xs[h.from] + xs[h.to]) / 2, 18, h.text, { bold: true, fill: '#6b7280', size: 11 }));
  if (o.after) o.after({ ctx, notes: vf, xs, text, topY, botY, lab0 });
  svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', o.aria || 'Pentagramma');
  return { svg, xs, W, H };
}
// Errore in un disegno: messaggio leggibile al posto dello spartito, il resto della pagina resta usabile.
function teoSafe(what, box, fn) {
  try { fn(); } catch (e) {
    console.error(`[TEORIA] disegno di ${what} fallito`, e);
    box.textContent = `Non riesco a disegnare ${what} (${e.message}).`;
  }
}

// Tasti illuminati sulla tastiera di Teoria (condivisa): classi thl (note) e thl0 (tonica/nota di partenza) con il grado scritto sul tasto.
function applyTheoryHl() {
  const kb = $('keyboard');
  kb.querySelectorAll('.thl, .thl0').forEach((g) => g.classList.remove('thl', 'thl0'));
  kb.querySelectorAll('text.thd').forEach((t) => t.remove());
  if (!thl || !TEO_RENDER[topic]) return;
  kb.querySelectorAll('.chord').forEach((g) => g.classList.remove('chord'));
  const n = Number($('keys').value), out = T.outOfRange(thl.midis, n);
  thl.midis.forEach((m) => {
    const g = kb.querySelector(`g[data-midi="${m}"]`);
    if (!g) return;
    g.classList.add(thl.tonics.has(m) ? 'thl0' : 'thl');
    if (thl.labels[m] === undefined) return;
    const rc = g.querySelector('rect'), t = document.createElementNS(TNS, 'text');
    t.setAttribute('class', 'thd'); t.setAttribute('x', Number(rc.getAttribute('x')) + Number(rc.getAttribute('width')) / 2); t.setAttribute('y', 17);
    t.textContent = degGlyph(thl.labels[m]); g.appendChild(t);
  });
  const w = document.querySelector(`section[data-topic="${topic}"] .thwarn`);
  if (w) w.textContent = out.length ? `Con ${n} tasti non arrivi a: ${out.map((m) => T.noteNameBoth(m)).join(', ')}. Scegli più tasti in «Tastiera e pentagramma».` : '';
}
// Porta la tastiera sulle note illuminate; false se l'argomento aperto non ne ha (allora decide chi chiama).
function revealTheory() {
  if (!thl || !TEO_RENDER[topic]) return false;
  const ms = thl.midis.slice().sort((a, b) => a - b), box = $('keyboard'), el = box.querySelector(`g[data-midi="${ms[Math.floor(ms.length / 2)]}"]`);
  if (el) revealIn(box, el);
  return true;
}
const teoKeys = () => { applyTheoryHl(); revealTheory(); };
const hlOf = (notes, tonics, label) => ({ midis: notes.map((n) => n.midi), tonics: new Set(tonics), labels: Object.fromEntries(notes.map((n) => [n.midi, label(n)])) });

// --- Scale
function renderScale() {
  const s = teoSel.scale, sc = T.scaleNotes(s.tonic, s.type, s.clef === 'bass' ? 48 : 60), all = sc.notes.concat(sc.top);
  $('scinfo').innerHTML = `<p><b>${teoEsc(pn(syl(s.tonic)))} ${sc.type.nameIt.toLowerCase()}</b> · ${pn(s.tonic)} · ${sc.notes.length} note</p><p>${sc.type.descIt}</p>`
    + (sc.doubleAcc ? '<p>Questa scala ha note con due alterazioni (♯♯ o ♭♭), perché ogni lettera compare una volta sola: di solito si preferisce la tonalità enarmonica (gli stessi tasti) che ne ha meno.</p>' : '');
  const stepCls = { S: 'sstep s', T: 'sstep', 'T+S': 'sstep ts' }, stepTitle = { S: 'semitono', T: 'tono', 'T+S': 'tono e mezzo (3 semitoni)' };
  $('scstrip').innerHTML = all.map((n, i) => `<div class="sunit"><div class="sbox${i === 0 || i === all.length - 1 ? ' tonic' : ''}"><span class="dg">${degGlyph(n.label)}</span><b>${pn(n.name)}</b><span class="it">${pn(n.nameIt)}</span></div>`
    + (i < sc.steps.length ? `<span class="${stepCls[sc.structure[i]] || 'sstep'}" title="${stepTitle[sc.structure[i]] || sc.steps[i] + ' semitoni'}">${sc.structure[i]}</span>` : '') + '</div>').join('');
  $('scstruct').innerHTML = `<p>Struttura: <b>${sc.structure.join(' ')}</b> (T = tono, 2 semitoni; S = semitono, 1 semitono; T+S = tono e mezzo, 3 semitoni).</p><p>Distanze in semitoni: ${sc.steps.join(' ')}, in tutto ${sc.steps.reduce((a, b) => a + b, 0)}: un'ottava.</p>`;
  teoSafe('lo spartito della scala', $('scstaff'), () => teoStaff($('scstaff'), {
    clef: s.clef, aria: `Scala di ${s.tonic}: ${all.map((n) => n.name).join(', ')}`,
    notes: all.map((n) => ({ keys: [n.key], acc: [vfAcc(n.acc)], labels: [pn(n.name), pn(n.nameIt), degGlyph(n.label)] })),
  }));
  thl = hlOf(all, [sc.notes[0].midi, sc.top.midi], (n) => n.label);
  teoKeys();
}

// --- Intervalli
function ivPitch() { const s = teoSel.iv, x = T.INTERVAL_TYPES.find((t) => t.id === s.id); return s.start + (s.clef === 'bass' ? (x.number > 8 ? 2 : 3) : 4); }
function renderIntervalList() {
  const sel = teoSel.iv.id, box = $('ivlist');
  if (!box.firstChild) {
    const mk = (t) => `<button type="button" data-id="${t.id}"><span class="sym">${t.id}</span><span class="nm">${t.nameIt}</span><span class="nt">${t.semitones} semitoni</span></button>`;
    box.innerHTML = `<div class="thsub">Entro l'ottava</div><div class="thlist">${T.INTERVAL_TYPES.filter((t) => t.number <= 8).map(mk).join('')}</div><div class="thsub">Oltre l'ottava</div><div class="thlist">${T.INTERVAL_TYPES.filter((t) => t.number > 8).map(mk).join('')}</div>`;
  }
  box.querySelectorAll('button[data-id]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.id === sel)));
}
function renderIntervals() {
  renderIntervalList();
  const s = teoSel.iv, x = T.INTERVAL_TYPES.find((t) => t.id === s.id), lowP = T.parseSpelled(ivPitch()), hi = T.noteAbove(ivPitch(), x.number, x.quality);
  if (!hi) { $('ivinfo').textContent = 'Con questa nota di partenza servirebbero più di due alterazioni: scegline un\'altra.'; $('ivstaff').textContent = ''; thl = null; teoKeys(); return; }
  const walk = Array.from({ length: Math.min(x.number, 8) }, (_, k) => syl('CDEFGAB'[('CDEFGAB'.indexOf(lowP.letter) + k) % 7])).join('-');
  const inv = T.invertInterval(x.number, x.quality), same = T.INTERVAL_TYPES.filter((t) => t.semitones === x.semitones && t.id !== x.id);
  const invHi = inv && T.noteAbove(hi.pitch, inv.number, inv.quality);
  $('ivinfo').innerHTML = `<p><b>${x.nameIt}</b> (${x.id}) · ${x.semitones} ${x.semitones === 1 ? 'semitono' : 'semitoni'}</p>`
    + `<p>Da <b>${pn(lowP.name)}</b> (${pn(syl(lowP.name))}) a <b>${pn(hi.name)}</b> (${pn(hi.nameIt)}).</p>`
    + (x.number <= 8 ? `<p>Numero: ${walk} = ${x.number} nomi, quindi ${T.intervalName(x.number, 'P').split(' ')[0]}.</p>` : `<p>Intervallo composto: ${T.intervalName(x.number - 7, x.quality)} più un'ottava.</p>`)
    + `<p>${x.consonance.nameIt[0].toUpperCase() + x.consonance.nameIt.slice(1)}: ${x.consonance.noteIt}.</p>`
    + (invHi ? `<p>Rivolto: ${T.intervalName(inv.number, inv.quality)} (${inv.quality}${inv.number}), spostando la nota bassa un'ottava sopra (da ${pn(hi.name)} a ${pn(invHi.name)}); i numeri fanno 9 e i semitoni 12.</p>` : '')
    + (same.length ? `<p>Stessa distanza con un altro nome: ${same.map((t) => `${t.nameIt} (${t.id})`).join(', ')}. I tasti sono gli stessi, cambia come si scrive.</p>` : '');
  const nm = (p) => ({ keys: [keyOfPitch(p)], acc: [vfAcc(p.acc)] });
  teoSafe('lo spartito dell\'intervallo', $('ivstaff'), () => teoStaff($('ivstaff'), {
    clef: s.clef, spacing: 72, aria: `Intervallo ${x.nameIt}: da ${lowP.name} a ${hi.name}`,
    heads: [{ from: 0, to: 1, text: 'melodico' }, { from: 2, to: 2, text: 'armonico' }],
    notes: [
      { ...nm(lowP), labels: [pn(lowP.name), pn(syl(lowP.name))] },
      { ...nm(hi), labels: [pn(hi.name), pn(hi.nameIt)] },
      { keys: [keyOfPitch(lowP), hi.key], acc: [vfAcc(lowP.acc), vfAcc(hi.acc)], labels: [`${pn(lowP.name)}+${pn(hi.name)}`, x.id] },
    ],
  }));
  thl = hlOf([{ midi: lowP.midi, label: '1' }, { midi: hi.midi, label: String(x.number) }], [lowP.midi], (n) => n.label);
  teoKeys();
}

// --- Tonalità e armature
function drawCircle() {
  const C = T.circleOfFifths(), sel = teoSel.key.fifths, cx = 190, cy = 190, R = 150, r = 96;
  const pt = (rad, pos) => { const a = (pos * 30 - 90) * Math.PI / 180; return [cx + rad * Math.cos(a), cy + rad * Math.sin(a)]; };
  const k = T.keyInfo(sel);
  let h = `<text class="ctr" x="${cx}" y="${cy - 14}" font-size="15" font-weight="700">${teoEsc(pn(syl(k.major)))} maggiore</text><text class="ctr" x="${cx}" y="${cy + 6}" font-size="13">${teoEsc(pn(syl(k.minor)))} minore</text><text class="ctr" x="${cx}" y="${cy + 26}" font-size="13" fill="#6b7280">${countText(sel)}</text>`;
  C.forEach((e) => {
    const isSel = e.fifths === sel || e.enh === sel, [x, y] = pt(R, e.pos), [mx, my] = pt(r, e.pos);
    const nm = e.enh !== undefined ? `${pn(e.major)}/${pn(T.majorKeyOf(e.enh))}` : pn(e.major), ct = e.enh !== undefined ? `${countText(e.fifths)}/${countText(e.enh)}` : countText(e.fifths);
    h += `<g class="cn${isSel ? ' sel' : ''}" data-f="${e.fifths}" tabindex="0" role="button" aria-pressed="${isSel}" aria-label="${teoEsc(syl(e.major))} maggiore, ${ct}"><circle class="hit" cx="${x}" cy="${y}" r="26"/><circle class="bg" cx="${x}" cy="${y}" r="24"/>`
      + `<text class="nm" x="${x}" y="${y - 1}" font-size="${e.enh !== undefined ? 11.5 : 14}">${teoEsc(nm)}</text><text class="ct" x="${x}" y="${y + 12}">${teoEsc(ct)}</text></g>`;
    h += `<g class="cn${isSel ? ' rel' : ''}" data-f="${e.fifths}" tabindex="0" role="button" aria-label="${teoEsc(syl(e.minor))} minore, relativa di ${teoEsc(syl(e.major))} maggiore"><circle class="hit" cx="${mx}" cy="${my}" r="25"/><circle class="bg" cx="${mx}" cy="${my}" r="19"/><text class="nm" x="${mx}" y="${my + 4.5}" font-size="12.5">${teoEsc(pn(e.minor))}m</text></g>`;
  });
  $('kycircle').innerHTML = h;
}
// Cerchio e tabella si ridisegnano a ogni scelta: il focus (tastiera) torna sullo stesso elemento.
function keepFocus(sel, fn) {
  const list = () => [...document.querySelectorAll(sel)], i = list().indexOf(document.activeElement);
  fn();
  if (i >= 0 && list()[i]) list()[i].focus();
}
function renderKeys() {
  const s = teoSel.key, f = s.fifths, k = T.keyInfo(f), sig = k.signature, base = s.clef === 'bass' ? 48 : 60;
  $('kykey').value = String(f);
  keepFocus('#kycircle .cn', drawCircle);
  const orderLine = (letters, kind, active) => letters.split('').map((l, i) => (i < active ? `<b>${pn(l + kind)}</b>` : `<span style="opacity:.55">${pn(l + kind)}</span>`)).join(' ');
  const enh = Math.abs(f) >= 5 ? (f > 0 ? f - 12 : f + 12) : null;
  $('kyinfo').innerHTML = `<p><b>${pn(syl(k.major))} maggiore (${pn(k.major)})</b> · ${sig.count ? `${sig.count} ${signWord(f)}: ${sig.notes.map(pn).join(' ')}` : 'nessuna alterazione'}</p>`
    + `<p>Relativa minore: <b>${pn(syl(k.minor))} minore (${pn(k.minor)})</b>, con le stesse note e la stessa armatura; parte dal sesto grado della maggiore.</p>`
    + (sig.count ? `<p>Note alterate: ${sig.notes.map((n) => `${pn(n)} (${pn(syl(n))})`).join(', ')}. Tutte le altre note sono naturali.</p>` : '<p>Tutte le note sono naturali (i tasti bianchi).</p>')
    + `<p>Ordine dei diesis: ${orderLine('FCGDAEB', '#', f > 0 ? f : 0)}<br>Ordine dei bemolli: ${orderLine('BEADGCF', 'b', f < 0 ? -f : 0)}</p>`
    + (enh !== null ? `<p>Gli stessi tasti si scrivono anche come <b>${pn(syl(T.majorKeyOf(enh)))} maggiore (${pn(T.majorKeyOf(enh))})</b>, con ${Math.abs(enh)} ${signWord(enh)}: tonalità enarmoniche.</p>` : '');
  const maj = T.scaleNotes(k.major, 'maj', base), min = T.scaleNotes(k.minor, 'minNat', base), M = maj.notes.concat(maj.top), m = min.notes.concat(min.top);
  $('kyt1').textContent = `${pn(syl(k.major))} maggiore: armatura e scala`;
  $('kyt2').textContent = `${pn(syl(k.minor))} minore naturale (la relativa): stessa armatura`;
  const draw = (box, notes, what) => teoSafe(what, box, () => teoStaff(box, {
    clef: s.clef, keySig: k.major, aria: `${what}: ${notes.map((n) => n.name).join(', ')}`,
    notes: notes.map((n) => ({ keys: [n.key], labels: [pn(n.name), pn(n.nameIt)] })),
  }));
  draw($('kystaff1'), M, 'la scala maggiore con l\'armatura');
  draw($('kystaff2'), m, 'la scala minore con l\'armatura');
  keepFocus('#kytable tr[data-f]', () => { $('kytable').innerHTML = '<thead><tr><th>Armatura</th><th>Maggiore</th><th>Minore relativa</th><th class="sg">Segni</th></tr></thead><tbody>'
    + Array.from({ length: 15 }, (_, i) => i - 7).map((g) => { const q = T.keyInfo(g); return `<tr class="pick${g === f ? ' sel' : ''}" data-f="${g}" tabindex="0" role="button" aria-pressed="${g === f}"><td>${countText(g)}</td><td>${pn(syl(q.major))} (${pn(q.major)})</td><td>${pn(syl(q.minor))} (${pn(q.minor)})</td><td class="sg">${q.signature.notes.map(pn).join(' ') || '-'}</td></tr>`; }).join('') + '</tbody>'; });
  thl = hlOf(M, [M[0].midi, M[M.length - 1].midi], (n) => n.label);
  teoKeys();
}

// --- Tempo e battute
const TEMPO_UNIT = { 2: 'minime', 4: 'semiminime', 8: 'crome' };
function renderTime() {
  const s = teoSel.time, info = T.timeSigInfo(s.ts), plan = T.barPlan(s.ts), mark = T.tempoMark(s.bpm);
  if (!$('tmsig').firstChild) $('tmsig').innerHTML = T.TIME_SIGNATURES.map((ts) => { const i = T.timeSigInfo(ts); return `<button type="button" data-ts="${ts}"><span class="sym">${ts}</span><span class="nm">tempo ${i.type}</span><span class="nt">${i.pulses} battiti</span></button>`; }).join('');
  $('tmsig').querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.ts === s.ts)));
  $('tmbpm').value = String(s.bpm);
  $('tminfo').innerHTML = `<p><b>${s.ts}</b>, tempo ${info.type}: ${info.num} ${TEMPO_UNIT[info.den]} per battuta, ${info.pulses} battiti${info.type === 'composto' ? ' (ognuno una semiminima puntata, cioè tre crome)' : ''}. Forza dei battiti: ${plan.map((b) => b.strength).join(', ')}.</p>`
    + `<p>In Pianotrainer la battuta vale ${info.barBeats} battiti (semiminime)${info.type === 'composto' ? ': il metronomo dà un click per ogni semiminima, non per ogni battito del 6/8' : ''}.</p>`
    + `<p>A <b>${s.bpm} BPM</b> (semiminime al minuto) una semiminima dura ${(60 / s.bpm).toFixed(2)} s e la battuta ${s.ts} dura ${T.barSeconds(s.ts, s.bpm).toFixed(2)} s. Movimento: <b>${mark.nameIt}</b> (${mark.lo}-${mark.hi} BPM, ${mark.descIt}).</p>`;
  const bold = (t) => ({ t, bold: true });
  teoSafe('i battiti', $('tmstaff1'), () => teoStaff($('tmstaff1'), {
    timeSig: s.ts, spacing: 64, aria: `Battuta di ${s.ts}: ${plan.length} battiti`,
    notes: plan.map((b) => ({ keys: ['b/4'], dur: info.type === 'composto' ? 'qd' : 'q', labels: [bold(String(b.n)), { t: b.strength, fill: b.strength === 'forte' ? '#15171c' : '#777', bold: b.strength === 'forte' }] })),
  }));
  const subs = plan.flatMap((b) => b.subs), per = info.type === 'composto' ? 3 : 2;
  teoSafe('la suddivisione', $('tmstaff2'), () => teoStaff($('tmstaff2'), {
    timeSig: s.ts, spacing: 44, aria: `Suddivisione in crome: ${subs.map((x) => x.label).join(' ')}`,
    beams: plan.map((b, i) => Array.from({ length: per }, (_, k) => i * per + k)),
    notes: subs.map((x) => ({ keys: ['b/4'], dur: '8', labels: [{ t: x.label, bold: /^\d/.test(x.label), fill: /^\d/.test(x.label) ? '#15171c' : '#777' }] })),
  }));
  if (!$('tmmarks').firstChild) $('tmmarks').innerHTML = T.TEMPO_MARKS.map((m) => `<button type="button" data-bpm="${Math.round((m.lo + m.hi) / 2)}" data-id="${m.id}"><span class="sym">${m.nameIt}</span><span class="nm">${m.lo}-${m.hi} BPM</span><span class="nt">${m.descIt}</span></button>`).join('');
  $('tmmarks').querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.id === mark.id)));
}

// --- Dinamiche e segni
function renderDynamics() {
  $('dynladder').innerHTML = T.DYNAMICS.map((d) => `<div class="dynrow"><div class="dynsym">${d.id}</div><div class="nm"><b>${d.nameIt}</b><span>${d.descIt}</span></div><div class="dbarbox"><div class="dbar" style="width:${d.level / T.DYNAMICS.length * 100}%"></div></div></div>`).join('');
  const P = ['e/4', 'g/4', 'b/4', 'c/5'], plain = (extra = {}) => P.map((k, i) => ({ keys: [k], ...(typeof extra === 'function' ? extra(i) : extra) }));
  const SIGNS = [
    { name: 'Staccato', desc: 'Puntino sopra o sotto la nota: si suona corta e staccata, più breve del suo valore.', notes: plain({ art: 'a.' }) },
    { name: 'Accento', desc: 'Segno «>»: la nota si suona con più forza delle altre.', notes: plain((i) => (i === 1 ? { art: 'a>' } : {})) },
    { name: 'Tenuto', desc: 'Trattino: la nota si tiene per tutto il suo valore, appoggiata.', notes: plain({ art: 'a-' }) },
    { name: 'Fermata', desc: 'Occhio con puntino: la nota si tiene più a lungo del suo valore, a piacere.', notes: plain((i) => (i === 2 ? { art: 'a@a' } : {})) },
    { name: 'Legato (legatura di portamento)', desc: 'Linea curva su note diverse: si suonano unite, senza stacco, ognuna premuta di nuovo.', notes: ['g/4', 'a/4', 'b/4', 'a/4'].map((k) => ({ keys: [k] })), after: ({ ctx, notes }) => new Vex.Flow.Curve(notes[0], notes[3], { cps: [{ x: 0, y: 14 }, { x: 0, y: 14 }] }).setContext(ctx).draw() },
    { name: 'Legatura di valore', desc: 'Linea curva tra due note uguali: si suona la prima e la si tiene per la durata di tutte e due; la seconda non si ribatte.', notes: ['g/4', 'g/4', 'a/4', 'b/4'].map((k) => ({ keys: [k] })), after: ({ ctx, notes }) => new Vex.Flow.StaveTie({ first_note: notes[0], last_note: notes[1], first_indices: [0], last_indices: [0] }).setContext(ctx).draw() },
    { name: 'Crescendo', desc: 'Forcella che si apre: il suono cresce a poco a poco, qui da piano a forte.', notes: plain((i) => ({ labels: ['', i === 0 ? { t: 'p', italic: true, bold: true, size: 15 } : i === 3 ? { t: 'f', italic: true, bold: true, size: 15 } : ''] })), hair: 1 },
    { name: 'Diminuendo', desc: 'Forcella che si chiude: il suono cala a poco a poco, qui da forte a piano.', notes: plain((i) => ({ labels: ['', i === 0 ? { t: 'f', italic: true, bold: true, size: 15 } : i === 3 ? { t: 'p', italic: true, bold: true, size: 15 } : ''] })), hair: 2 },
  ];
  $('signgrid').innerHTML = SIGNS.map((g) => `<div class="sign"><div class="tstaff"></div><b>${g.name}</b><span>${g.desc}</span></div>`).join('');
  $('signgrid').querySelectorAll('.sign').forEach((card, i) => {
    const g = SIGNS[i], box = card.querySelector('.tstaff');
    teoSafe(g.name.toLowerCase(), box, () => teoStaff(box, {
      spacing: 46, aria: g.name, notes: g.notes,
      after: (c) => {
        if (g.after) g.after(c);
        if (g.hair) new Vex.Flow.StaveHairpin({ first_note: c.notes[0], last_note: c.notes[3] }, g.hair === 1 ? Vex.Flow.StaveHairpin.type.CRESC : Vex.Flow.StaveHairpin.type.DECRESC).setRenderOptions({ height: 12, y_shift: 4, left_shift_px: 14, right_shift_px: -14 }).setContext(c.ctx).setPosition(Vex.Flow.Modifier.Position.BELOW).draw();
      },
    }));
  });
}

const TEO_RENDER = { intervalli: renderIntervals, scale: renderScale, tonalita: renderKeys, tempo: renderTime, dinamiche: renderDynamics };
function teoShow(id) {
  thl = null;
  if (TEO_RENDER[id]) TEO_RENDER[id]();
  // Su telefono il menu è una riga a scorrimento: l'argomento aperto deve restare in vista (il pulsante riceve aria-current subito dopo, in showTopic).
  setTimeout(() => { const nav = $('topics'), b = nav.querySelector(`button[data-id="${id}"]`); if (b && nav.scrollWidth > nav.clientWidth) nav.scrollLeft = Math.max(0, b.getBoundingClientRect().left - nav.getBoundingClientRect().left + nav.scrollLeft - 12); }, 0);
}
TEORIA.push(
  { group: 'Scale e tonalità', id: 'intervalli', title: 'Intervalli', kb: 'keys' },
  { group: 'Scale e tonalità', id: 'scale', title: 'Scale', kb: 'keys' },
  { group: 'Scale e tonalità', id: 'tonalita', title: 'Tonalità e armature', kb: 'keys' },
  { group: 'Ritmo', id: 'tempo', title: 'Tempo e battute' },
  { group: 'Espressione', id: 'dinamiche', title: 'Dinamiche e segni' },
);
// Controlli (le opzioni si costruiscono una volta; i render ridisegnano il resto)
const tonicOptions = (sel) => TEO_TONICS.forEach((t) => sel.add(new Option(`${pn(t)} · ${pn(syl(t))}`, t)));
tonicOptions($('scroot')); tonicOptions($('ivroot'));
[...new Set(T.SCALE_TYPES.map((t) => t.group))].forEach((g) => {
  const og = document.createElement('optgroup'); og.label = g;
  T.SCALE_TYPES.filter((t) => t.group === g).forEach((t) => og.appendChild(new Option(t.nameIt, t.id)));
  $('sctype').appendChild(og);
});
for (let f = -7; f <= 7; f++) { const k = T.keyInfo(f); $('kykey').add(new Option(`${pn(syl(k.major))} maggiore · ${countText(f)}`, f)); }
$('scroot').onchange = () => { teoSel.scale.tonic = $('scroot').value; renderScale(); };
$('sctype').onchange = () => { teoSel.scale.type = $('sctype').value; renderScale(); };
$('scclef').onchange = () => { teoSel.scale.clef = $('scclef').value; renderScale(); };
$('ivroot').onchange = () => { teoSel.iv.start = $('ivroot').value; renderIntervals(); };
$('ivclef').onchange = () => { teoSel.iv.clef = $('ivclef').value; renderIntervals(); };
$('kykey').onchange = () => { teoSel.key.fifths = Number($('kykey').value); renderKeys(); };
$('kyclef').onchange = () => { teoSel.key.clef = $('kyclef').value; renderKeys(); };
$('tmbpm').oninput = () => { teoSel.time.bpm = Number($('tmbpm').value); renderTime(); };
document.addEventListener('click', (e) => {
  const iv = e.target.closest('#ivlist button[data-id]'), ts = e.target.closest('#tmsig button[data-ts]'), mk = e.target.closest('#tmmarks button[data-bpm]');
  const cn = e.target.closest('#kycircle .cn[data-f], #kytable tr[data-f]');
  if (iv) { teoSel.iv.id = iv.dataset.id; renderIntervals(); }
  else if (ts) { teoSel.time.ts = ts.dataset.ts; renderTime(); }
  else if (mk) { teoSel.time.bpm = Math.min(160, Math.max(40, Number(mk.dataset.bpm))); renderTime(); }
  else if (cn) { teoSel.key.fifths = Number(cn.dataset.f); renderKeys(); }
});
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  const cn = e.target.closest && e.target.closest('#kycircle .cn[data-f], #kytable tr[data-f]');
  if (cn) { e.preventDefault(); teoSel.key.fifths = Number(cn.dataset.f); renderKeys(); }
});
// ===== Teoria: intervalli, scale, tonalità, tempo, dinamiche (fine) =====

