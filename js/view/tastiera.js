//TODO: l'estensione per numero di tasti (es. 49 = C2-C6) è la convenzione usuale, non letta dalla Q49 vera: da confrontare premendo il tasto più basso e leggendo il MIDI nel registro; tasto premuto/pallini/tasti PC verificati solo in Chromium headless
function buildKeyboard(box, n, dots, centerMidi) {
  const L = T.keyboardLayout(n);
  const W = 28, H = 140, BW = 17, BH = 84;
  const ex = dots ? new Set(targets.flatMap((t) => t.midis)) : new Set();
  const pcKey = {};
  Object.keys(KEYS).forEach((k) => { pcKey[KEYS[k]] = k; });
  const title = (m) => `<title>${T.noteNameBoth(m)} · ${T.noteNameItBoth(m)}</title>`;
  let whites = '', blacks = '';
  L.keys.forEach((k) => {
    const m = k.midi, tx = (k.white + 0.5) * W;
    if (!k.black) {
      const x = k.white * W;
      whites += `<g class="kw" data-midi="${m}">${title(m)}<rect x="${x}" y="0" width="${W}" height="${H}" rx="3"/>`
        + (ex.has(m) ? `<circle cx="${tx}" cy="${H - 44}" r="4" fill="#15171c"/>` : '')
        + (pcKey[m] ? `<text x="${tx}" y="${H - 31}" text-anchor="middle" font-size="9" fill="#777" font-family="system-ui, sans-serif">[${pcKey[m]}]</text>` : '')
        + `<text x="${tx}" y="${H - 19}" text-anchor="middle" font-size="10" font-weight="700" fill="#333" font-family="system-ui, sans-serif">${T.noteName(m)}</text>`
        + `<text x="${tx}" y="${H - 7}" text-anchor="middle" font-size="8.5" fill="#777" font-family="system-ui, sans-serif">${T.noteNameIt(m)}</text></g>`;
    } else {
      const cx = (k.white + 1) * W;
      blacks += `<g class="kb" data-midi="${m}">${title(m)}<rect x="${cx - BW / 2}" y="0" width="${BW}" height="${BH}" rx="2"/>`
        + (ex.has(m) ? `<circle cx="${cx}" cy="${BH - 34}" r="3.5" fill="#fff"/>` : '')
        + (pcKey[m] ? `<text x="${cx}" y="${BH - 9}" text-anchor="middle" font-size="9" fill="#e5e7eb" font-family="system-ui, sans-serif">[${pcKey[m]}]</text>` : '')
        + '</g>';
    }
  });
  box.innerHTML = `<svg viewBox="0 0 ${L.whites * W} ${H}" style="min-width:${L.whites * 24}px" role="img" aria-label="Tastiera da ${n} tasti">${whites}${blacks}</svg>`;
  const kc = L.keys.find((k) => k.midi === centerMidi);
  box.scrollLeft = kc ? (kc.white + 0.5) * (box.firstChild.getBoundingClientRect().width / L.whites) - box.clientWidth / 2 : 0;
  held.forEach((m) => { const g = box.querySelector(`[data-midi="${m}"]`); if (g) g.classList.add('pressed'); });
}

function renderKeyboard() {
  const n = Number($('keys').value), L = T.keyboardLayout(n);
  buildKeyboard($('keyboard'), n, true, 60);
  if (tab === 'teoria') renderTheoryStaff(n);
  if ($('guide').checked && !$('kbfabpanel').hidden) buildKeyboard($('guidepop'), n, false, targets.length ? targets[0].midi : 60);
  $('guiden').textContent = n;

  const first = targets.length ? targets[0].midi : 60, p = targets.length ? T.keyPosition(first, n) : null, out = T.outOfRange(targets.flatMap((t) => t.midis), n);
  let info = `${n} tasti: da ${T.noteName(L.low)} a ${T.noteName(L.high)} (${T.noteNameIt(L.low)} – ${T.noteNameIt(L.high)}).`;
  if (p) info += ` Prima nota dell'esercizio: ${T.noteNameBoth(first)} (${T.noteNameItBoth(first)}) = tasto n. ${p.index} da sinistra, il ${p.nth}° ${T.noteNameBoth(first).replace(/\d+$/, '')}.`;
  const miss = out.length ? ` Con ${n} tasti non arrivi a: ${out.map((m) => T.noteNameBoth(m)).join(', ')}.` : '';
  $('kbinfo').textContent = info + miss;
  $('guidewarn').textContent = miss.trim() + (miss ? ' Scegli più tasti in Teoria.' : '');
  guideKey = ''; guideFresh = true;
  updateGuide(performance.now());
  applyChordHl();
  applyTheoryHl();
  if (tab === 'teoria' && !revealTheory()) revealChord();
}

