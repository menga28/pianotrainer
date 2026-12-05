// Sezione «Progressi»: serie di giorni, obiettivo della settimana (su tutto lo storico) e grafico delle prove dello spartito scelto (percentuale per prova, asse x = ordine delle prove).
// Quante prove mostrare lo sceglie #chartrange (ultime 30, ultime 100 o tutte, il default; 0 = tutte): non si salva, a ogni apertura si riparte da «tutte».
//TODO: con lo storico pieno (HISTORY_MAX = 1000 prove) «tutte» è un punto ogni 0,6 px e non si legge: da provare con tante prove; se serve, default alle ultime 100 o salvataggio della scelta in sanitizeSettings
const chartRuns = () => Number($('chartrange').value) || Infinity;
// Obiettivo scelto nelle impostazioni (i campi vuoti o fuori limiti tornano al default dentro T.weekGoal).
const weekGoalSetting = () => ({ runs: Number($('goalruns').value), minPercent: Number($('goalpct').value) });
const HAND_INK = { both: 'var(--ink)', right: '#0e7490', left: '#92400e' }, HAND_IT = { both: 'insieme', right: 'mano destra', left: 'mano sinistra' };
function renderProgress() {
  const base = SPARTITI[Number($('exercise').value)].name, name = curKey(), now = new Date(), hist = progress.history;
  const st = T.streak(hist, now), wk = T.weekGoal(hist, now, weekGoalSetting()), series = T.seriesAllHands(hist, base, chartRuns());
  const recs = ['wait', 'timed'].map((m) => progress.records[T.recordKey(name, m)]).filter(Boolean);
  const best = recs.length ? Math.max(...recs.map((r) => r.percent)) : null, total = hist.filter((h) => h.score === name).length;
  $('stats').innerHTML =
    `<div class="stat"><div class="k">Serie</div><div class="v">${st} ${st === 1 ? 'giorno' : 'giorni'}</div><div class="s">${st ? 'di fila con almeno una prova' : 'suona oggi per iniziare'}</div></div>` +
    `<div class="stat"><div class="k">Obiettivo della settimana</div><div class="v">${Math.min(wk.good, wk.target)}/${wk.target}</div><div class="bar"><i style="width:${Math.min(100, Math.round(100 * wk.good / wk.target))}%"></i></div><div class="s">${wk.done ? 'Obiettivo raggiunto!' : `prove da ${wk.minPercent}% in su (${wk.runs} fatte)`}</div></div>` +
    `<div class="stat"><div class="k">Questo spartito</div><div class="v">${best === null ? '–' : best + '%'}</div><div class="s">${best === null ? 'nessuna prova registrata' : `miglior risultato · ${total} ${total === 1 ? 'prova' : 'prove'}`}</div></div>`;
  $('chartleg').hidden = !series.length;
  if (!series.length) { $('chart').innerHTML = '<div class="empty">Dopo la prima prova su questo spartito qui vedi come cambiano i risultati.</div>'; return; }
  const W = Math.min(700, Math.max(300, $('chart').clientWidth || 640)), H = W < 500 ? 190 : 220, L = 34, R = 64, T0 = 12, B = 26, n = series.length;
  $('chartleg').style.paddingLeft = (100 * L / W) + '%';
  const lo = T.chartFloor(series.map((r) => r.percent)), span = 100 - lo;
  const x = (i) => (n === 1 ? (L + W - R) / 2 : L + (i * (W - L - R)) / (n - 1)), y = (v) => T0 + ((100 - v) * (H - T0 - B)) / span;
  const fmt = (iso) => new Date(iso).toLocaleDateString('it-IT', { day: '2-digit', month: '2-digit' });
  const grid = [lo, ...T.GRADE.STAR_MIN.filter((m) => m > lo), 100].map((v) => `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="#d1d5db" stroke-width="1" ${v > lo && v < 100 ? 'stroke-dasharray="4 4"' : ''}/>${v < 100 ? `<text x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${v}</text>` : ''}`).join('');
  // Una serie per mano e modalità: insieme in nero, destra e sinistra in due colori che non sono quelli a tempo (verde/arancione/viola/rosso/blu); a tempo cerchi pieni, «aspetta» quadrati vuoti.
  const handOf = series.map((r) => T.splitScoreKey(r.score).hands), present = T.HANDS.filter((h) => handOf.includes(h));
  const line = (mode, dash, hands) => {
    const pts = series.map((r, i) => [r, i]).filter(([r, i]) => r.mode === mode && handOf[i] === hands), ink = HAND_INK[hands];
    return (pts.length > 1 ? `<polyline fill="none" stroke="${ink}" stroke-width="2" ${dash ? 'stroke-dasharray="6 4" opacity=".55"' : ''} points="${pts.map(([r, i]) => x(i) + ',' + y(r.percent)).join(' ')}"/>` : '') +
      pts.map(([r, i]) => {
        const tip = `<title>${new Date(r.at).toLocaleString('it-IT', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })} · ${HAND_IT[hands]} · ${mode === 'timed' ? 'a tempo' : 'aspetta'}${r.bpm ? ' ' + r.bpm + ' BPM' : ''} · ${r.percent}% · ${r.stars} ${r.stars === 1 ? 'stella' : 'stelle'}</title>`;
        return mode === 'timed' ? `<circle cx="${x(i)}" cy="${y(r.percent)}" r="5" fill="${ink}">${tip}</circle>` : `<rect x="${x(i) - 4.5}" y="${y(r.percent) - 4.5}" width="9" height="9" fill="#fff" stroke="${ink}" stroke-width="2">${tip}</rect>`;
      }).join('');
  };
  const lines = present.map((h) => line('wait', true, h) + line('timed', false, h)).join('');
  // Fasce delle stelle in tre gialli (più stelle = meno trasparente) con, a destra, quante prove hanno 1, 2 e 3 stelle; righe verticali tra giorni, settimane o mesi secondo quanti ce ne sono.
  // Il giallo vale solo per le stelle in questo grafico (non è uno dei colori semantici a tempo). Le stelle in «Aspetta» dipendono dagli errori, non dalla percentuale: il conteggio segue le stelle, le fasce la percentuale.
  const STAR_YELLOW = '#f5c400', STAR_ALPHA = [0.2, 0.4, 0.7], edges = [...T.GRADE.STAR_MIN, 100], counts = T.starCounts(series);
  const bandY = [0, 1, 2].map((k) => ({ top: y(edges[k + 1]), bot: y(Math.max(lo, edges[k])) }));
  const bands = bandY.map((b, k) => `<rect x="${L}" y="${b.top}" width="${W - L - R}" height="${b.bot - b.top}" fill="${STAR_YELLOW}" fill-opacity="${STAR_ALPHA[k]}"/>`).join('');
  const ly = bandY.map((b) => (b.top + b.bot) / 2 + 4);
  if (ly[0] - ly[1] < 13) ly[1] = ly[0] - 13;
  if (ly[1] - ly[2] < 13) ly[2] = Math.max(8, ly[1] - 13);
  const counted = [0, 1, 2].map((k) => `<text x="${W - R + 8}" y="${ly[k]}" style="fill:var(--ink);font-weight:700">${'★'.repeat(k + 1)} ${counts[k]}<title>${counts[k]} ${counts[k] === 1 ? 'prova' : 'prove'} con ${k + 1} ${k ? 'stelle' : 'stella'} (tra le ${n} mostrate)</title></text>`).join('');
  const sp = T.chartSpans(series), stepX = n > 1 ? (W - L - R) / (n - 1) : W - L - R;
  const edgeX = (i) => (i === 0 ? L : i === sp.spans.length ? W - R : x(sp.spans[i].from) - stepX / 2);
  const MESI = ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic'];
  const spanLabel = (sg, i) => sp.unit === 'month' ? MESI[Number(sg.key.slice(5, 7)) - 1] + (i === 0 || sg.key.endsWith('-01') ? ' ' + sg.key.slice(2, 4) : '') : sg.key.slice(8, 10) + '/' + sg.key.slice(5, 7);
  const vlines = sp.spans.slice(1).map((_, i) => `<line x1="${edgeX(i + 1)}" x2="${edgeX(i + 1)}" y1="${T0}" y2="${H - B}" stroke="#9ca3af" stroke-width="1" stroke-dasharray="2 3"/>`).join('');
  const labels = sp.spans.map((sg, i) => (edgeX(i + 1) - edgeX(i) >= 36 ? `<text x="${(edgeX(i) + edgeX(i + 1)) / 2}" y="${H - 6}" text-anchor="middle">${spanLabel(sg, i)}</text>` : '')).join('');
  const unitName = { day: 'giorni', week: 'settimane', month: 'mesi' }[sp.unit];
  $('chartleg').innerHTML = '<span>● a tempo</span><span>▢ aspetta</span>' +
    (present.length > 1 || present[0] !== 'both' ? present.map((h) => `<span><i class="sw" style="background:${HAND_INK[h]};border-color:${HAND_INK[h]}"></i>${HAND_IT[h]}</span>`).join('') : '') +
    [0, 1, 2].map((k) => `<span><i class="sw" style="background:${STAR_YELLOW};opacity:${STAR_ALPHA[k]}"></i>${'★'.repeat(k + 1)}</span>`).join('') +
    `<span>a destra: prove per numero di stelle · righe grigie: soglie a tempo (60, 85, 95) · righe verticali: ${unitName}</span>`;
  const last = series[n - 1], top = Math.max(...series.map((r) => r.percent));
  $('chart').innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${n} prove di ${base}${present.length > 1 || present[0] !== 'both' ? ' (' + present.map((h) => HAND_IT[h]).join(', ') + ')' : ''}: dal ${fmt(series[0].at)} al ${fmt(last.at)}, ultimo risultato ${last.percent}%, migliore ${top}%; prove con 1 stella ${counts[0]}, con 2 stelle ${counts[1]}, con 3 stelle ${counts[2]}">${bands}${grid}${vlines}${lines}${counted}${labels}</svg>`;
}
