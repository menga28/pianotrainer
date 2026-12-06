// ---------- Calendario: quanto hai suonato davvero, giorno per giorno
// Il tempo si ricava dalle prove salvate (T.practiceBlocks: una pausa oltre T.PRACTICE_PAUSE_MS chiude il blocco), per tutto lo storico, non dal tempo con la pagina aperta. Le prove si leggono dai riepiloghi (RunDB.scan) e il calcolo resta in cache finché l'archivio non cambia (RunDB.version).
//TODO: provato in Chromium headless con prove finte nell'archivio; non provato su telefono né con mesi di prove vere (la lettura di tutti i riepiloghi è a cursore, ma con decine di migliaia di prove va misurata)
let calYear = new Date().getFullYear(), calMonth = new Date().getMonth(), calSel = null, calData = null, calSeq = 0;
const WD_IT = ['lun', 'mar', 'mer', 'gio', 'ven', 'sab', 'dom'];
const pad2c = (n) => String(n).padStart(2, '0');
const todayKey = () => T.dayKey(new Date().toISOString());
const hhmm = (ms) => { const d = new Date(ms); return `${pad2c(d.getHours())}:${pad2c(d.getMinutes())}`; };

// Legge tutte le prove (una volta per versione dell'archivio) e calcola quote e blocchi.
async function loadCalendar() {
  if (calData && calData.version === RunDB.version) return calData;
  const rows = [];
  await RunDB.scan(null, null, (d) => rows.push({ at: Date.parse(d.at), iso: d.at, score: d.score }));
  const times = rows.map((r) => r.at), shares = T.practiceShares(times), blocks = T.practiceBlocks(times);
  const items = rows.map((r, i) => ({ at: r.iso, ms: shares[i] }));
  return (calData = { version: RunDB.version, rows, shares, blocks, totals: T.dayTotals(items) });
}

async function renderCalendar() {
  const seq = ++calSeq;
  let data;
  try { data = await loadCalendar(); }
  catch (e) { console.error('[CAL] calendario non calcolato', e); if (seq === calSeq) $('caldetail').textContent = 'Calendario non disponibile: ' + e.message; return; }
  if (seq !== calSeq || tab !== 'calendario') return;
  const m = T.calendarMonth(calYear, calMonth, data.totals), s = T.calendarStats(data.totals, calYear, calMonth), today = todayKey();
  $('caltitle').textContent = m.title;
  $('calsum').innerHTML = s.days
    ? `<span>Tempo nel mese <b>${T.formatDuration(s.ms)}</b></span><span>Giorni con pratica <b>${s.days}</b></span><span>Media per giorno <b>${T.formatDuration(s.avgMs)}</b></span><span>Giorno migliore <b>${Number(s.best.date.slice(8))} · ${T.formatDuration(s.best.ms)}</b></span>`
    : '<span>Nessuna pratica in questo mese.</span>';
  const grid = $('calgrid');
  grid.textContent = '';
  WD_IT.forEach((w) => { const h = document.createElement('div'); h.className = 'wd'; h.textContent = w; grid.appendChild(h); });
  m.weeks.flat().forEach((d) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `day l${d.level}${d.inMonth ? '' : ' out'}${d.date === today ? ' today' : ''}`;
    b.setAttribute('aria-pressed', String(d.date === calSel));
    b.setAttribute('aria-label', `${d.day} ${m.title.split(' ')[0]}${d.ms ? ', ' + T.formatDuration(d.ms) : ', niente'}`);
    b.dataset.date = d.date;
    b.innerHTML = `<span class="n">${d.day}</span><span class="m">${d.ms ? T.formatDuration(d.ms).replace(' min', "'") : ''}</span>`;
    b.onclick = () => { calSel = calSel === d.date ? null : d.date; renderCalendar(); };
    grid.appendChild(b);
  });
  renderCalDay(data);
}

// Dettaglio del giorno scelto: i blocchi di pratica (da quando a quando) e il tempo per spartito.
function renderCalDay(data) {
  const box = $('caldetail');
  box.textContent = '';
  if (!calSel) { box.innerHTML = '<small class="hint">Tocca un giorno per vedere i blocchi di pratica e gli spartiti.</small>'; return; }
  const dayOf = (i) => T.dayKey(data.rows[i].iso);
  const per = new Map(), blocks = [];
  data.blocks.forEach((b) => {
    let ms = 0, runs = 0;
    b.idx.forEach((i, k) => { if (dayOf(i) !== calSel) return; ms += b.shares[k]; runs++; per.set(data.rows[i].score, (per.get(data.rows[i].score) || 0) + b.shares[k]); });
    if (runs) blocks.push({ from: data.rows[b.first].at - b.shares[0], to: data.rows[b.last].at, ms, runs });
  });
  const h = document.createElement('h3');
  const [y, mo, d] = calSel.split('-').map(Number);
  h.textContent = `${d} ${T.calendarMonth(y, mo - 1, {}).title.split(' ')[0]} ${y}`;
  box.appendChild(h);
  if (!blocks.length) { const p = document.createElement('p'); p.textContent = 'Nessuna pratica questo giorno.'; box.appendChild(p); return; }
  const total = blocks.reduce((a, b) => a + b.ms, 0), p = document.createElement('p');
  p.textContent = `In tutto ${T.formatDuration(total)}, ${blocks.reduce((a, b) => a + b.runs, 0)} prove.`;
  box.appendChild(p);
  const ul = document.createElement('ul');
  blocks.forEach((b) => { const li = document.createElement('li'); li.textContent = `${hhmm(b.from)}–${hhmm(b.to)} · ${T.formatDuration(b.ms)} · ${b.runs} ${b.runs === 1 ? 'prova' : 'prove'}`; ul.appendChild(li); });
  box.appendChild(ul);
  const ul2 = document.createElement('ul');
  [...per].sort((a, b) => b[1] - a[1]).forEach(([score, ms]) => { const li = document.createElement('li'); li.textContent = `${score}: ${T.formatDuration(ms)}`; ul2.appendChild(li); });
  box.appendChild(ul2);
}

$('calprev').onclick = () => { calMonth--; if (calMonth < 0) { calMonth = 11; calYear--; } renderCalendar(); };
$('calnext').onclick = () => { calMonth++; if (calMonth > 11) { calMonth = 0; calYear++; } renderCalendar(); };
$('caltoday').onclick = () => { const n = new Date(); calYear = n.getFullYear(); calMonth = n.getMonth(); calSel = todayKey(); renderCalendar(); };
