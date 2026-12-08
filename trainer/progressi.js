// Progressi (record, storico), dettaglio delle prove, statistiche per nota e per battuta, grafico, serie e obiettivo.
// Parte di trainer.js (logica pura, nessun accesso a DOM, MIDI o audio): legge i nomi delle parti da cui dipende e ne espone altri in `api` (pubblici, tutti in T) e `shared` (solo per le altre parti).
(function (factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./sessioni.js'), require('./lettura.js'));
  else { const P = (window.TrainerParts = window.TrainerParts || {}); P['progressi'] = factory(P['sessioni'], P['lettura']); }
})(function (sessioni, lettura) {
  'use strict';

  const { HANDS } = { ...sessioni.api, ...sessioni.shared };
  const { READ_MAX, cleanReadRun } = lettura.api;

  // Progressi: { version, records:{ "<modalità>|<spartito>": { percent, stars, bpm, at } }, history: [{ score, mode, percent, stars, bpm, at }], deleted: [id di prova], reading: [voce del registro delle letture], readingDeleted: [`at` delle letture eliminate] }.
  // reading: una voce per prova di «Leggi le note» (T.readRun, trainer/lettura.js), unite per data (`at`) senza doppioni, al massimo READ_MAX (le più recenti); non hanno lapidi (una voce non si cancella).
  // Il record è la prova con la percentuale più alta per spartito e modalità (a parità, la più vecchia); lo storico tiene le ultime HISTORY_MAX prove. Le funzioni non modificano i dati che ricevono.
  // deleted = «lapidi» delle prove cancellate (runId): l'unione dei progressi di due macchine è per somma, quindi senza lapide una prova tolta su una macchina tornerebbe dall'altra.
  //TODO: le lapidi più vecchie di DELETED_MAX cancellazioni si perdono: una macchina ferma da molto, con la prova ancora nello storico, potrebbe riportarla indietro
  const HISTORY_MAX = 1000, DELETED_MAX = 5000;
  // readingDeleted = lapidi delle letture eliminate (la loro `at`), come `deleted` per le prove: senza, l'unione con una copia vecchia le riporterebbe indietro.
  const READ_DELETED_MAX = 1000;
  const emptyProgress = () => ({ version: 1, records: {}, history: [], deleted: [], reading: [], readingDeleted: [] });
  const isReadAt = (v) => typeof v === 'string' && v.length <= 40 && !Number.isNaN(Date.parse(v));
  const cleanReadDeleted = (list) => (Array.isArray(list) ? [...new Set(list.filter(isReadAt))].sort().slice(-READ_DELETED_MAX) : []);
  const recordKey = (name, mode) => `${mode}|${name}`;
  // Lo «spartito» di record, storico e grafico: per le prove con una sola mano il nome è composto («Dinah · mano destra»), così non serve cambiare il formato dei progressi né del server; «entrambe» è il nome semplice, come le prove di prima.
  const HANDS_SUFFIX = { right: ' · mano destra', left: ' · mano sinistra' };
  function scoreKey(name, hands = 'both') {
    if (!HANDS.includes(hands)) throw new Error('mano da suonare sconosciuta: ' + hands);
    return name + (HANDS_SUFFIX[hands] || '');
  }
  function splitScoreKey(key) {
    for (const h of ['right', 'left']) if (key.endsWith(HANDS_SUFFIX[h])) return { name: key.slice(0, -HANDS_SUFFIX[h].length), hands: h };
    return { name: key, hands: 'both' };
  }

  const okMode = (m) => m === 'wait' || m === 'timed';
  const okPercent = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100;
  const okStars = (v) => Number.isInteger(v) && v >= 0 && v <= 3;
  const okAt = (v) => typeof v === 'string' && v.length <= 40 && !Number.isNaN(Date.parse(v));
  const cleanBpm = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 20 && v <= 300 ? v : null);
  const cleanRecord = (r) => (r && typeof r === 'object' && okPercent(r.percent) && okStars(r.stars) && okAt(r.at) ? { percent: r.percent, stars: r.stars, bpm: cleanBpm(r.bpm), at: r.at } : null);
  const cleanRun = (h) => (h && typeof h === 'object' && typeof h.score === 'string' && h.score && h.score.length <= 200 && okMode(h.mode) && cleanRecord(h) ? { score: h.score, mode: h.mode, ...cleanRecord(h) } : null);

  // Dettaglio di ogni prova (archivio a parte dai progressi: IndexedDB nel browser, tabella runs del DB SQLite sul server): come è andata ogni nota, ogni tasto premuto/rilasciato, le impostazioni e le righe del registro.
  // { score, mode, percent, stars, bpm, at, fromBeat, beatsPerBar, hands?, discarded?, settings, notes: [{ i, beat, midis, status, offsetMs, wrong }], events: [{ t, kind, midi, src, type, index?, offsetMs? }], log: [riga] }
  // t degli eventi in ms: a tempo dal «Via!» (negativo durante la conta), in «aspetta» dalla partenza. Le note non valide invalidano tutta la prova; eventi, impostazioni e righe di registro rotti si scartano uno a uno.
  // discarded: tentativo interrotto prima della fine, salvato solo per le statistiche e il dettaglio (non entra in record, storico, grafico e obiettivo): 'auto' = riavvio automatico, 'stop' = fermato o ricominciato a mano.
  // percent e stars sono quelli delle sole note già giudicate (T.playedGrade); le note non ancora suonate restano 'pending'.
  const DISCARD_WHY = ['auto', 'stop'];
  const RUN_MAX = { notes: 500, events: 2000, log: 300, line: 200 };
  const NOTE_STATUS = ['ok', 'early', 'late', 'short', 'missed', 'pending'];
  const isInt = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
  const isNum = (v, lo, hi) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
  const okMidi = (v) => isInt(v, 0, 127);
  function cleanNote(n) {
    if (!n || typeof n !== 'object' || !isInt(n.i, 0, 9999) || !isNum(n.beat, 0, 100000) || !NOTE_STATUS.includes(n.status)) return null;
    if (!Array.isArray(n.midis) || !n.midis.length || n.midis.length > 12 || !n.midis.every(okMidi)) return null;
    if (n.offsetMs !== null && !isNum(n.offsetMs, -1e6, 1e6)) return null;
    return { i: n.i, beat: n.beat, midis: n.midis.slice(), status: n.status, offsetMs: n.offsetMs, wrong: Array.isArray(n.wrong) ? n.wrong.filter(okMidi).slice(0, 200) : [] };
  }
  function cleanEvent(e) {
    if (!e || typeof e !== 'object' || !isNum(e.t, -1e7, 1e7) || (e.kind !== 'on' && e.kind !== 'off') || !okMidi(e.midi)) return null;
    if ((e.src !== 'MIDI' && e.src !== 'Tastiera') || typeof e.type !== 'string' || !e.type || e.type.length > 24) return null;
    const out = { t: e.t, kind: e.kind, midi: e.midi, src: e.src, type: e.type };
    if (isInt(e.index, 0, 9999)) out.index = e.index;
    if (isNum(e.offsetMs, -1e6, 1e6)) out.offsetMs = e.offsetMs;
    return out;
  }
  function cleanSettings(s) {
    const out = {};
    if (!s || typeof s !== 'object') return out;
    if (isNum(s.tolMs, 0, 5000)) out.tolMs = s.tolMs;
    if (isNum(s.calibMs, -2000, 2000)) out.calibMs = s.calibMs;
    if (isNum(s.outLatMs, 0, 5000)) out.outLatMs = s.outLatMs;
    if (isInt(s.countBeats, 1, 8)) out.countBeats = s.countBeats;
    if (typeof s.metro === 'boolean') out.metro = s.metro;
    if (typeof s.sound === 'boolean') out.sound = s.sound;
    return out;
  }
  function cleanRunDetail(l) {
    const run = cleanRun(l);
    if (!run || !isNum(l.fromBeat, 0, 100000) || !isInt(l.beatsPerBar, 1, 16)) return null;
    if (!Array.isArray(l.notes) || !l.notes.length || l.notes.length > RUN_MAX.notes) return null;
    const notes = l.notes.map(cleanNote);
    if (notes.includes(null)) return null;
    const events = (Array.isArray(l.events) ? l.events : []).map(cleanEvent).filter(Boolean).slice(0, RUN_MAX.events);
    const log = (Array.isArray(l.log) ? l.log : []).filter((x) => typeof x === 'string').map((x) => x.slice(0, RUN_MAX.line)).slice(-RUN_MAX.log);
    const out = { ...run, fromBeat: l.fromBeat, beatsPerBar: l.beatsPerBar, settings: cleanSettings(l.settings), notes, events, log };
    if (l.hands === 'right' || l.hands === 'left') out.hands = l.hands; // assente = entrambe (anche le prove salvate prima di questa scelta)
    if (DISCARD_WHY.includes(l.discarded)) out.discarded = l.discarded; // assente = prova arrivata in fondo
    return out;
  }

  // Identificativo di una prova: millisecondi della data, modalità e un hash (FNV-1a) del nome dello spartito. Con la stessa lunghezza si ordina per data anche come testo; è la chiave della prova nell'archivio del browser e nel DB del server.
  const RUN_ID_RE = /^\d{10,14}-(wait|timed)-[0-9a-f]{8}$/;
  const isRunId = (v) => typeof v === 'string' && RUN_ID_RE.test(v);
  function runId(run) {
    let h = 0x811c9dc5;
    for (let i = 0; i < run.score.length; i++) h = Math.imul(h ^ run.score.charCodeAt(i), 0x01000193) >>> 0;
    return `${Date.parse(run.at)}-${run.mode}-${h.toString(16).padStart(8, '0')}`;
  }

  // Riepilogo di una prova per l'elenco e le statistiche, senza tasti, registro e impostazioni (che pesano molto di più): la prova validata e il suo id. null se la prova non è valida.
  function runDigest(run) {
    const l = cleanRunDetail(run);
    if (!l) return null;
    const d = { id: runId(l), score: l.score, mode: l.mode, percent: l.percent, stars: l.stars, bpm: l.bpm, at: l.at, fromBeat: l.fromBeat, beatsPerBar: l.beatsPerBar, notes: l.notes };
    if (l.hands) d.hands = l.hands;
    if (l.discarded) d.discarded = l.discarded;
    return d;
  }

  // Le note giocate di una sessione, per salvarle in progress.last (le saltate, prima di fromBeat, non ci sono; i = indice vero del bersaglio).
  function runNotes(session) {
    const out = [];
    session.results.forEach((r, i) => {
      if (r.status === 'skipped') return;
      const t = session.targets[i];
      out.push({ i, beat: t.beat, midis: t.midis.slice(), status: r.status, offsetMs: r.offsetMs === null ? null : Math.round(r.offsetMs * 10) / 10, wrong: r.wrong.slice() });
    });
    return out;
  }

  const histKey = (h) => `${h.at}|${h.mode}|${h.score}`;

  // Tiene solo ciò che è valido (voci rotte scartate una a una), qualunque cosa arrivi: dal server, dalla memoria locale o da un file modificato a mano.
  function sanitizeProgress(raw) {
    const out = emptyProgress();
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || raw.version !== 1) return out;
    if (raw.records && typeof raw.records === 'object' && !Array.isArray(raw.records)) {
      for (const k of Object.keys(raw.records).sort()) {
        const m = /^(wait|timed)\|(.+)$/.exec(k), r = cleanRecord(raw.records[k]);
        if (m && k.length <= 250 && r) out.records[k] = r;
      }
    }
    if (Array.isArray(raw.history)) out.history = raw.history.map(cleanRun).filter(Boolean).slice(-HISTORY_MAX);
    if (Array.isArray(raw.deleted)) out.deleted = [...new Set(raw.deleted.filter(isRunId))].sort().slice(-DELETED_MAX);
    out.readingDeleted = cleanReadDeleted(raw.readingDeleted);
    if (Array.isArray(raw.reading)) out.reading = mergeReading(raw.reading, out.readingDeleted);
    return out;
  }
  // Voci valide, una per `at`, ordinate per data, le ultime READ_MAX.
  function mergeReading(list, deleted = []) {
    const seen = new Map(), gone = new Set(deleted);
    for (const r of list.map(cleanReadRun)) if (r && !gone.has(r.at) && !seen.has(r.at)) seen.set(r.at, r);
    return [...seen.values()].sort((x, y) => (x.at < y.at ? -1 : x.at > y.at ? 1 : 0)).slice(-READ_MAX);
  }

  // Tra due record dello stesso spartito e modalità: la percentuale più alta; a parità la più vecchia (e, se identica anche quella, l'ordine del testo), così l'unione non dipende dall'ordine.
  function betterRecord(a, b) {
    if (a.percent !== b.percent) return a.percent > b.percent ? a : b;
    if (a.at !== b.at) return a.at < b.at ? a : b;
    return JSON.stringify(a) <= JSON.stringify(b) ? a : b;
  }

  // Unione per somma di record, storico e lapidi; poi le prove con la lapide escono dallo storico e un record che veniva da una di esse si ricalcola dallo storico rimasto (nessuno storico = nessun record).
  function mergeProgress(a, b) {
    const A = sanitizeProgress(a), B = sanitizeProgress(b), out = emptyProgress();
    out.deleted = [...new Set([...A.deleted, ...B.deleted])].sort().slice(-DELETED_MAX);
    out.readingDeleted = cleanReadDeleted([...A.readingDeleted, ...B.readingDeleted]);
    out.reading = mergeReading([...A.reading, ...B.reading], out.readingDeleted);
    const gone = new Set(out.deleted);
    for (const k of [...new Set([...Object.keys(A.records), ...Object.keys(B.records)])].sort()) {
      out.records[k] = A.records[k] && B.records[k] ? betterRecord(A.records[k], B.records[k]) : A.records[k] || B.records[k];
    }
    const seen = new Map();
    for (const h of [...A.history, ...B.history]) if (!gone.has(runId(h)) && !seen.has(histKey(h))) seen.set(histKey(h), h);
    out.history = [...seen.values()].sort((x, y) => (histKey(x) < histKey(y) ? -1 : 1)).slice(-HISTORY_MAX);
    for (const k of Object.keys(out.records)) {
      const [, mode, score] = /^(wait|timed)\|(.+)$/.exec(k);
      if (!gone.has(runId({ score, mode, at: out.records[k].at }))) continue;
      const left = out.history.filter((h) => h.mode === mode && h.score === score).map(cleanRecord);
      if (left.length) out.records[k] = left.reduce(betterRecord); else delete out.records[k];
    }
    return out;
  }

  // Toglie una prova (id = runId) da storico e record e ne lascia la lapide. Un id mai visto lascia solo la lapide (es. prova parziale, che non entra nei progressi).
  function removeRun(progress, id) {
    if (!isRunId(id)) throw new Error('id prova non valido: ' + id);
    return mergeProgress(progress, { version: 1, deleted: [id] });
  }

  const sameProgress = (a, b) => JSON.stringify(mergeProgress(a, emptyProgress())) === JSON.stringify(mergeProgress(b, emptyProgress()));

  // Registra una prova: { score, mode, percent, stars, bpm, at }. kind: 'first' (primo risultato), 'record' (migliora il precedente), 'none'; previous = record prima di questa prova.
  function addRun(progress, run) {
    const p = sanitizeProgress(progress), key = recordKey(run.score, run.mode);
    const rec = cleanRecord(run), h = cleanRun(run);
    if (!rec || !h) throw new Error('Prova non valida: ' + JSON.stringify(run));
    const previous = p.records[key] || null;
    const kind = !previous ? 'first' : rec.percent > previous.percent ? 'record' : 'none';
    const next = { version: 1, records: { ...p.records }, history: [...p.history, h].slice(-HISTORY_MAX), deleted: p.deleted, reading: p.reading, readingDeleted: p.readingDeleted };
    if (kind !== 'none') next.records[key] = rec;
    return { progress: next, kind, previous };
  }

  // Aggiunge una voce del registro delle letture (T.readRun); lancia se non è valida.
  function addReading(progress, entry) {
    const p = sanitizeProgress(progress), r = cleanReadRun(entry);
    if (!r) throw new Error('Lettura non valida: ' + JSON.stringify(entry));
    return { ...p, reading: mergeReading([...p.reading, r]) };
  }

  // Toglie una lettura (at = la sua data) dal registro e ne lascia la lapide; una data mai vista lascia solo la lapide.
  function removeReading(progress, at) {
    if (!isReadAt(at)) throw new Error('data lettura non valida: ' + at);
    return mergeProgress(progress, { version: 1, readingDeleted: [at] });
  }

  // Statistiche per nota dal dettaglio di tutte le prove (runs = prove già validate da cleanRunDetail, in qualunque ordine) di uno spartito e, se dato, di una modalità.
  // Una nota è «sbagliata» in una prova se non è 'ok' o se hai premuto note sbagliate prima di quella giusta. Una nota è identificata da battito e altezze, non dall'indice.
  // Per nota: prove, errori, tasso, tipi, scarto medio, note suonate al suo posto (confusions) e andamento (ultime RECENT_RUNS prove contro le precedenti, con almeno TREND_MIN per parte, ±TREND_DELTA).
  // Totali: kinds (missed, late, early, short, wrong = tasti sbagliati), common = il tipo più frequente (a pari merito l'ordine di ERROR_KINDS), pairs = scambi nota attesa → suonata (solo note singole), bars = battute dalla più sbagliata.
  const ERROR_KINDS = ['missed', 'late', 'early', 'short', 'wrong'];
  const RECENT_RUNS = 5, TREND_MIN = 3, TREND_DELTA = 0.2;
  // Tasso pesato nel tempo (weightedRate, per il Ripasso): ogni prova della nota conta, ma di meno quanto più è lontana (dimezza ogni DECAY_HALF_LIFE prove di quella nota). Con centinaia di prove le ultime 5 da sole sono troppo poche e rumorose.
  const DECAY_HALF_LIFE = 30, DECAY = Math.pow(0.5, 1 / DECAY_HALF_LIFE);
  // Lo stesso calcolo una prova alla volta: add(prova) in ordine di data (dalla più vecchia), result() quando si vuole (anche tra un add e l'altro). Non tiene le prove: per nota solo contatori e le ultime RECENT_RUNS prove,
  // così con migliaia di prove la memoria resta quella delle note. Le prove di altri spartiti o modalità e quelle senza note sono ignorate.
  // I tentativi scartati (resettati a metà, `discarded`) non entrano: sono prove interrotte con pochissime note e sporcherebbero la mappa di zeri.
  // Mappa battuta × giorno: per ogni giorno e battuta, % di note giuste (ok e nessun tasto sbagliato) su tutte le prove di quel giorno che l'hanno suonata, accumulata una prova alla volta (come noteStatsAcc).
  // Le note non suonate (pending) non contano; un giro su poche battute riempie solo quelle. result(last): i `last` giorni più recenti (tutti se omesso), in ordine di data; cells in ordine di battuta.
  // runsResult(last): la stessa mappa con una riga per prova (le ultime `last`, in ordine di data; ne tiene al massimo BARMAP_RUNS_KEEP), per vedere il miglioramento giro per giro dentro lo stesso giorno.
  const BARMAP_RUNS_KEEP = 200;
  function barMapAcc(score, mode) {
    const days = new Map(), runs = [];
    let bars = 0;
    function add(run) {
      if (!run || run.discarded || run.score !== score || (mode && run.mode !== mode) || !Array.isArray(run.notes)) return;
      const day = dayKey(run.at);
      const cells = days.get(day) || days.set(day, new Map()).get(day), mine = new Map();
      for (const n of run.notes) {
        if (n.status === 'pending') continue;
        const bar = Math.floor(n.beat / run.beatsPerBar) + 1, good = n.status === 'ok' && !n.wrong.length ? 1 : 0;
        for (const m of [cells, mine]) {
          const c = m.get(bar) || m.set(bar, { ok: 0, n: 0 }).get(bar);
          c.n++; c.ok += good;
        }
        bars = Math.max(bars, bar);
      }
      if (!mine.size) return;
      runs.push({ id: run.id, at: run.at, day, cells: [...mine].sort((x, y) => x[0] - y[0]).map(([bar, c]) => ({ bar, pct: Math.round((100 * c.ok) / c.n), n: c.n })) });
      if (runs.length > BARMAP_RUNS_KEEP) runs.shift();
    }
    function runsResult(last) { return last > 0 ? runs.slice(-last) : runs.slice(); }
    function result(last) {
      let keys = [...days.keys()].sort();
      if (last > 0) keys = keys.slice(-last);
      return { bars, days: keys.map((day) => ({ day, cells: [...days.get(day)].sort((x, y) => x[0] - y[0]).map(([bar, c]) => ({ bar, pct: Math.round((100 * c.ok) / c.n), n: c.n })) })) };
    }
    return { add, result, runsResult };
  }

  // Filtro di una colonna dell'elenco «Prove»: query vuota = passa tutto; «>80», «<=60 %» confrontano la percentuale (il numero seguito da %) del testo della colonna; altrimenti il testo contiene la query, senza maiuscole né accenti.
  const plainText = (t) => String(t).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  function columnMatch(text, query) {
    const q = String(query).trim();
    if (!q) return true;
    const op = /^(<=|>=|<|>)\s*(\d+(?:[.,]\d+)?)\s*%?$/.exec(q);
    if (op) {
      const m = /(\d+(?:[.,]\d+)?)\s*%/.exec(String(text));
      if (!m) return false;
      const v = Number(m[1].replace(',', '.')), x = Number(op[2].replace(',', '.'));
      return op[1] === '<' ? v < x : op[1] === '<=' ? v <= x : op[1] === '>' ? v > x : v >= x;
    }
    return plainText(text).includes(plainText(q));
  }

  function noteStatsAcc(score, mode) {
    let nRuns = 0;
    const kinds = { missed: 0, late: 0, early: 0, short: 0, wrong: 0 };
    const byKey = new Map(), pairs = new Map(), bars = new Map();
    function add(run) {
      if (!run || run.score !== score || (mode && run.mode !== mode) || !Array.isArray(run.notes)) return;
      nRuns++;
      for (const n of run.notes) {
        if (n.status === 'pending') continue;
        const key = `${n.beat}|${n.midis.join('+')}`;
        let a = byKey.get(key);
        if (!a) byKey.set(key, a = { key, beat: n.beat, midis: n.midis.slice(), runs: 0, errors: 0, counts: { ok: 0, early: 0, late: 0, short: 0, missed: 0 }, wrong: 0, offSum: 0, offN: 0, conf: new Map(), recent: [], beforeSum: 0, beforeN: 0, wErr: 0, wN: 0 });
        const bad = n.status !== 'ok' || n.wrong.length > 0;
        a.runs++; a.errors += bad ? 1 : 0; a.counts[n.status]++; a.wrong += n.wrong.length;
        a.recent.push(bad ? 1 : 0);
        a.wErr = a.wErr * DECAY + (bad ? 1 : 0); a.wN = a.wN * DECAY + 1;
        if (a.recent.length > RECENT_RUNS) { a.beforeSum += a.recent.shift(); a.beforeN++; }
        if (n.offsetMs !== null) { a.offSum += n.offsetMs; a.offN++; }
        if (n.status !== 'ok') kinds[n.status]++;
        kinds.wrong += n.wrong.length;
        for (const w of n.wrong) {
          a.conf.set(w, (a.conf.get(w) || 0) + 1);
          if (n.midis.length === 1) { const pk = `${n.midis[0]}>${w}`; pairs.set(pk, (pairs.get(pk) || 0) + 1); }
        }
        const bar = Math.floor(n.beat / run.beatsPerBar) + 1;
        const b = bars.get(bar) || { bar, attempts: 0, errors: 0 };
        b.attempts++; b.errors += bad ? 1 : 0;
        bars.set(bar, b);
      }
    }
    function result() {
      const mean = (xs) => xs.reduce((x, y) => x + y, 0) / xs.length;
      const notes = [...byKey.values()].map((a) => {
        let trend = null;
        if (a.recent.length >= TREND_MIN && a.beforeN >= TREND_MIN) {
          const d = mean(a.recent) - a.beforeSum / a.beforeN;
          trend = d <= -TREND_DELTA ? 'better' : d >= TREND_DELTA ? 'worse' : 'same';
        }
        return {
          key: a.key, beat: a.beat, midis: a.midis.slice(), runs: a.runs, errors: a.errors, rate: a.errors / a.runs, counts: { ...a.counts }, wrong: a.wrong,
          recentRuns: a.recent.length, recentRate: a.recent.length ? mean(a.recent) : 0, weightedRate: a.wN ? a.wErr / a.wN : 0,
          meanOffsetMs: a.offN ? a.offSum / a.offN : null,
          confusions: [...a.conf].map(([midi, count]) => ({ midi, count })).sort((x, y) => y.count - x.count || x.midi - y.midi), trend,
        };
      }).sort((x, y) => y.rate - x.rate || y.errors - x.errors || x.beat - y.beat);
      const top = ERROR_KINDS.reduce((best, k) => (kinds[k] > (best ? kinds[best] : 0) ? k : best), null);
      return {
        runs: nRuns, notes, kinds: { ...kinds }, common: top,
        pairs: [...pairs].map(([k, count]) => { const [e, p] = k.split('>').map(Number); return { expected: e, played: p, count }; }).sort((x, y) => y.count - x.count || x.expected - y.expected || x.played - y.played),
        bars: [...bars.values()].map((b) => ({ ...b, rate: b.errors / b.attempts })).sort((x, y) => y.rate - x.rate || x.bar - y.bar),
      };
    }
    return { add, result };
  }

  // Punti deboli da segnare sullo spartito, da un risultato di noteStats/noteStatsAcc: note con almeno `minRuns` prove e tasso di errore pesato nel tempo (`weightedRate`: tutto lo storico della nota, le prove recenti contano di più, vedi DECAY_HALF_LIFE) >= `minRate`,
  // dalla peggiore (a pari tasso più errori totali, poi il battito), al massimo `max`. kind = errore dominante (late, early, short, missed oppure wrong = tasti sbagliati; a pari merito l'ordine di ERROR_KINDS);
  // swap = nota suonata più spesso al posto di questa (solo se kind è wrong). rate = tasso pesato; runs ed errors = totali di tutte le prove (come il tipo). Decisione dell'utente (2026-12-06): le sole ultime 5 prove (RECENT_RUNS) sono troppo poche.
  function weakSpots(stats, { max = 6, minRuns = 3, minRate = 0.3 } = {}) {
    const kindOf = (n) => {
      const c = { missed: n.counts.missed, late: n.counts.late, early: n.counts.early, short: n.counts.short, wrong: n.wrong };
      return ERROR_KINDS.reduce((best, k) => (c[k] > c[best] ? k : best), ERROR_KINDS[0]);
    };
    return (stats.notes || []).filter((n) => n.runs >= minRuns && n.weightedRate >= minRate)
      .sort((x, y) => y.weightedRate - x.weightedRate || y.errors - x.errors || x.beat - y.beat)
      .slice(0, max)
      .map((n) => {
        const kind = kindOf(n), o = { key: n.key, beat: n.beat, midis: n.midis.slice(), rate: n.weightedRate, runs: n.runs, errors: n.errors, kind };
        if (kind === 'wrong' && n.confusions.length) o.swap = n.confusions[0].midi;
        return o;
      });
  }

  function noteStats(runs, score, mode) {
    const acc = noteStatsAcc(score, mode);
    runs.filter((r) => r && r.score === score && (!mode || r.mode === mode) && Array.isArray(r.notes)).sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0)).forEach(acc.add);
    return acc.result();
  }

  // Massimo di stelle di uno spartito tra le modalità; null se non l'hai mai provato.
  function bestStars(progress, name) {
    const rs = ['wait', 'timed'].map((m) => progress.records[recordKey(name, m)]).filter(Boolean);
    return rs.length ? Math.max(...rs.map((r) => r.stars)) : null;
  }

  // Statistiche dallo storico (history di progress). I giorni e la settimana sono in ora locale (le date dello storico sono ISO in UTC); le prove con data futura non contano.
  const WEEK_GOAL = { minPercent: 85, runs: 5 };
  const pad2 = (n) => String(n).padStart(2, '0');
  const dayKey = (iso) => { const d = new Date(iso); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; };

  // ---------- Calendario: il tempo davvero passato a suonare, ricavato dalle prove (non dal tempo con la pagina aperta)
  // Decisione dell'utente (2026-12-06): stima dalle prove, valida anche per i giorni passati. Una prova vale il tempo dalla precedente se sono vicine; una pausa più lunga di PRACTICE_PAUSE_MS chiude il blocco
  // e non conta. La prima prova di un blocco, di cui non si sa la durata, vale la mediana (inferiore) dei tempi tra le prove del blocco (da sola: PRACTICE_SINGLE_MS). È una stima, non un cronometro.
  const PRACTICE_PAUSE_MS = 120000;
  const PRACTICE_SINGLE_MS = 10000;
  // mediana inferiore (con un numero pari di valori il più piccolo dei due centrali): una pausa quasi lunga come il limite non gonfia la prima prova
  const median = (xs) => xs.slice().sort((x, y) => x - y)[(xs.length - 1) >> 1];
  // times: istanti (ms) delle prove, in qualunque ordine; ritorna i blocchi { first, last (indici in times), idx (gli indici, in ordine di tempo), ms, shares (quota di ognuna, nello stesso ordine) } e, per ogni prova, la sua quota in practiceShares (0 per istanti non validi).
  function practiceBlocks(times, pauseMs = PRACTICE_PAUSE_MS) {
    const order = times.map((t, i) => i).filter((i) => Number.isFinite(times[i])).sort((a, b) => times[a] - times[b] || a - b);
    const blocks = [];
    let cur = null;
    order.forEach((i) => {
      if (cur && times[i] - times[cur.idx[cur.idx.length - 1]] <= pauseMs) cur.idx.push(i);
      else blocks.push(cur = { idx: [i] });
    });
    return blocks.map((b) => {
      const gaps = b.idx.slice(1).map((i, k) => times[i] - times[b.idx[k]]);
      const lead = gaps.length ? median(gaps) : PRACTICE_SINGLE_MS;
      const shares = b.idx.map((i, k) => (k ? gaps[k - 1] : lead));
      return { first: b.idx[0], last: b.idx[b.idx.length - 1], idx: b.idx, ms: shares.reduce((a, x) => a + x, 0), shares };
    });
  }
  // Quota di ogni prova (nell'ordine di times).
  function practiceShares(times, pauseMs = PRACTICE_PAUSE_MS) {
    const out = times.map(() => 0);
    practiceBlocks(times, pauseMs).forEach((b) => b.idx.forEach((i, k) => { out[i] = b.shares[k]; }));
    return out;
  }
  // «1 h 28 min», «45 min», «< 1 min», «0 min».
  function formatDuration(ms) {
    if (!(ms > 0)) return '0 min';
    const m = Math.round(ms / 60000);
    if (m === 0) return '< 1 min';
    const h = Math.floor(m / 60), r = m % 60;
    return h ? (r ? `${h} h ${r} min` : `${h} h`) : `${m} min`;
  }
  // Intensità del colore di un giorno: 0 niente, 1 sotto i 10 minuti, 2 sotto i 30, 3 sotto l'ora, 4 un'ora o più.
  function practiceLevel(ms) { return !(ms > 0) ? 0 : ms < 600000 ? 1 : ms < 1800000 ? 2 : ms < 3600000 ? 3 : 4; }
  // Millisecondi di pratica per giorno locale ('AAAA-MM-GG') da [{ at: ISO, ms }]; date non valide ignorate.
  function dayTotals(items) {
    const out = {};
    items.forEach((x) => { if (Number.isFinite(Date.parse(x.at)) && x.ms > 0) { const k = dayKey(x.at); out[k] = (out[k] || 0) + x.ms; } });
    return out;
  }
  const MONTHS_IT = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];
  // Griglia di un mese (month da 0), settimane da lunedì a domenica; ogni giorno { date, day, inMonth, ms, level }.
  function calendarMonth(year, month, totals) {
    const first = new Date(year, month, 1), lead = (first.getDay() + 6) % 7, days = new Date(year, month + 1, 0).getDate();
    const weeks = [];
    for (let k = 0; k < Math.ceil((lead + days) / 7) * 7; k++) {
      const d = new Date(year, month, 1 - lead + k), date = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`, ms = totals[date] || 0;
      if (k % 7 === 0) weeks.push([]);
      weeks[weeks.length - 1].push({ date, day: d.getDate(), inMonth: d.getMonth() === month, ms, level: practiceLevel(ms) });
    }
    return { title: `${MONTHS_IT[month]} ${year}`, weeks };
  }
  // Riepilogo di un mese: tempo totale, giorni con pratica, media per giorno con pratica e giorno migliore.
  function calendarStats(totals, year, month) {
    const pre = `${year}-${pad2(month + 1)}-`;
    let ms = 0, days = 0, best = null;
    Object.keys(totals).filter((k) => k.startsWith(pre) && totals[k] > 0).sort().forEach((k) => {
      ms += totals[k]; days++;
      if (!best || totals[k] > best.ms) best = { date: k, ms: totals[k] };
    });
    return { ms, days, avgMs: days ? Math.round(ms / days) : 0, best };
  }

  // Le prove di uno spartito in ordine di data (ultime `last`, di default tutte), per il grafico.
  function seriesFor(history, score, last = Infinity) {
    return history.filter((h) => h.score === score).sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0)).slice(-last);
  }

  // La prova migliore dello storico per { score (nome composto con la mano), mode, bpm }: a tempo conta solo lo stesso BPM, in «Aspetta» il BPM non c'entra. A parità vince la più vecchia (come il record).
  // Ritorna { percent, stars, bpm, at, runs (quante prove corrispondono) } o null. Lo storico tiene solo prove intere e le ultime HISTORY_MAX.
  function bestRun(progress, { score, mode, bpm }) {
    let best = null, runs = 0;
    for (const h of sanitizeProgress(progress).history) {
      if (h.score !== score || h.mode !== mode || (mode === 'timed' && h.bpm !== bpm)) continue;
      runs++;
      if (!best || h.percent > best.percent || (h.percent === best.percent && h.at < best.at)) best = h;
    }
    return best ? { percent: best.percent, stars: best.stars, bpm: best.bpm, at: best.at, runs } : null;
  }

  // Le prove di uno spartito divise per mano ({ both, right, left }, ognuna in ordine di data, ultime `last` per mano), per il grafico.
  function seriesByHands(history, name, last = Infinity) {
    const out = { both: [], right: [], left: [] };
    for (const h of HANDS) out[h] = seriesFor(history, scoreKey(name, h), last);
    return out;
  }

  // Come seriesByHands ma in una sola serie per data (le ultime `last` in tutto): ogni prova dice la sua mano col nome (splitScoreKey).
  function seriesAllHands(history, name, last = Infinity) {
    const keys = new Set(HANDS.map((h) => scoreKey(name, h)));
    return history.filter((h) => keys.has(h.score)).sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0)).slice(-last);
  }

  // Quante prove della serie hanno 1, 2, 3 stelle ([n1, n2, n3]); le prove senza stelle e i valori non validi non contano.
  function starCounts(series) {
    const c = [0, 0, 0];
    series.forEach((r) => { if (r.stars === 1 || r.stars === 2 || r.stars === 3) c[r.stars - 1]++; });
    return c;
  }

  // Tratti del grafico: la serie (già in ordine di data) divisa per giorno, settimana (da lunedì) o mese, in ora locale. L'unità è la più fine che dà al massimo
  // CHART_MAX_DAYS giorni, altrimenti CHART_MAX_WEEKS settimane, altrimenti mesi. Ogni tratto: { key, from, to (indici inclusi), at (data della prima prova) }.
  const CHART_MAX_DAYS = 7, CHART_MAX_WEEKS = 8;
  function chartSpans(series) {
    const keyOf = {
      day: (iso) => dayKey(iso),
      week: (iso) => dayKey(weekStart(new Date(iso)).toISOString()),
      month: (iso) => dayKey(iso).slice(0, 7),
    };
    const split = (unit) => {
      const spans = [];
      series.forEach((r, i) => {
        const key = keyOf[unit](r.at), last = spans[spans.length - 1];
        if (last && last.key === key) last.to = i; else spans.push({ key, from: i, to: i, at: r.at });
      });
      return spans;
    };
    const days = split('day');
    if (days.length <= CHART_MAX_DAYS) return { unit: 'day', spans: days };
    const weeks = split('week');
    if (weeks.length <= CHART_MAX_WEEKS) return { unit: 'week', spans: weeks };
    return { unit: 'month', spans: split('month') };
  }

  // Minimo dell'asse del grafico (percentuali): sotto il valore più basso, a multipli di 10 con almeno 5 punti di margine; altezza minima 20 punti, mai sotto 0. Senza valori: 0.
  function chartFloor(percents) {
    if (!percents.length) return 0;
    return Math.max(0, Math.min(80, Math.floor((Math.min(...percents) - 5) / 10) * 10));
  }

  // Giorni consecutivi con almeno una prova, fino a oggi; se oggi non hai ancora suonato la serie resta viva fino a ieri.
  function streak(history, now) {
    const days = new Set(history.filter((h) => Date.parse(h.at) <= now.getTime()).map((h) => dayKey(h.at)));
    const cur = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    if (!days.has(dayKey(cur))) cur.setDate(cur.getDate() - 1);
    let n = 0;
    while (days.has(dayKey(cur))) { n++; cur.setDate(cur.getDate() - 1); }
    return n;
  }

  // Lunedì 00:00 (ora locale) della settimana di `now`.
  function weekStart(now) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    return d;
  }

  // Limiti [min, max] dell'obiettivo scelto dall'utente (interi): le impostazioni e weekGoal li usano allo stesso modo.
  const WEEK_GOAL_LIMITS = { runs: [1, 100], minPercent: [50, 100] };
  const goalValue = (v, key) => (Number.isInteger(v) && v >= WEEK_GOAL_LIMITS[key][0] && v <= WEEK_GOAL_LIMITS[key][1] ? v : WEEK_GOAL[key]);
  // Obiettivo della settimana: goal.runs prove con almeno goal.minPercent % (default WEEK_GOAL; un campo mancante o non valido torna al default).
  // runs = tutte le prove della settimana, good = quelle sopra soglia.
  function weekGoal(history, now, goal) {
    const g = goal && typeof goal === 'object' ? goal : {}, target = goalValue(g.runs, 'runs'), minPercent = goalValue(g.minPercent, 'minPercent');
    const from = weekStart(now).getTime(), to = now.getTime();
    const mine = history.filter((h) => { const t = Date.parse(h.at); return t >= from && t <= to; });
    const good = mine.filter((h) => h.percent >= minPercent).length;
    return { runs: mine.length, good, target, minPercent, done: good >= target };
  }

  // ---------- Selezione di righe in una tabella (clic, Ctrl/Cmd, Maiusc, trascinamento): stato { rows: indici ordinati, anchor: ultima riga cliccata o null }.
  const rangeRows = (a, b, max = Infinity) => {
    const out = [];
    for (let i = Math.min(a, b); i <= Math.max(a, b); i++) if (i >= 0 && i < max) out.push(i);
    return out;
  };
  const sortedRows = (set) => [...set].sort((x, y) => x - y);
  // Clic sulla riga i. Semplice: solo quella (di nuovo sull'unica selezionata: la toglie). Ctrl: la aggiunge o toglie. Maiusc: intervallo dall'ancora (sostituisce, con Ctrl si aggiunge); senza ancora vale come clic.
  function pickRows(state, i, { shift = false, ctrl = false, max = Infinity } = {}) {
    const st = state || { rows: [], anchor: null };
    if (!Number.isInteger(i) || i < 0 || i >= max) return st;
    const rows = new Set(st.rows);
    if (shift && Number.isInteger(st.anchor)) {
      const base = ctrl ? rows : new Set();
      rangeRows(st.anchor, i, max).forEach((r) => base.add(r));
      return { rows: sortedRows(base), anchor: st.anchor };
    }
    if (ctrl) {
      if (rows.has(i)) rows.delete(i); else rows.add(i);
      return { rows: sortedRows(rows), anchor: i };
    }
    return { rows: rows.size === 1 && rows.has(i) ? [] : [i], anchor: i };
  }
  // Trascinamento dal punto di partenza (ancora) alla riga sotto il mouse, sopra le righe già selezionate all'inizio del gesto (`base`: vuota senza Ctrl).
  function pickDrag(base, anchor, i, max = Infinity) {
    const rows = new Set(base);
    rangeRows(anchor, i, max).forEach((r) => rows.add(r));
    return sortedRows(rows);
  }
  // Una nota delle statistiche si riconosce da battito e altezze (non dalla posizione in tabella, che cambia a ogni calcolo).
  const pickKey = (n) => `${+n.beat.toFixed(4)}|${n.midis.join('+')}`;
  const pickKeepKeys = (keys, notes) => notes.map((n, i) => (keys.includes(pickKey(n)) ? i : -1)).filter((i) => i >= 0);

  return {
    api: { pickRows, pickDrag, pickKey, pickKeepKeys, scoreKey, splitScoreKey, seriesByHands, seriesAllHands, HISTORY_MAX, emptyProgress, recordKey, sanitizeProgress, mergeProgress, sameProgress, addRun, removeRun, addReading, removeReading, READ_DELETED_MAX, bestRun, DELETED_MAX, RUN_MAX, DISCARD_WHY, runNotes, runId, cleanRunDetail, noteStats, bestStars, WEEK_GOAL, WEEK_GOAL_LIMITS, dayKey, seriesFor, starCounts, chartSpans, CHART_MAX_DAYS, CHART_MAX_WEEKS, chartFloor, streak, weekStart, weekGoal, runDigest, noteStatsAcc, weakSpots, RECENT_RUNS, DECAY_HALF_LIFE, columnMatch, barMapAcc, BARMAP_RUNS_KEEP, PRACTICE_PAUSE_MS, PRACTICE_SINGLE_MS, practiceBlocks, practiceShares, formatDuration, practiceLevel, dayTotals, calendarMonth, calendarStats },
    shared: { isInt },
  };
});
