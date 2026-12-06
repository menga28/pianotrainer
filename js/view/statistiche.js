// «Dove sbagli di più»: statistiche per nota su tutte le prove con dettaglio dello spartito scelto, nella modalità scelta, accumulate una prova alla volta dall'archivio (T.noteStatsAcc, a cursore: in memoria non c'è mai più di una prova). Il risultato resta in cache finché l'archivio non cambia (RunDB.version).
//TODO: le prove sono unite a qualunque BPM e a qualunque versione dello spartito (le note si riconoscono da battito e altezze): un errore a 40 BPM pesa come uno a 120
const KIND_IT = { missed: 'note mancate', late: 'note in ritardo', early: 'note in anticipo', short: 'note lasciate troppo presto', wrong: 'tasti sbagliati' };
const TREND_IT = { better: ['↘ meglio', 'st-ok'], worse: ['↗ peggio', 'st-bad'], same: ['→ uguale', ''] };
// Righe di «Dove sbagli di più» selezionabili: clic = una riga, Ctrl/Cmd+clic aggiunge o toglie, Maiusc+clic intervallo, trascinando col mouse più righe (logica in T.pickRows/T.pickDrag); le note scelte si evidenziano sullo spartito con un riquadro dorato (`pickmark`, non è un colore dei tempi) e la pagina scorre fin lì solo se nessuna è in vista. Selezione per spartito+mano+modalità (si perde se cambiano), ritrovata per chiave dopo ogni nuovo calcolo.
//TODO: selezione e riquadri provati solo con node (T.pickRows/T.pickDrag) e non in un browser; col tocco niente trascinamento (si seleziona una riga per volta, senza Ctrl/Maiusc); il riquadro non distingue le note scelte tra loro
let pickShown = [], pickState = null, pickScope = '', pickKeys = [], pickDrag = null, pickPtr = '';
const pickScopeNow = () => `${curKey()}|${$('mode').value}`;
function clearPickMarks() { document.querySelectorAll('#score .pickmark').forEach((el) => el.remove()); }
function paintPicked() {
  clearPickMarks();
  const svg = $('score').querySelector('svg');
  if (!svg || !ex || !pickKeys.length || pickScope !== pickScopeNow()) return;
  const idx = targetIdx(), NS = 'http://www.w3.org/2000/svg';
  pickKeys.forEach((k) => {
    const i = idx.get(k), b = i === undefined ? null : weakBox(i);
    if (!b) return;
    const el = document.createElementNS(NS, 'rect');
    el.setAttribute('class', 'pickmark'); el.setAttribute('x', b.x - 17); el.setAttribute('y', b.top - 16); el.setAttribute('width', 34); el.setAttribute('height', b.bottom - b.top + 32); el.setAttribute('rx', 9);
    el.setAttribute('fill', '#f5b301'); el.setAttribute('fill-opacity', '.22'); el.setAttribute('stroke', '#f5b301'); el.setAttribute('stroke-width', '3');
    svg.insertBefore(el, svg.firstChild);
  });
}
// Porta in vista le note scelte: se nessun riquadro è visibile nella finestra, centra il primo.
function revealPicked() {
  const rects = [...document.querySelectorAll('#score .pickmark')].map((m) => m.getBoundingClientRect()).filter((r) => r.width > 0);
  if (!rects.length || rects.some((r) => r.bottom > 70 && r.top < innerHeight - 20)) return;
  const dy = T.centerScrollDelta(rects[0].top, rects[0].bottom, innerHeight);
  if (Math.abs(dy) >= 4) window.scrollBy({ top: dy, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
}
function setPick(state, table) {
  pickState = state; pickScope = pickScopeNow();
  pickKeys = state ? state.rows.map((i) => pickShown[i]).filter(Boolean).map(T.pickKey) : [];
  if (table) [...table.tBodies[0].rows].forEach((tr, i) => { const on = !!state && state.rows.includes(i); tr.classList.toggle('sel', on); tr.setAttribute('aria-selected', String(on)); });
  paintPicked();
}
function wirePick(table) {
  const tb = table.tBodies[0], trs = [...tb.rows], max = trs.length;
  table.classList.add('weaktbl');
  trs.forEach((tr, i) => { tr.classList.add('pick'); tr.tabIndex = 0; tr.dataset.i = i; });
  setPick(pickState, table);
  const idxOf = (e) => { const tr = e.target.closest && e.target.closest('tr.pick'); return tr ? Number(tr.dataset.i) : -1; };
  const mods = (e) => ({ shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey, max });
  tb.addEventListener('pointerdown', (e) => {
    pickPtr = e.pointerType;
    const i = idxOf(e);
    if (e.pointerType !== 'mouse' || e.button !== 0 || i < 0) return;
    const m = mods(e), before = pickState;
    setPick(T.pickRows(before, i, m), table);
    if (!m.shift) pickDrag = { anchor: i, base: m.ctrl && before ? before.rows : [], table, moved: false };
    else revealPicked();
  });
  tb.addEventListener('pointerover', (e) => {
    const i = idxOf(e);
    if (!pickDrag || pickDrag.table !== table || i < 0 || (i === pickDrag.anchor && !pickDrag.moved)) return;
    pickDrag.moved = true;
    setPick({ rows: T.pickDrag(pickDrag.base, pickDrag.anchor, i, max), anchor: pickDrag.anchor }, table);
  });
  tb.addEventListener('click', (e) => {
    const i = idxOf(e);
    if (pickPtr === 'mouse' || i < 0) return; // il mouse è già gestito da pointerdown
    setPick(T.pickRows(pickState, i, { max }), table); revealPicked();
  });
  tb.addEventListener('keydown', (e) => {
    const i = idxOf(e);
    if (i < 0) return;
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setPick(T.pickRows(pickState, i, mods(e)), table); revealPicked(); }
    else if (e.key === 'Escape') { setPick(null, table); }
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); const t = trs[i + (e.key === 'ArrowDown' ? 1 : -1)]; if (t) t.focus(); }
  });
}
document.addEventListener('pointerup', () => { if (!pickDrag) return; pickDrag = null; revealPicked(); });
document.addEventListener('pointercancel', () => { pickDrag = null; });
let weakSeq = 0, weakCache = new Map(), weakVersion = 0;
function weakStats(name, m) {
  if (weakVersion !== RunDB.version) { weakCache.clear(); weakVersion = RunDB.version; }
  const key = `${name}|${m}`;
  if (weakCache.has(key)) return weakCache.get(key);
  const entry = { done: false, promise: null };
  weakCache.set(key, entry);
  entry.promise = (async () => {
    const t0 = performance.now(), acc = T.noteStatsAcc(name, m);
    await RunDB.scan(name, m, acc.add);
    const newest = (await RunDB.page({ score: name, offset: 0, limit: 1 }))[0];
    const out = { st: acc.result(), bpb: newest ? newest.beatsPerBar : 4 };
    entry.done = true; entry.value = out;
    console.log(`[TIMING] statistiche ${Math.round(performance.now() - t0)} ms (${out.st.runs} prove)`);
    return out;
  })();
  entry.promise.catch(() => { if (weakCache.get(key) === entry) weakCache.delete(key); });
  return entry;
}
async function renderWeak() {
  renderBarMap(); applyWeak(); // stessi dati e stessi momenti: prove nuove, spartito, mano o modalità cambiati
  if (pickScope !== pickScopeNow()) { pickState = null; pickKeys = []; clearPickMarks(); } // altro spartito, mano o modalità: la selezione non vale più
  const seq = ++weakSeq, box = $('weak');
  const name = curKey(), m = $('mode').value;
  const mt = m === 'timed' ? 'a tempo' : 'aspetta';
  const p = (text, cls) => { const e = document.createElement('p'); e.textContent = text; e.className = cls || 'weakline'; box.appendChild(e); return e; };
  const entry = weakStats(name, m);
  if (!entry.done) { box.innerHTML = ''; p('Dove sbagli di più', 'weaktitle'); p('Calcolo delle statistiche…', 'weakline lastmeta'); }
  let res;
  try { res = await entry.promise; }
  catch (e) { console.error('[RUNS] statistiche non calcolate', e); if (seq === weakSeq) { box.innerHTML = ''; p('Dove sbagli di più', 'weaktitle'); p('Statistiche non disponibili: ' + e.message); } return; }
  if (seq !== weakSeq) return;
  box.innerHTML = '';
  p('Dove sbagli di più', 'weaktitle');
  const { st, bpb } = res;
  const keep = pickScope === pickScopeNow() ? pickKeys : [];
  pickShown = []; pickKeys = []; pickState = null; clearPickMarks(); // senza tabella (nessuna prova, nessun errore) non c'è selezione
  if (!st.runs) { p(`Nessuna prova «${mt}» con dettaglio su questo spartito: dopo la prossima qui vedi le note su cui sbagli, l'errore più comune e come cambia nel tempo.`); return; }
  const totalErr = Object.values(st.kinds).reduce((a, b) => a + b, 0);
  p(`Calcolato su ${st.runs} ${st.runs === 1 ? 'prova' : 'prove'} «${mt}» di questo spartito.`, 'weakline lastmeta');
  if (!totalErr) { p('Nessun errore: continua così!'); return; }
  p(`L'errore più comune: ${KIND_IT[st.common]} (${st.kinds[st.common]} su ${totalErr} errori).`);
  if (st.pairs.length) p('Scambi più frequenti: ' + st.pairs.slice(0, 3).map((x) => `${T.noteName(x.played)} al posto di ${T.noteName(x.expected)} (×${x.count})`).join(', ') + '.');
  const hard = st.bars.filter((b) => b.errors > 0).slice(0, 3);
  if (hard.length) p('Battute più difficili: ' + hard.map((b) => `${b.bar} (${Math.round(100 * b.rate)}% di errori)`).join(', ') + '.');
  const names = (ms) => ms.map(T.noteName).join(', ');
  pickShown = st.notes.filter((n) => n.errors > 0).slice(0, 8);
  { const rows = T.pickKeepKeys(keep, pickShown); pickState = rows.length ? { rows, anchor: rows[0] } : null; }
  const rows = pickShown.map((n) => {
    const what = [];
    if (n.counts.late) what.push(`tardi ×${n.counts.late}`);
    if (n.counts.early) what.push(`presto ×${n.counts.early}`);
    if (n.counts.missed) what.push(`mancata ×${n.counts.missed}`);
    if (n.counts.short) what.push(`rilasciata presto ×${n.counts.short}`);
    if (n.wrong) what.push('suonate: ' + n.confusions.slice(0, 3).map((c) => `${T.noteName(c.midi)} ×${c.count}`).join(', '));
    const bar = Math.floor(n.beat / bpb), tr = n.trend ? TREND_IT[n.trend] : ['–', ''];
    return [[`${bar + 1} · ${+(n.beat - bar * bpb + 1).toFixed(2)}`], [names(n.midis)], [`${n.errors}/${n.runs} (${Math.round(100 * n.rate)}%)`, 'num'], [what.join('; ')], [m === 'timed' ? msText(n.meanOffsetMs === null ? null : Math.round(n.meanOffsetMs)) : '–', 'num'], tr];
  });
  const wrap = document.createElement('div'); wrap.className = 'tablewrap';
  const table = makeTable(['Battuta · battito', 'Nota', 'Errori', 'Cosa succede', 'Scarto medio', 'Andamento'], rows);
  wrap.appendChild(table);
  box.appendChild(wrap);
  wirePick(table);
  p('Clic su una riga: la evidenzia sullo spartito (riquadro dorato). Ctrl+clic ne aggiunge o toglie una, Maiusc+clic seleziona un intervallo, con il mouse puoi anche trascinare sulle righe; Esc toglie la selezione.', 'weakline lastmeta');
  p('Andamento: ultime 5 prove contro le precedenti (servono almeno 3 e 3). Scarto medio: positivo = in ritardo.', 'weakline lastmeta');
}
// Mappa delle battute (T.barMapAcc): una colonna per battuta, più scuro = più note giuste; vuoto = battuta non suonata. Due viste (#barmapview): una riga per prova (le ultime 25, 50, 100 o 200 a scelta in #barmapn, il default 25: mostra il miglioramento giro per giro dentro la stessa sessione)
// o una riga per giorno (gli ultimi BARMAP_DAYS, tutte le prove del giorno insieme). Colore della mano scelta (come nel grafico); non usa i colori a tempo.
//TODO: non provata a fondo in un browser vero (solo Chromium headless); con molte battute (brani lunghi) le colonne diventano strette e non c'è scorrimento orizzontale; unisce prove a BPM diversi come «Dove sbagli di più»; la vista per prova non dice BPM né tenuta di ogni prova
const BARMAP_DAYS = 14;
let barMapSeq = 0, barMapCache = new Map(), barMapVersion = 0;
async function renderBarMap() {
  const seq = ++barMapSeq, box = $('barmap'), name = curKey(), m = $('mode').value, hands = T.splitScoreKey(name).hands, byRun = $('barmapview').value === 'runs';
  if (barMapVersion !== RunDB.version) { barMapCache.clear(); barMapVersion = RunDB.version; }
  const key = `${name}|${m}`;
  let res = barMapCache.get(key);
  try {
    if (!res) {
      const acc = T.barMapAcc(name, m);
      await RunDB.scan(name, m, acc.add);
      res = { days: acc.result(BARMAP_DAYS), runs: acc.runsResult() };
      barMapCache.set(key, res);
    }
  } catch (e) { console.error('[RUNS] mappa per battuta non calcolata', e.message, e.stack); if (seq === barMapSeq) { box.innerHTML = ''; $('barmapopt').hidden = true; } return; }
  if (seq !== barMapSeq) return;
  const n = res.days.bars, lines = byRun ? res.runs.slice(-Number($('barmapn').value)) : res.days.days;
  $('barmapopt').hidden = !res.runs.length || !n; $('barmapnbox').hidden = !byRun;
  if (!lines.length || !n) { box.innerHTML = ''; return; }
  const pad = (x) => String(x).padStart(2, '0'), fmt = (day) => day.slice(8, 10) + '/' + day.slice(5, 7);
  const label = (d) => byRun ? `${fmt(d.day)} ${pad(new Date(d.at).getHours())}:${pad(new Date(d.at).getMinutes())}` : fmt(d.day);
  const W = Math.min(700, Math.max(300, $('chart').clientWidth || 640)), L = byRun ? 84 : 48, T0 = 22, rowH = byRun ? 20 : 24;
  const cw = Math.min(44, (W - L - 4) / n), H = T0 + lines.length * rowH + 4, ink = HAND_INK[hands];
  const step = cw >= 18 ? 1 : cw >= 10 ? 2 : 5;
  const head = Array.from({ length: n }, (_, i) => ((i + 1) % step === 0 || i === 0) ? `<text x="${L + i * cw + cw / 2}" y="14" text-anchor="middle">${i + 1}</text>` : '').join('');
  const rows = lines.map((d, r) => {
    const y = T0 + r * rowH, byBar = new Map(d.cells.map((c) => [c.bar, c]));
    const cells = Array.from({ length: n }, (_, i) => {
      const c = byBar.get(i + 1), x = L + i * cw;
      if (!c) return `<rect x="${x + 1}" y="${y + 1}" width="${cw - 2}" height="${rowH - 2}" rx="3" fill="#f3f4f6"><title>Battuta ${i + 1}, ${label(d)}: non suonata</title></rect>`;
      const op = (0.12 + 0.88 * c.pct / 100).toFixed(2), txt = cw >= 26 ? `<text x="${x + cw / 2}" y="${y + rowH / 2 + 4}" text-anchor="middle" style="fill:${c.pct >= 55 ? '#fff' : 'var(--ink)'};font-weight:600">${c.pct}</text>` : '';
      return `<rect x="${x + 1}" y="${y + 1}" width="${cw - 2}" height="${rowH - 2}" rx="3" fill="${ink}" fill-opacity="${op}"><title>Battuta ${i + 1}, ${label(d)}: ${c.pct}% di note giuste su ${c.n}</title></rect>${txt}`;
    }).join('');
    // una riga più marcata dove cambia il giorno (vista per prova)
    const newDay = byRun && r > 0 && lines[r - 1].day !== d.day ? `<line x1="0" x2="${W}" y1="${y}" y2="${y}" stroke="#b8bcc6" stroke-dasharray="3 3"/>` : '';
    const open = byRun && d.id ? ` class="barrun" data-id="${d.id}" role="button" tabindex="0" aria-label="Mostra sullo spartito la prova del ${label(d)}"` : '';
    return `${newDay}<g${open}><text x="${L - 8}" y="${y + rowH / 2 + 4}" text-anchor="end">${label(d)}</text>${cells}</g>`;
  }).join('');
  const what = byRun ? `le ultime ${lines.length} prove${res.runs.length > lines.length ? ' su ' + res.runs.length : ''}` : `gli ultimi ${lines.length} giorni di prova`;
  box.innerHTML = `<h3 class="weaktitle" style="margin-top:16px">Battuta per battuta nel tempo</h3><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Note giuste per battuta, ${what}, ${HAND_IT[hands]}" style="width:100%;height:auto;font-size:11px">${head}${rows}</svg>`
    + `<p class="weakline lastmeta">${byRun ? `Una riga per prova o giro (${what}; le più recenti in basso, una linea tratteggiata dove cambia il giorno)` : 'Una riga per giorno (tutte le prove del giorno insieme)'}, una colonna per battuta (${HAND_IT[hands]}, «${m === 'timed' ? 'a tempo' : 'aspetta'}»): più scuro = più note giuste, il numero è la percentuale. Grigio chiaro = battuta non suonata. I tentativi scartati (resettati a metà) non compaiono.${byRun ? ' Clic su una riga: la prova si apre sullo spartito.' : ''} Entrano anche i giri di ripetizione su poche battute.</p>`;
}
// Clic (o Invio) su una riga della vista per prova: la prova si apre sullo spartito
{
  const box = $('barmap'), open = (e) => { const g = e.target.closest && e.target.closest('.barrun'); if (g) showRunOnScore(g.dataset.id); };
  box.addEventListener('click', open);
  box.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(e); } });
}
$('runsfilter').onchange = () => { runsPage = 0; renderRuns(); };

