const STATUS_IT = { ok: 'a tempo', early: 'presto', late: 'tardi', short: 'rilasciata troppo presto', missed: 'mancata', pending: 'non suonata' };
const EVENT_IT = { ok: 'a tempo', early: 'presto', late: 'tardi', wrong: 'sbagliata', partial: 'accordo incompleto', extra: 'in più', ignored: 'ignorata (prima del «Via!»)', restart: 'tasto di ripartenza (non conta)', start: 'avvio della prova', short: 'rilasciata troppo presto', released: 'rilasciata' };
const stClass = (t) => ({ ok: 'st-ok', early: 'st-early', late: 'st-late', missed: 'st-bad', short: 'st-bad', wrong: 'st-bad' })[t] || '';
const msText = (v) => (v === null || v === undefined ? '–' : `${v > 0 ? '+' : ''}${v} ms`);
const stars = (n) => '★'.repeat(n) + '☆'.repeat(3 - n);
const DISCARD_IT = { auto: 'riavvio automatico', stop: 'fermata o ricominciata' };
// Riga dell'elenco per un tentativo scartato: quante note ha giocato e il punteggio sulle sole note giocate (il resto del brano non è stato provato).
const discardedText = (run) => `scartata (${DISCARD_IT[run.discarded]}) · ${run.notes.filter((n) => n.status !== 'pending').length} note · ${run.percent}%`;
const when = (iso) => new Date(iso).toLocaleString('it-IT', { dateStyle: 'medium', timeStyle: 'short' });
function cell(tr, text, cls, tag = 'td') { const c = document.createElement(tag); c.textContent = text; if (cls) c.className = cls; tr.appendChild(c); return c; }
function makeTable(heads, rows) {
  const t = document.createElement('table'); t.className = 'lr';
  const hr = document.createElement('tr'); heads.forEach((h) => cell(hr, h, '', 'th'));
  const th = document.createElement('thead'); th.appendChild(hr); t.appendChild(th);
  const tb = document.createElement('tbody');
  rows.forEach((cells) => { const tr = document.createElement('tr'); cells.forEach(([text, cls]) => cell(tr, text, cls)); tb.appendChild(tr); });
  t.appendChild(tb);
  return t;
}

// Elimina una prova ovunque: dettaglio nel browser, storico/record/lapide nei progressi (T.removeRun) e, se il server risponde, sul server (la lapide parte con syncProgress; offline resta in progress.deleted e parte alla prossima sincronizzazione).
//TODO: la cancellazione non si può annullare e non c'è un modo per eliminare più prove insieme
async function deleteRun(id) {
  if (runsBusy) return;
  runsBusy = true; runsAsk = null;
  const msg = $('runsmsg'); msg.textContent = '';
  try {
    await RunDB.delMany([id]);
    progress = T.removeRun(progress, id); saveLocalProgress();
    if (runsSel === id) runsSel = null;
    await loadRuns();
    updateScoreLabels();
    msg.textContent = 'Prova eliminata.';
    runsFocus = { id: runsSel, what: 'row' };
  } catch (e) {
    console.error('[RUNS] cancellazione fallita', e);
    msg.textContent = 'Prova non eliminata: ' + e.message;
  } finally { runsBusy = false; renderRuns(); }
  syncProgress();
}

