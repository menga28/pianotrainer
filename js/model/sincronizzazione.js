const fetchT = (url, opts, ms = 4000) => {
  const ac = new AbortController(), t = setTimeout(() => ac.abort(), ms);
  return fetch(url, { ...opts, signal: ac.signal, cache: 'no-store' }).finally(() => clearTimeout(t));
};
// Legge il server, unisce con la copia locale e, se serve, riscrive con If-Match; se un altro dispositivo ha scritto nel frattempo (412) rilegge e riprova.
async function syncOnce() {
  for (let attempt = 0; attempt < 4; attempt++) {
    const res = await fetchT(PROGRESS_URL);
    if (!res.ok) throw new Error(res.status === 404 || res.status === 501 ? 'questo server non salva i progressi: avvia python3 server.py' : `il server risponde ${res.status}`);
    const etag = res.headers.get('ETag'), server = T.sanitizeProgress(await res.json());
    progress = T.mergeProgress(server, progress); saveLocalProgress(); updateScoreLabels();
    if (T.sameProgress(server, progress)) return;
    const put = await fetchT(PROGRESS_URL, { method: 'PUT', headers: { 'Content-Type': 'application/json', 'If-Match': etag }, body: JSON.stringify(progress) });
    if (put.ok) return;
    if (put.status !== 412) throw new Error(`il server risponde ${put.status} alla scrittura`);
  }
  throw new Error('il server cambia di continuo: riprovo alla prossima prova');
}
function syncProgress() {
  syncChain = syncChain.then(async () => {
    setSync('busy');
    try { await syncOnce(); await syncRuns(); setSync('server'); }
    catch (e) { setSync('local', e.name === 'AbortError' ? 'il server non risponde' : e.message); }
  });
  return syncChain;
}
addEventListener('online', syncProgress);

// Registra la prova appena finita e dice com'è andata rispetto al record. Le prove che partono da una battuta successiva alla prima non contano (poche note = percentuali facili).
//TODO: il record è per spartito e modalità, a qualunque BPM (il BPM è salvato ma non confrontato): una prova a 40 BPM batte un record a 120
const coversWholeScore = () => session.fromBeat <= 0 && session.toBeat >= totalBeats;
function recordRun(sum, g, at) {
  if (!sum.total) return '';
  if (!coversWholeScore()) return 'Prova parziale (non copre tutto il brano): non conta per i record.';
  const r = T.addRun(progress, { score: T.scoreKey(ex.name, session.hands), mode, percent: g.percent, stars: g.stars, bpm: mode === 'timed' ? Math.round(60000 / session.beatMs) : null, at });
  progress = r.progress;
  showBest(r.kind !== 'none');
  if (r.kind === 'first') return 'Primo risultato su questo spartito!';
  if (r.kind === 'record') return `Nuovo record! Prima: ${r.previous.percent}%.`;
  return `Record: ${r.previous.percent}%${r.previous.percent === g.percent ? ' (pari)' : ''}.`;
}

