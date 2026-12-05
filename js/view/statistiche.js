// «Dove sbagli di più»: statistiche per nota su tutte le prove con dettaglio dello spartito scelto, nella modalità scelta, accumulate una prova alla volta dall'archivio (T.noteStatsAcc, a cursore: in memoria non c'è mai più di una prova). Il risultato resta in cache finché l'archivio non cambia (RunDB.version).
//TODO: le prove sono unite a qualunque BPM e a qualunque versione dello spartito (le note si riconoscono da battito e altezze): un errore a 40 BPM pesa come uno a 120
const KIND_IT = { missed: 'note mancate', late: 'note in ritardo', early: 'note in anticipo', short: 'note lasciate troppo presto', wrong: 'tasti sbagliati' };
const TREND_IT = { better: ['↘ meglio', 'st-ok'], worse: ['↗ peggio', 'st-bad'], same: ['→ uguale', ''] };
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
  if (!st.runs) { p(`Nessuna prova «${mt}» con dettaglio su questo spartito: dopo la prossima qui vedi le note su cui sbagli, l'errore più comune e come cambia nel tempo.`); return; }
  const totalErr = Object.values(st.kinds).reduce((a, b) => a + b, 0);
  p(`Calcolato su ${st.runs} ${st.runs === 1 ? 'prova' : 'prove'} «${mt}» di questo spartito.`, 'weakline lastmeta');
  if (!totalErr) { p('Nessun errore: continua così!'); return; }
  p(`L'errore più comune: ${KIND_IT[st.common]} (${st.kinds[st.common]} su ${totalErr} errori).`);
  if (st.pairs.length) p('Scambi più frequenti: ' + st.pairs.slice(0, 3).map((x) => `${T.noteName(x.played)} al posto di ${T.noteName(x.expected)} (×${x.count})`).join(', ') + '.');
  const hard = st.bars.filter((b) => b.errors > 0).slice(0, 3);
  if (hard.length) p('Battute più difficili: ' + hard.map((b) => `${b.bar} (${Math.round(100 * b.rate)}% di errori)`).join(', ') + '.');
  const names = (ms) => ms.map(T.noteName).join(', ');
  const rows = st.notes.filter((n) => n.errors > 0).slice(0, 8).map((n) => {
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
  wrap.appendChild(makeTable(['Battuta · battito', 'Nota', 'Errori', 'Cosa succede', 'Scarto medio', 'Andamento'], rows));
  box.appendChild(wrap);
  p('Andamento: ultime 5 prove contro le precedenti (servono almeno 3 e 3). Scarto medio: positivo = in ritardo.', 'weakline lastmeta');
}
// Mappa battuta × giorno (T.barMapAcc): una riga per giorno (gli ultimi BARMAP_DAYS), una colonna per battuta, più scuro = più note giuste; vuoto = battuta non suonata quel giorno. Colore della mano scelta (come nel grafico); non usa i colori a tempo.
//TODO: non provata a fondo in un browser vero (solo Chromium headless); con molte battute (brani lunghi) le colonne diventano strette e non c'è scorrimento orizzontale; unisce prove a BPM diversi come «Dove sbagli di più»
const BARMAP_DAYS = 14;
let barMapSeq = 0, barMapCache = new Map(), barMapVersion = 0;
async function renderBarMap() {
  const seq = ++barMapSeq, box = $('barmap'), name = curKey(), m = $('mode').value, hands = T.splitScoreKey(name).hands;
  if (barMapVersion !== RunDB.version) { barMapCache.clear(); barMapVersion = RunDB.version; }
  const key = `${name}|${m}`;
  let res = barMapCache.get(key);
  try {
    if (!res) {
      const acc = T.barMapAcc(name, m);
      await RunDB.scan(name, m, acc.add);
      res = acc.result(BARMAP_DAYS);
      barMapCache.set(key, res);
    }
  } catch (e) { console.error('[RUNS] mappa per battuta non calcolata', e.message, e.stack); if (seq === barMapSeq) box.innerHTML = ''; return; }
  if (seq !== barMapSeq) return;
  if (!res.days.length || !res.bars) { box.innerHTML = ''; return; }
  const W = Math.min(700, Math.max(300, $('chart').clientWidth || 640)), L = 48, T0 = 22, rowH = 24, n = res.bars;
  const cw = Math.min(44, (W - L - 4) / n), H = T0 + res.days.length * rowH + 4, ink = HAND_INK[hands];
  const fmt = (day) => day.slice(8, 10) + '/' + day.slice(5, 7);
  const step = cw >= 18 ? 1 : cw >= 10 ? 2 : 5;
  const head = Array.from({ length: n }, (_, i) => ((i + 1) % step === 0 || i === 0) ? `<text x="${L + i * cw + cw / 2}" y="14" text-anchor="middle">${i + 1}</text>` : '').join('');
  const rows = res.days.map((d, r) => {
    const y = T0 + r * rowH, byBar = new Map(d.cells.map((c) => [c.bar, c]));
    const cells = Array.from({ length: n }, (_, i) => {
      const c = byBar.get(i + 1), x = L + i * cw;
      if (!c) return `<rect x="${x + 1}" y="${y + 1}" width="${cw - 2}" height="${rowH - 2}" rx="3" fill="#f3f4f6"><title>Battuta ${i + 1}, ${fmt(d.day)}: non suonata</title></rect>`;
      const op = (0.12 + 0.88 * c.pct / 100).toFixed(2), txt = cw >= 26 ? `<text x="${x + cw / 2}" y="${y + rowH / 2 + 4}" text-anchor="middle" style="fill:${c.pct >= 55 ? '#fff' : 'var(--ink)'};font-weight:600">${c.pct}</text>` : '';
      return `<rect x="${x + 1}" y="${y + 1}" width="${cw - 2}" height="${rowH - 2}" rx="3" fill="${ink}" fill-opacity="${op}"><title>Battuta ${i + 1}, ${fmt(d.day)}: ${c.pct}% di note giuste su ${c.n}</title></rect>${txt}`;
    }).join('');
    return `<text x="${L - 8}" y="${y + rowH / 2 + 4}" text-anchor="end">${fmt(d.day)}</text>${cells}`;
  }).join('');
  box.innerHTML = `<h3 class="weaktitle" style="margin-top:16px">Battuta per battuta nel tempo</h3><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Note giuste per battuta negli ultimi ${res.days.length} giorni di prova, ${HAND_IT[hands]}" style="width:100%;height:auto;font-size:11px">${head}${rows}</svg>`
    + `<p class="weakline lastmeta">Una riga per giorno, una colonna per battuta (${HAND_IT[hands]}, «${m === 'timed' ? 'a tempo' : 'aspetta'}»): più scuro = più note giuste, il numero è la percentuale. Grigio chiaro = battuta non suonata quel giorno. Entrano anche i giri di ripetizione su poche battute.</p>`;
}
$('runsfilter').onchange = () => { runsPage = 0; renderRuns(); };