// Il testo di ogni colonna dell'elenco (lo stesso che si vede e su cui filtrano i campi sopra la tabella)
const runCols = (run) => [when(run.at), run.score, (run.mode === 'timed' ? 'a tempo' + (run.bpm ? ' ' + run.bpm : '') : 'aspetta') + (run.fromBeat > 0 ? ' (parziale)' : ''), run.discarded ? discardedText(run) : `${stars(run.stars)} ${run.percent}%`];
// Filtri per colonna (T.columnMatch: testo contenuto, «>80» sul risultato). Con un filtro attivo si leggono i riepiloghi di tutte le prove (a cursore, si tengono solo quelli che passano) e la paginazione è su quell'elenco; senza filtri resta la lettura a pagine dall'archivio.
//TODO: con un filtro attivo ogni modifica rilegge tutti i riepiloghi (con migliaia di prove ci mette un po'): si ferma solo in cache finché le prove non cambiano; non provato con uno storico lungo vero
let runsFilters = ['', '', '', ''], runsFilterCache = null;
const runsFiltersOn = () => runsFilters.some((q) => q.trim());
async function filteredRuns(score) {
  const key = `${RunDB.version}|${score}|${JSON.stringify(runsFilters)}`;
  if (runsFilterCache && runsFilterCache.key === key) return runsFilterCache.list;
  const list = [];
  await RunDB.scan(score, null, (d) => { const c = runCols(d); if (runsFilters.every((q, i) => T.columnMatch(c[i], q))) list.push(d); });
  list.reverse();
  runsFilterCache = { key, list };
  return list;
}

// Elenco paginato (10 per pagina, dalla più recente), letto a cursore dall'archivio: in memoria c'è solo la pagina. selectId = prova da mostrare (e da portare in vista); senza, resta la scelta o la più recente.
// Il dettaglio si legge solo quando la prova scelta cambia. Tutti i testi entrano con textContent: i dati vengono dal server o dal browser e non sono fidati.
// Più chiamate in corso: vale l'ultima (runsSeq), le altre non toccano più il DOM dopo gli await.
async function renderRuns(selectId) {
  const seq = ++runsSeq, t0 = performance.now();
  try {
    const name = curKey(), score = $('runsfilter').value === 'this' ? name : null;
    const all = await RunDB.count(), whole = score === null ? all : await RunDB.count(score);
    const fl = runsFiltersOn() ? await filteredRuns(score) : null, total = fl ? fl.length : whole;
    if (seq !== runsSeq) return;
    $('runscard').hidden = !all;
    if (!all) return;
    const pages = Math.max(1, Math.ceil(total / RUNS_PAGE));
    const inList = (d) => d && (score === null || d.score === score) && (!fl || fl.some((x) => x.id === d.id));
    if (selectId) {
      const d = await RunDB.digest(selectId);
      if (inList(d)) { runsSel = selectId; runsPage = Math.floor((fl ? fl.findIndex((x) => x.id === selectId) : await RunDB.rank(selectId, score)) / RUNS_PAGE); }
    }
    let cur = runsSel ? await RunDB.digest(runsSel) : null;
    if (!inList(cur)) cur = fl ? fl[0] || null : (await RunDB.page({ score, offset: 0, limit: 1 }))[0] || null;
    runsSel = cur ? cur.id : null;
    runsPage = Math.min(Math.max(0, runsPage), pages - 1);
    const items = fl ? fl.slice(runsPage * RUNS_PAGE, (runsPage + 1) * RUNS_PAGE) : await RunDB.page({ score, offset: runsPage * RUNS_PAGE, limit: RUNS_PAGE });
    const detail = cur && shownRun !== cur.id ? (await RunDB.get(cur.id)) || null : undefined;
    if (seq !== runsSeq) return;
    $('runscount').textContent = fl ? `${total} su ${whole} prove` : `${total} ${total === 1 ? 'prova' : 'prove'}`;
    $('rfclear').hidden = !fl;
    const box = $('runslist'); box.innerHTML = '';
    if (!items.some((x) => x.id === runsAsk)) runsAsk = null;
    const t = makeTable(['Data', 'Spartito', 'Modalità', 'Risultato', ''], items.map((run) => {
      const c = runCols(run);
      return [[c[0]], [c[1]], [c[2]], [c[3], run.discarded ? 'st-late' : ''], ['', 'act']];
    }));
    t.tHead.rows[0].cells[4].setAttribute('aria-label', 'Azioni');
    let focusEl = null;
    [...t.tBodies[0].rows].forEach((tr, k) => {
      const run = items[k], id = run.id;
      tr.className = 'pick' + (id === runsSel ? ' sel' : '');
      tr.tabIndex = 0; tr.setAttribute('aria-current', String(id === runsSel));
      const pick = () => { runsSel = id; renderRuns(); };
      tr.onclick = pick;
      tr.onkeydown = (e) => { if (e.target === tr && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); pick(); } };
      if (runsFocus && runsFocus.id === id && runsFocus.what === 'row') focusEl = tr;
      const what = `la prova del ${when(run.at)} (${run.score})`, act = tr.cells[4];
      const btn = (label, cls, label2, fn) => {
        const b = document.createElement('button'); b.type = 'button'; b.className = 'rowbtn' + (cls ? ' ' + cls : ''); b.textContent = label; b.setAttribute('aria-label', label2);
        b.disabled = runsBusy; b.onclick = (e) => { e.stopPropagation(); fn(); }; act.appendChild(b); return b;
      };
      if (id === runsAsk) {
        btn('Sì, elimina', 'sure', `Conferma: elimina ${what}`, () => deleteRun(id));
        const no = btn('Annulla', '', `Annulla: tieni ${what}`, () => { runsAsk = null; runsFocus = { id, what: 'del' }; renderRuns(); });
        if (runsFocus && runsFocus.id === id && runsFocus.what === 'no') focusEl = no;
      } else {
        btn('Sullo spartito', '', `Mostra sullo spartito ${what}`, () => showRunOnScore(id));
        const del = btn('Elimina', '', `Elimina ${what}`, () => { runsAsk = id; runsFocus = { id, what: 'no' }; renderRuns(); });
        if (runsFocus && runsFocus.id === id && runsFocus.what === 'del') focusEl = del;
      }
    });
    box.appendChild(t);
    if (!items.length) { const p = document.createElement('p'); p.className = 'lastmeta'; p.textContent = 'Nessuna prova corrisponde ai filtri.'; box.appendChild(p); }
    if (focusEl) focusEl.focus();
    runsFocus = null;
    const pg = $('runspager'); pg.innerHTML = '';
    pg.hidden = pages < 2;
    const btn = (label, delta, disabled) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'pgbtn'; b.textContent = label; b.disabled = disabled; b.onclick = () => { runsPage += delta; renderRuns(); }; return b; };
    const info = document.createElement('span'); info.textContent = `Pagina ${runsPage + 1} di ${pages}`;
    pg.append(btn('‹ Più recenti', -1, runsPage === 0), info, btn('Più vecchie ›', 1, runsPage >= pages - 1));
    if (!cur) { shownRun = null; showRun(null); }
    else if (detail !== undefined) { shownRun = detail ? cur.id : null; showRun(detail); }
    console.log(`[TIMING] elenco prove ${Math.round(performance.now() - t0)} ms (${total} prove, pagina ${runsPage + 1} di ${pages})`);
  } catch (e) {
    console.error('[RUNS] lettura fallita', e);
    if (seq === runsSeq) storageProblem('Prove non lette', e);
  }
}

