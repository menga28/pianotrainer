const RUNS_URL = '/api/runs', RUNS_PAGE = 10, RUNS_FETCH = 20, RUNS_SEND = 25, RUNS_TOMB = 500;
let runsSel = null, runsPage = 0, runsAsk = null, runsFocus = null, runsBusy = false, runsSeq = 0, shownRun = null;
const badRuns = new Set();
const postJSON = (url, obj, ms) => fetchT(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(obj) }, ms);

// Allinea l'archivio col server a blocchi: legge l'elenco degli id (una richiesta), invia le prove che il server non ha (25 per richiesta), scarica quelle che mancano qui (20 per richiesta) e porta le lapidi dove mancano (500 per richiesta).
// Una prova non cambia mai: stesso id = stessa prova. Le prove cancellate (lapidi: progress.deleted qui, `deleted` sul server) non si inviano né si scaricano: si toglie la copia dove c'è ancora.
async function syncRuns() {
  const t0 = performance.now(), n = { sent: 0, got: 0, requests: 1 };
  const res = await fetchT(RUNS_URL, {}, 8000);
  if (!res.ok) throw new Error(res.status === 404 || res.status === 501 ? 'questo server non salva le prove: avvia python3 server.py' : `il server risponde ${res.status} sulle prove`);
  const body = await res.json(), remote = new Set(body.ids || []), gone = new Set(body.deleted || []), local = new Set(await RunDB.ids());
  const mine = new Set(progress.deleted), learned = [...gone].filter((id) => !mine.has(id));
  if (learned.length) { progress = learned.reduce((p, id) => T.removeRun(p, id), progress); saveLocalProgress(); updateScoreLabels(); }
  const dead = new Set([...gone, ...progress.deleted]);
  let changed = false;
  const drop = [...dead].filter((id) => local.has(id));
  if (drop.length) { await RunDB.delMany(drop); drop.forEach((id) => local.delete(id)); changed = true; }
  const tomb = [...dead].filter((id) => !gone.has(id));
  for (let i = 0; i < tomb.length; i += RUNS_TOMB) {
    const r = await postJSON(`${RUNS_URL}/batch`, { delete: tomb.slice(i, i + RUNS_TOMB) }, 20000); n.requests++;
    if (!r.ok) throw new Error(`il server risponde ${r.status} alla cancellazione delle prove`);
  }
  const up = [...local].filter((id) => !remote.has(id));
  for (let i = 0; i < up.length; i += RUNS_SEND) {
    const put = Object.fromEntries(await RunDB.getMany(up.slice(i, i + RUNS_SEND)));
    if (!Object.keys(put).length) continue;
    const r = await postJSON(`${RUNS_URL}/batch`, { put }, 30000); n.requests++;
    if (!r.ok) throw new Error(`il server risponde ${r.status} alla scrittura delle prove`);
    n.sent += Object.keys(put).length;
  }
  const down = [...remote].filter((id) => !local.has(id) && !dead.has(id) && !badRuns.has(id));
  for (let i = 0; i < down.length; i += RUNS_FETCH) {
    const r = await postJSON(`${RUNS_URL}/fetch`, { ids: down.slice(i, i + RUNS_FETCH) }, 30000); n.requests++;
    if (!r.ok) throw new Error(`il server risponde ${r.status} alla lettura delle prove`);
    const got = (await r.json()).runs || {}, entries = [];
    for (const [id, raw] of Object.entries(got)) {
      const run = T.cleanRunDetail(raw);
      if (!run || T.runId(run) !== id) { badRuns.add(id); console.warn('[RUNS] prova del server non valida, ignorata', id); continue; }
      entries.push({ id, run });
    }
    if (entries.length) { await RunDB.putMany(entries); changed = true; n.got += entries.length; }
  }
  if (changed) await loadRuns();
  console.log(`[TIMING] sincronizzazione prove ${Math.round(performance.now() - t0)} ms (${remote.size} sul server, ${local.size} qui, inviate ${n.sent}, scaricate ${n.got}, richieste ${n.requests})`);
}

// Rilegge l'archivio e ridisegna elenco e statistiche (selectId = prova da mostrare, se si è appena salvata).
async function loadRuns(selectId) {
  await Promise.all([renderRuns(selectId), renderWeak()]);
}

// Registra il dettaglio della prova appena finita (la parte prima del primo await legge la sessione, che il resto della pagina può cambiare subito).
async function saveRun(g, at, discarded) {
  const base = mode === 'timed' ? session.goMs : runT0, r1 = (v) => Math.round(v * 10) / 10;
  const run = T.cleanRunDetail({
    score: T.scoreKey(ex.name, session.hands), hands: session.hands, mode, percent: g.percent, stars: g.stars, bpm: mode === 'timed' ? Math.round(60000 / session.beatMs) : null, at,
    fromBeat: session.fromBeat, beatsPerBar: ex.beatsPerBar,
    //TODO: «Nota tenuta» (#hold) non è salvata nel dettaglio della prova (come tolMs): prove con tenuta diversa hanno lo stesso record e lo stesso grafico; servirebbe un campo in cleanRunDetail (trainer/progressi.js) e nel dettaglio mostrato
    settings: { tolMs: Number($('tol').value), calibMs: Number($('calib').value), outLatMs: runOutLat === null ? undefined : r1(runOutLat), countBeats: Math.floor(Number($('countn').value)) || 4, metro: $('metro').checked, sound: $('sound').checked },
    notes: T.runNotes(session),
    events: runEvents.map((e) => ({ ...e, t: r1(e.t - base), offsetMs: e.offsetMs === undefined ? undefined : r1(e.offsetMs) })),
    log: runLog.slice(),
    discarded,
  });
  if (!run) { console.error('[RUNS] dettaglio non valido, prova non salvata'); log('Dettaglio della prova non salvato (dati non validi)'); return; }
  const id = T.runId(run);
  try { await RunDB.put(id, run); }
  catch (e) { console.error('[RUNS] scrittura fallita', e); log('Dettaglio della prova non salvato: ' + e.message); }
  await loadRuns(id);
  syncProgress();
}

