// ---------- Ripartenza da una battuta e intervallo di battute
// Fascia semitrasparente (ardesia, nessun colore dei tempi) sulle battute fromBar..toBar, un riquadro per riga; solo se c'è una selezione (o un trascinamento): sull'intero brano non si disegna nulla, nemmeno con «Ripeti». Con «Ripeti» ha il bordo tratteggiato e un'etichetta. `drag` = intervallo provvisorio {from, to} durante il trascinamento.
function drawStartMark(drag) {
  const svg = $('score').querySelector('svg');
  if (!svg) return;
  svg.querySelectorAll('.startmark').forEach((e) => e.remove());
  const r = drag || { from: fromBar, to: toBar }, loopOn = $('loop').checked;
  if (!bars || (!drag && T.isFullRange(r.from, r.to, barStarts.length))) return;
  const groups = [];
  for (let i = r.from - 1; i <= r.to - 1 && bars[i]; i++) {
    const b = bars[i], g = groups[groups.length - 1];
    if (g && b.left >= bars[i - 1].left) { g.right = b.right; g.top = Math.min(g.top, b.top); g.bottom = Math.max(g.bottom, b.bottom); }
    else groups.push({ left: b.left, right: b.right, top: b.top, bottom: b.bottom });
  }
  const NS = 'http://www.w3.org/2000/svg';
  [...groups].reverse().forEach((g, k) => {
    const el = document.createElementNS(NS, 'rect');
    el.setAttribute('class', 'startmark'); el.setAttribute('x', g.left); el.setAttribute('y', g.top - 18);
    el.setAttribute('width', g.right - g.left); el.setAttribute('height', g.bottom - g.top + 52); el.setAttribute('rx', 6);
    el.setAttribute('fill', '#475569'); el.setAttribute('fill-opacity', '.13'); el.setAttribute('pointer-events', 'none');
    if (r.from > 1 || r.to < barStarts.length || loopOn || drag) { el.setAttribute('stroke', '#475569'); el.setAttribute('stroke-opacity', '.6'); el.setAttribute('stroke-width', '1.5'); if (loopOn) el.setAttribute('stroke-dasharray', '7 4'); }
    svg.insertBefore(el, svg.firstChild);
  });
  if (loopOn && groups.length) {
    const g = groups[0], t = document.createElementNS(NS, 'text');
    t.setAttribute('class', 'startmark'); t.setAttribute('x', g.left + 6); t.setAttribute('y', g.top - 4); t.setAttribute('font-size', '12'); t.setAttribute('font-weight', '700');
    t.setAttribute('fill', '#475569'); t.setAttribute('font-family', 'system-ui, sans-serif'); t.setAttribute('pointer-events', 'none');
    t.textContent = '↻ ' + (r.from === r.to ? 'battuta ' + r.from : 'battute ' + r.from + '–' + r.to);
    svg.appendChild(t);
  }
}
const infoOn = () => { const el = $('info'); return !!(el && el.checked); };
// Interruttore «Selezione»: acceso = c'è una selezione attiva; spento ma attivabile = ne ricorda una; disabilitato = non ce n'è.
function syncRangeSwitch() {
  const on = !T.isFullRange(fromBar, toBar, barStarts.length);
  $('rangeon').checked = on; $('rangeon').disabled = !on && !savedRange;
  $('rangebox').title = on ? 'Acceso: si suonano solo le battute scelte. Spegni per suonare tutto il brano (la selezione si ricorda).' : savedRange ? `Riaccendi per tornare alle battute ${savedRange.from}–${savedRange.to}.` : 'Nessuna selezione: tocca una battuta o trascina sullo spartito per sceglierne.';
}
function setRange(a, b) {
  const r = T.normalizeRange(a, b, barStarts.length);
  fromBar = r.from; toBar = r.to;
  $('from').value = fromBar; $('to').value = toBar;
  if (!T.isFullRange(fromBar, toBar, barStarts.length)) savedRange = null;
  syncRangeSwitch();
  drawStartMark();
  guideKey = ''; updateGuide(performance.now());
  if (!session) setStatus(idleStatus());
  saveSettings();
}
const setFromBar = (n) => setRange(n, Math.max(toBar, Math.floor(n) || 1));
$('rangeon').onchange = () => {
  const r = T.toggleRange({ from: fromBar, to: toBar, saved: savedRange }, barStarts.length);
  setRange(r.from, r.to);
  savedRange = r.saved; syncRangeSwitch();
};
$('from').onchange = () => setFromBar(Number($('from').value));
$('to').onchange = () => setRange(fromBar, Math.max(fromBar, Number($('to').value)));
['from', 'to', 'loopgap'].forEach((id) => $(id).addEventListener('keydown', (e) => { if (e.key === 'Enter') e.target.blur(); }));
$('loop').onchange = () => {
  $('gapbox').hidden = !$('loop').checked;
  syncAutoRestart(); showAttempt();
  drawStartMark();
  const looping = loopRun || (listenRun && listenRun.p);
  if (running && looping && !$('loop').checked) setStatus('Ripetizione: finisce alla fine di questo giro.');
  else if (running && !looping && $('loop').checked && !(listenRun && listenRun.pending)) (listenRun ? listen : start)();
  else if (!session) setStatus(idleStatus());
};
// Selezione sullo spartito: un tocco su una battuta = si riparte da lì fino in fondo; trascinando da una battuta a un'altra = intervallo (anche all'indietro). Se la prova è in corso riparte subito.
//TODO: su touch il trascinamento funziona solo lungo una riga (il movimento verticale scorre la pagina, touch-action: pan-y): per un intervallo su più righe servono i campi «Dalla battuta» e «Alla battuta»; non provato su telefono vero
(() => {
  const box = $('score');
  let drag = null;
  const barOf = (e) => {
    const svg = box.querySelector('svg'), ctm = svg && svg.getScreenCTM();
    if (!bars || !ctm) return -1;
    const pt = svg.createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY;
    const p = pt.matrixTransform(ctm.inverse());
    const i = T.barAt(bars, p.x, p.y);
    return i >= 0 ? i : T.barAt(bars, p.x, p.y, 30);
  };
  box.addEventListener('pointerdown', (e) => {
    if (infoOn() || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const i = barOf(e);
    if (i < 0) return;
    drag = { a: i, b: i, moved: false, id: e.pointerId };
    try { box.setPointerCapture(e.pointerId); } catch (err) { console.warn('[SCORE] pointer capture non disponibile', err.message); }
  });
  box.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const i = barOf(e);
    if (i < 0 || i === drag.b) return;
    drag.b = i;
    if (i !== drag.a) drag.moved = true;
    drawStartMark(T.normalizeRange(drag.a + 1, drag.b + 1, barStarts.length));
  });
  const end = (e, cancel) => {
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag; drag = null;
    if (cancel) { drawStartMark(); return; }
    if (d.moved) { const r = T.normalizeRange(d.a + 1, d.b + 1, barStarts.length); setRange(r.from, r.to); }
    else setRange(d.a + 1, barStarts.length);
    if (running) (listenRun ? listen : start)();
  };
  box.addEventListener('pointerup', (e) => end(e, false));
  box.addEventListener('pointercancel', (e) => end(e, true));
})();

function log(msg) {
  const box = $('log'), d = new Date(), p2 = (n) => String(n).padStart(2, '0');
  const line = `${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())} ${msg}`;
  console.log('[LOG] ' + msg);
  if (collectLog) { runLog.push(line); if (runLog.length > T.RUN_MAX.log) runLog.shift(); }
  box.insertBefore(document.createTextNode(line + '\n'), box.firstChild);
  while (box.childNodes.length > 400) box.removeChild(box.lastChild);
}