// Il dettaglio di una prova: riepilogo, impostazioni, una riga per nota e tutti i tasti premuti.
function showRun(L) {
  $('lastdetail').hidden = !L;
  if (!L) return;
  const timed = L.mode === 'timed', st = L.settings || {};
  $('lastinfo').textContent = `${when(L.at)} · ${L.score} · ${timed ? 'a tempo' + (L.bpm ? ' ' + L.bpm + ' BPM' : '') : 'aspetta'}${L.fromBeat > 0 ? ' · dalla battuta ' + (Math.floor(L.fromBeat / L.beatsPerBar) + 1) : ''}${L.discarded ? ' · scartata (' + DISCARD_IT[L.discarded] + '): le note non suonate sono «non suonata»' : ''}`;
  $('lastinfo').className = 'lastmeta';
  showResult({ percent: L.percent, stars: L.stars }, '', L.mode, $('lastresult'));
  const sum = T.summary({ results: L.notes });
  const bits = [];
  if (timed && st.tolMs !== undefined) bits.push(`tolleranza ±${st.tolMs} ms`);
  if (timed && st.calibMs !== undefined) bits.push(`calibrazione ${st.calibMs} ms`);
  if (timed && st.outLatMs !== undefined) bits.push(`latenza di uscita ${st.outLatMs} ms`);
  if (timed && st.countBeats !== undefined) bits.push(`conta ${st.countBeats}`);
  if (st.metro !== undefined) bits.push(`metronomo ${st.metro ? 'sì' : 'no'}`);
  if (st.sound !== undefined) bits.push(`suono nel browser ${st.sound ? 'sì' : 'no'}`);
  $('lastsum').textContent = summaryText(sum, L.mode) + (bits.length ? ' Impostazioni: ' + bits.join(', ') + '.' : '');
  const pos = (n) => { const bar = Math.floor(n.beat / L.beatsPerBar); return `${bar + 1} · ${+(n.beat - bar * L.beatsPerBar + 1).toFixed(2)}`; };
  //TODO: tabelle e testi dei risultati (note, registro eventi, note sbagliate) con i nomi a diesis di noteName: il dettaglio salvato non porta la tonalità del brano, quindi non si sa se Do# o Reb (il log in pagina e gli stati mostrano invece il doppio nome)
  const names = (ms) => ms.map(T.noteName).join(', ');
  const nbox = $('lastnotes'); nbox.innerHTML = '';
  nbox.appendChild(makeTable(['N.', 'Battuta · battito', 'Nota', 'Esito', 'Scarto', 'Sbagliate'], L.notes.map((n) => [
    [String(n.i + 1), 'num'], [pos(n)], [T.labelOf(n.midis)], [STATUS_IT[n.status], stClass(n.status)], [msText(n.offsetMs), 'num'], [n.wrong.length ? names(n.wrong) : '–', n.wrong.length ? 'st-bad' : ''],
  ])));
  const evs = L.events || [];
  $('lastevents').hidden = !evs.length;
  $('lastevents').querySelector('summary').textContent = `Tasti premuti (${evs.length}): tempo in ms ${timed ? 'dal «Via!», negativo durante la conta' : 'dalla partenza'}`;
  const ebox = $('lasteventsbody'); ebox.innerHTML = '';
  ebox.appendChild(makeTable(['Tempo', '', 'Nota', 'Da', 'Esito', 'Per la nota', 'Scarto'], evs.map((e) => {
    const n = e.index === undefined ? null : L.notes.find((x) => x.i === e.index);
    return [[`${e.t} ms`, 'num'], [e.kind === 'on' ? '↓' : '↑'], [`${T.noteName(e.midi)} (${e.midi})`], [e.src === 'MIDI' ? 'pianola' : 'tastiera PC'], [EVENT_IT[e.type] || e.type, stClass(e.type)], [n ? `${n.i + 1}. ${T.labelOf(n.midis)}` : '–'], [msText(e.offsetMs), 'num']];
  })));
}