// Se l'elemento è fuori vista o vicino al bordo (10% della larghezza), il riquadro scorre con animazione fino a centrarlo.
function revealIn(box, el) {
  const b = box.getBoundingClientRect(), r = el.getBoundingClientRect();
  if (!r.width || !b.width) return;
  const m = b.width * 0.1;
  if (r.left >= b.left + m && r.right <= b.right - m) return;
  const left = Math.max(0, box.scrollLeft + r.left + r.width / 2 - (b.left + b.width / 2));
  box.scrollTo({ left, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
}

// Tasti tenuti premuti (da pianola o PC): restano illuminati finché non arriva il rilascio.
const held = new Set();
function setPressed(midi, on) {
  document.querySelectorAll(`.kbbox [data-midi="${midi}"]`).forEach((g) => g.classList.toggle('pressed', on));
}
function pressKey(midi) {
  held.add(midi); setPressed(midi, true);
  if (tab === 'teoria') {
    [$('theorystaff').querySelector('.stm'), $('keyboard')].filter(Boolean).forEach((box) => { const el = box.querySelector(`g[data-midi="${midi}"]`); if (el) revealIn(box, el); });
  }
}
function releaseKey(midi) { held.delete(midi); setPressed(midi, false); }

// Raccoglie ogni tasto premuto/rilasciato della prova (tempi assoluti di performance.now: finish li porta relativi al «Via!»), per il dettaglio della prova (saveRun).
function addEvent(t, kind, midi, src, type, index, offsetMs) {
  if (!running || runEvents.length >= T.RUN_MAX.events) return null;
  const e = { t, kind, midi, src, type };
  if (index !== undefined) e.index = index;
  if (offsetMs !== undefined) e.offsetMs = offsetMs;
  runEvents.push(e);
  return e;
}
// Tasto lasciato dall'utente (non per blur): a tempo le note lunghe rilasciate troppo presto non valgono.
//TODO: i note-off della pianola vera (Q49) non sono provati: la tenuta delle note lunghe dipende da loro (verificato solo con keyup sintetici in Chromium headless)
function noteOff(midi, t, src) {
  releaseKey(midi);
  if (!running || !session || tab !== 'pratica') return;
  const ev = addEvent(t, 'off', midi, src, 'released');
  if (mode !== 'timed') return;
  const r = session.release(midi, t);
  if (!r) return;
  if (ev) { ev.type = 'short'; ev.index = r.index; }
  const what = T.labelOf(session.targets[r.index].midis, true);
  log(`${src}: ${T.noteNameBoth(midi)} (${midi}) rilasciata dopo ${Math.round(r.heldMs)} ms, ne servivano ${Math.round(r.neededMs)} -> short`);
  setStatus(`${what}: rilasciato troppo presto (${Math.round(r.heldMs)} ms su ${Math.round(r.neededMs)} ms da tenere)`);
  if (autoRestartCheck()) return;
  renderScore();
}

// Calibrazione della prova in corso: sposta solo l'istante atteso delle note (session.startMs); cursore, pallini, guida sui tasti, numeri della conta e «Via!» seguono il click udibile, cioè startMs senza di essa.
let runCalibMs = 0;
