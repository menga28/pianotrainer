// ---------- Prove: il dettaglio di ogni prova sta in un archivio a parte (IndexedDB nel browser, tabella runs del DB SQLite sul server), i progressi restano solo riepiloghi
//TODO: si salva solo la prova arrivata in fondo: una prova fermata a metà (Ferma, Esc, cambio spartito) non lascia traccia, anche se i suoi tasti e il registro servirebbero per capire cosa è andato storto
//TODO: una macchina nuova scarica dal server il dettaglio di tutte le prove (a blocchi): con migliaia di prove sono decine di MB una tantum; si potrebbe scaricare solo il riepilogo con le note (bastano a elenco e statistiche) e il resto (tasti, registro) alla prima apertura di una prova
// IndexedDB ha due archivi: `runs` (id -> dettaglio intero, si legge solo aprendo una prova) e `sums` (riepilogo con le note, T.runDigest, con gli indici per spartito e per spartito+modalità: elenco paginato, conteggi e statistiche
// a cursore senza mai caricare tutto). Se IndexedDB non c'è o è bloccato (es. navigazione privata di alcuni browser) si ripiega su una Map in memoria e la pagina lo dice: le prove valgono finché la pagina resta aperta (con il server vengono comunque inviate).
const RunDB = (() => {
  let dbp = null, mem = null;
  const KEY_MAX = '\uffff';
  const open = () => dbp || (dbp = new Promise((res, rej) => {
    if (!window.indexedDB) return rej(new Error('IndexedDB non disponibile'));
    const r = indexedDB.open('pianotrainer', 2);
    r.onupgradeneeded = (ev) => {
      const db = r.result;
      if (ev.oldVersion < 1) db.createObjectStore('runs');
      if (ev.oldVersion < 2) {
        const sums = db.createObjectStore('sums', { keyPath: 'id' });
        sums.createIndex('score', ['score', 'id']);
        sums.createIndex('scoremode', ['score', 'mode', 'id']);
        // le prove già salvate (archivio versione 1) ricevono il loro riepilogo, una alla volta
        r.transaction.objectStore('runs').openCursor().onsuccess = (e) => {
          const c = e.target.result;
          if (!c) return;
          const d = T.runDigest(c.value);
          if (d) sums.put({ ...d, id: c.key });
          c.continue();
        };
      }
    };
    r.onsuccess = () => { r.result.onversionchange = () => { r.result.close(); dbp = null; }; res(r.result); };
    r.onerror = () => rej(r.error);
    r.onblocked = () => rej(new Error('IndexedDB bloccato'));
  }));
  const wrap = (req) => new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });
  const done = (tx) => new Promise((res, rej) => { tx.oncomplete = () => res(); tx.onerror = tx.onabort = () => rej(tx.error); });
  // fn(tx) con una transazione sui due archivi; senza IndexedDB fn(null) lavora sulla Map
  async function use(mode, fn) {
    if (!mem) {
      try { const db = await open(); return await fn(db.transaction(['runs', 'sums'], mode)); }
      catch (e) { console.error('[RUNS] archivio non disponibile, uso la memoria', e); storageProblem('Prove non salvate nel browser', e); mem = new Map(); }
    }
    return fn(null);
  }
  const sumOf = (id, run) => { const d = T.runDigest(run); return d && { ...d, id }; };
  // version cambia a ogni scrittura (prima e dopo): le statistiche in cache si ricalcolano
  const bump = (self, p) => { self.version++; return p.finally(() => { self.version++; }); };
  const rangeOf = (score) => IDBKeyRange.bound([score, ''], [score, KEY_MAX]);
  const memSums = (score, mode) => [...mem.values()].map((x) => x.sum).filter((d) => d && (score === null || d.score === score) && (!mode || d.mode === mode)).sort((a, b) => (a.id < b.id ? -1 : 1));
  // Cursore sull'indice giusto (nessun filtro = chiave primaria di `sums`), nell'ordine voluto; cb(riepilogo) può fermarlo ritornando false; skip = voci da saltare in testa
  function walk(tx, score, mode, dir, cb, skip = 0) {
    const sums = tx.objectStore('sums');
    const src = score === null ? sums : mode ? sums.index('scoremode') : sums.index('score');
    const range = score === null ? null : mode ? IDBKeyRange.bound([score, mode, ''], [score, mode, KEY_MAX]) : rangeOf(score);
    return new Promise((res, rej) => {
      const req = src.openCursor(range, dir);
      let first = true;
      req.onerror = () => rej(req.error);
      req.onsuccess = () => {
        const c = req.result;
        if (!c) return res();
        if (first && skip > 0) { first = false; c.advance(skip); return; }
        first = false;
        if (cb(c.value) === false) return res();
        c.continue();
      };
    });
  }
  return {
    version: 0,
    // entries = [{ id, run }]: dettaglio e riepilogo nella stessa transazione
    putMany(entries) {
      return bump(this, use('readwrite', (tx) => {
        if (!tx) { entries.forEach(({ id, run }) => mem.set(id, { run, sum: sumOf(id, run) })); return undefined; }
        const runs = tx.objectStore('runs'), sums = tx.objectStore('sums');
        for (const { id, run } of entries) {
          runs.put(run, id);
          const d = sumOf(id, run);
          if (d) sums.put(d);
        }
        return done(tx);
      }));
    },
    put(id, run) { return this.putMany([{ id, run }]); },
    delMany(ids) {
      return bump(this, use('readwrite', (tx) => {
        if (!tx) { ids.forEach((id) => mem.delete(id)); return undefined; }
        ids.forEach((id) => { tx.objectStore('runs').delete(id); tx.objectStore('sums').delete(id); });
        return done(tx);
      }));
    },
    get: (id) => use('readonly', (tx) => (tx ? wrap(tx.objectStore('runs').get(id)) : (mem.get(id) || {}).run)),
    // [id, dettaglio] per gli id che ci sono
    getMany: (ids) => use('readonly', async (tx) => {
      if (!tx) return ids.filter((id) => mem.has(id)).map((id) => [id, mem.get(id).run]);
      const runs = await Promise.all(ids.map((id) => wrap(tx.objectStore('runs').get(id))));
      return ids.map((id, i) => [id, runs[i]]).filter((x) => x[1]);
    }),
    ids: () => use('readonly', (tx) => (tx ? wrap(tx.objectStore('runs').getAllKeys()) : [...mem.keys()])),
    digest: (id) => use('readonly', (tx) => (tx ? wrap(tx.objectStore('sums').get(id)) : (mem.get(id) || {}).sum)),
    // quante prove (di uno spartito, se dato)
    count: (score = null) => use('readonly', (tx) => {
      if (!tx) return memSums(score).length;
      return wrap(score === null ? tx.objectStore('sums').count() : tx.objectStore('sums').index('score').count(rangeOf(score)));
    }),
    // limit riepiloghi dalla più recente, saltando offset
    page: ({ score = null, offset = 0, limit = 10 }) => use('readonly', async (tx) => {
      if (!tx) return memSums(score).reverse().slice(offset, offset + limit);
      const out = [];
      if (limit > 0) await walk(tx, score, null, 'prev', (d) => { out.push(d); return out.length < limit; }, offset);
      return out;
    }),
    // quante prove più recenti di quella con questo id (= la sua posizione nell'elenco, da 0)
    rank: (id, score = null) => use('readonly', (tx) => {
      if (!tx) return memSums(score).filter((d) => d.id > id).length;
      return wrap(score === null ? tx.objectStore('sums').count(IDBKeyRange.lowerBound(id, true)) : tx.objectStore('sums').index('score').count(IDBKeyRange.bound([score, id], [score, KEY_MAX], true, false)));
    }),
    // cb(riepilogo) per ogni prova dello spartito (e della modalità, se data) dalla più vecchia, una alla volta
    scan: (score, mode, cb) => use('readonly', async (tx) => {
      if (!tx) { memSums(score, mode).forEach(cb); return; }
      await walk(tx, score, mode, 'next', (d) => { cb(d); });
    }),
  };
})();