// All'apertura il registro in pagina riparte vuoto: ci si rimettono le righe dell'ultima prova (sotto quelle nuove, con un'intestazione), così si vede anche cosa è successo prima.
async function restoreLog() {
  let L = null;
  try { const d = (await RunDB.page({ offset: 0, limit: 1 }))[0]; L = d ? await RunDB.get(d.id) : null; }
  catch (e) { console.error('[RUNS] registro dell\'ultima prova non letto', e); }
  if (!L || !L.log.length) return;
  const box = $('log');
  box.appendChild(document.createTextNode(`--- registro dell'ultima prova (${when(L.at)}) ---\n`));
  L.log.slice().reverse().forEach((line) => box.appendChild(document.createTextNode(line + '\n')));
}


// Campi dei filtri: si applicano poco dopo l'ultimo tasto; «Azzera filtri» li svuota
{
  let timer = null;
  const apply = () => { runsFilters = [0, 1, 2, 3].map((i) => $('rf' + i).value); runsPage = 0; renderRuns(); };
  [0, 1, 2, 3].forEach((i) => $('rf' + i).addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(apply, 250); }));
  $('rfclear').onclick = () => { [0, 1, 2, 3].forEach((i) => { $('rf' + i).value = ''; }); apply(); $('rf0').focus(); };
}
