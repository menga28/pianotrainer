// Test di trainer/progressi.js (parte di trainer.js). Esegui tutto con: node test.js
const assert = require('assert');
const T = require('../trainer.js');
const { targets, mk, at } = require('./ausili.js');

// --- progressi salvati (record e storico): funzioni pure, il salvataggio vero sta in js/model/ e server.py
{
  const run = (o) => Object.assign({ score: 'Scala di C', mode: 'timed', percent: 80, stars: 1, bpm: 60, at: '2026-12-04T10:00:00.000Z' }, o);
  const E = () => T.emptyProgress();
  assert.deepStrictEqual(E(), { version: 1, records: {}, history: [], deleted: [], reading: [], readingDeleted: [] });
  assert.notStrictEqual(E().records, E().records);
  assert.strictEqual(T.recordKey('Scala di C', 'timed'), 'timed|Scala di C');
  assert.notStrictEqual(T.recordKey('A', 'timed'), T.recordKey('A', 'wait'));

  // addRun: la prima prova è «first», una migliore «record», pari o peggiore «none»; non modifica l'originale
  {
    const p0 = E();
    const a = T.addRun(p0, run({ percent: 70, stars: 1 }));
    assert.deepStrictEqual(p0, E());
    assert.strictEqual(a.kind, 'first');
    assert.strictEqual(a.previous, null);
    assert.strictEqual(a.progress.records[T.recordKey('Scala di C', 'timed')].percent, 70);
    assert.strictEqual(a.progress.history.length, 1);
    const b = T.addRun(a.progress, run({ percent: 90, stars: 2, at: '2026-12-04T11:00:00.000Z' }));
    assert.strictEqual(b.kind, 'record');
    assert.strictEqual(b.previous.percent, 70);
    assert.strictEqual(b.progress.records[T.recordKey('Scala di C', 'timed')].percent, 90);
    for (const pct of [90, 50]) {
      const c = T.addRun(b.progress, run({ percent: pct, stars: 1, at: '2026-12-05T11:00:00.000Z' }));
      assert.strictEqual(c.kind, 'none');
      assert.strictEqual(c.previous.percent, 90);
      assert.strictEqual(c.progress.records[T.recordKey('Scala di C', 'timed')].percent, 90);
      assert.strictEqual(c.progress.history.length, 3);
    }
    // modalità e spartiti diversi hanno record separati
    const d = T.addRun(b.progress, run({ mode: 'wait', percent: 30, stars: 1 }));
    assert.strictEqual(d.kind, 'first');
    const e = T.addRun(b.progress, run({ score: 'Mouse in the House', percent: 30, stars: 0 }));
    assert.strictEqual(e.kind, 'first');
  }

  // lo storico tiene solo le ultime HISTORY_MAX prove
  {
    let p = E();
    for (let i = 0; i < T.HISTORY_MAX + 5; i++) p = T.addRun(p, run({ percent: 10, stars: 0, at: new Date(Date.UTC(2026, 0, 1) + i * 1000).toISOString() })).progress;
    assert.strictEqual(p.history.length, T.HISTORY_MAX);
    assert.strictEqual(p.history[p.history.length - 1].at, new Date(Date.UTC(2026, 0, 1) + (T.HISTORY_MAX + 4) * 1000).toISOString());
  }

  // bestStars: il massimo tra le modalità, null se non c'è nessun record
  {
    assert.strictEqual(T.bestStars(E(), 'Scala di C'), null);
    let p = T.addRun(E(), run({ mode: 'wait', stars: 3, percent: 100 })).progress;
    p = T.addRun(p, run({ mode: 'timed', stars: 1, percent: 70 })).progress;
    assert.strictEqual(T.bestStars(p, 'Scala di C'), 3);
    assert.strictEqual(T.bestStars(p, 'Altro'), null);
    // 0 stelle con un record è diverso da nessun record
    assert.strictEqual(T.bestStars(T.addRun(E(), run({ stars: 0, percent: 10 })).progress, 'Scala di C'), 0);
  }

  // mergeProgress: unione senza perdere nulla, commutativa, idempotente
  {
    let a = T.addRun(E(), run({ percent: 70, stars: 1, at: '2026-12-01T10:00:00.000Z' })).progress;
    a = T.addRun(a, run({ score: 'X', percent: 99, stars: 3, at: '2026-12-02T10:00:00.000Z' })).progress;
    let b = T.addRun(E(), run({ percent: 90, stars: 2, at: '2026-12-03T10:00:00.000Z' })).progress;
    b = T.addRun(b, run({ mode: 'wait', percent: 100, stars: 3, at: '2026-12-04T10:00:00.000Z' })).progress;
    const m = T.mergeProgress(a, b);
    assert.strictEqual(m.records[T.recordKey('Scala di C', 'timed')].percent, 90);
    assert.strictEqual(m.records[T.recordKey('X', 'timed')].percent, 99);
    assert.strictEqual(m.records[T.recordKey('Scala di C', 'wait')].percent, 100);
    assert.strictEqual(m.history.length, 4);
    assert.deepStrictEqual(m.history.map((h) => h.at), m.history.map((h) => h.at).slice().sort());
    assert.deepStrictEqual(T.mergeProgress(b, a), m);
    assert.deepStrictEqual(T.mergeProgress(m, m), m);
    assert.deepStrictEqual(T.mergeProgress(m, a), m);
    assert.deepStrictEqual(T.mergeProgress(a, E()), T.mergeProgress(E(), a));
    // pareggio di percentuale: vince la prova più vecchia, in entrambi gli ordini
    const x = T.addRun(E(), run({ percent: 80, stars: 1, at: '2026-12-01T10:00:00.000Z', bpm: 60 })).progress;
    const y = T.addRun(E(), run({ percent: 80, stars: 1, at: '2026-12-02T10:00:00.000Z', bpm: 90 })).progress;
    const k = T.recordKey('Scala di C', 'timed');
    assert.strictEqual(T.mergeProgress(x, y).records[k].bpm, 60);
    assert.strictEqual(T.mergeProgress(y, x).records[k].bpm, 60);
    // sameProgress ignora l'ordine delle chiavi e dei duplicati
    assert.ok(T.sameProgress(m, T.mergeProgress(b, a)));
    assert.ok(!T.sameProgress(m, a));
  }

  // removeRun: toglie una prova (per id) da storico e record e ne ricorda la «lapide» in deleted, così l'unione con una copia vecchia non la riporta indietro
  {
    const at = (d) => `2026-12-0${d}T10:00:00.000Z`;
    const runs = [run({ percent: 70, stars: 1, at: at(1) }), run({ percent: 95, stars: 3, at: at(2) }), run({ percent: 85, stars: 2, at: at(3) }), run({ score: 'X', percent: 60, stars: 1, at: at(4) })];
    let p = E();
    for (const r of runs) p = T.addRun(p, r).progress;
    const k = T.recordKey('Scala di C', 'timed'), id = (r) => T.runId(r);
    assert.strictEqual(p.records[k].percent, 95);
    const snapshot = JSON.stringify(p);

    // una prova che non è il record: sparisce dallo storico, il record resta
    const r1 = T.removeRun(p, id(runs[0]));
    assert.deepStrictEqual(r1.history.map((h) => h.at), [at(2), at(3), at(4)]);
    assert.deepStrictEqual(r1.records, p.records);
    assert.deepStrictEqual(r1.deleted, [id(runs[0])]);
    assert.strictEqual(JSON.stringify(p), snapshot, 'non modifica l\'originale');

    // il record: si ricalcola dalle prove rimaste dello stesso spartito e modalità (la percentuale più alta rimasta)
    const r2 = T.removeRun(p, id(runs[1]));
    const left = runs.filter((r, i) => i !== 1 && r.score === 'Scala di C');
    const best = left.reduce((a, b) => (b.percent > a.percent ? b : a));
    assert.deepStrictEqual(r2.records[k], { percent: best.percent, stars: best.stars, bpm: best.bpm, at: best.at });
    assert.deepStrictEqual(r2.records[T.recordKey('X', 'timed')], p.records[T.recordKey('X', 'timed')]);
    assert.strictEqual(r2.history.length, 3);

    // l'ultima prova di uno spartito: il record sparisce (diverso da un record a 0)
    const r3 = T.removeRun(p, id(runs[3]));
    assert.ok(!(T.recordKey('X', 'timed') in r3.records));
    assert.strictEqual(T.bestStars(r3, 'X'), null);
    assert.ok(T.recordKey('Scala di C', 'timed') in r3.records);

    // un'altra modalità non c'entra: togliere la prova «wait» non tocca il record «timed»
    const w = T.addRun(p, run({ mode: 'wait', percent: 100, stars: 3, at: at(5) })).progress;
    const r4 = T.removeRun(w, id(run({ mode: 'wait', at: at(5) })));
    assert.deepStrictEqual(r4.records, p.records);

    // idempotente; un id mai visto (prova parziale, altra macchina) lascia solo la lapide; id non valido = errore
    assert.deepStrictEqual(T.removeRun(r2, id(runs[1])), r2);
    const unknown = id(run({ at: at(9) }));
    const r5 = T.removeRun(p, unknown);
    assert.deepStrictEqual({ ...r5, deleted: [] }, { ...p, deleted: [] });
    assert.deepStrictEqual(r5.deleted, [unknown]);
    for (const bad of ['', 'abc', null, undefined, 5, '1796377200000-altro-0a1b2c3d']) assert.throws(() => T.removeRun(p, bad), /id/i);

    // l'id dello storico è quello del dettaglio: stessa funzione runId su una voce di storico
    assert.strictEqual(T.runId(p.history[0]), id(runs[0]));

    // unione con una copia vecchia che ha ancora la prova: non torna, in nessun ordine, e il record non torna quello cancellato
    const stale = p, fresh = r2;
    const m1 = T.mergeProgress(stale, fresh), m2 = T.mergeProgress(fresh, stale);
    assert.deepStrictEqual(m1, m2);
    assert.deepStrictEqual(m1, fresh);
    assert.deepStrictEqual(T.mergeProgress(m1, m1), m1);
    assert.ok(T.sameProgress(m1, fresh));
    assert.ok(!T.sameProgress(stale, fresh));
    // le lapide di due macchine si sommano, ordinate e senza doppioni
    const both = T.mergeProgress(T.removeRun(p, id(runs[0])), T.removeRun(p, id(runs[2])));
    assert.deepStrictEqual(both.deleted, [id(runs[0]), id(runs[2])].sort());
    assert.deepStrictEqual(both.history.map((h) => h.at), [at(2), at(4)]);
    assert.deepStrictEqual(T.mergeProgress(T.removeRun(p, id(runs[0])), T.removeRun(p, id(runs[0]))).deleted, [id(runs[0])]);
    // una nuova prova aggiunta dopo la cancellazione resta (id diverso)
    const later = T.addRun(r2, run({ percent: 50, stars: 0, at: at(6) })).progress;
    assert.deepStrictEqual(later.deleted, r2.deleted, 'addRun non perde le lapidi');
    assert.strictEqual(T.mergeProgress(later, stale).history.filter((h) => h.at === at(6)).length, 1);
  }

  // sanitizeProgress e deleted: tiene solo id validi, senza doppioni, ordinati, al massimo T.DELETED_MAX (le più recenti); senza il campo (dati vecchi) è vuoto
  {
    const ids = Array.from({ length: T.DELETED_MAX + 5 }, (_, i) => `${1796377200000 + i}-timed-0a1b2c3d`);
    const c = T.sanitizeProgress({ version: 1, records: {}, history: [], deleted: [...ids].reverse().concat(ids[0], 'rotto', 5, null, '1796377200000-altro-0a1b2c3d') });
    assert.deepStrictEqual(c.deleted, ids.slice(-T.DELETED_MAX));
    assert.deepStrictEqual(T.sanitizeProgress({ version: 1, records: {}, history: [] }).deleted, []);
    assert.deepStrictEqual(T.sanitizeProgress({ version: 1, records: {}, history: [], deleted: 'x' }).deleted, []);
  }

  // sanitizeProgress: tiene solo il valido, mai eccezioni
  {
    const good = T.addRun(E(), run({})).progress;
    assert.deepStrictEqual(T.sanitizeProgress(JSON.parse(JSON.stringify(good))), good);
    for (const bad of [null, undefined, 5, 'x', [], {}, { version: 2 }, { version: 1, records: 3, history: 'x' }]) {
      assert.deepStrictEqual(T.sanitizeProgress(bad), E(), JSON.stringify(bad));
    }
    const dirty = JSON.parse(JSON.stringify(good));
    dirty.records.rotto = { percent: 500, stars: 9, at: 5 };
    dirty.records['timed|negativo'] = { percent: -1, stars: 1, at: '2026-12-04T10:00:00.000Z', bpm: 60 };
    dirty.records['timed|bpm strano'] = { percent: 50, stars: 1, at: '2026-12-04T10:00:00.000Z', bpm: 'veloce' };
    dirty.history.push(null, { score: 3 }, { score: 'ok', mode: 'altro', percent: 1, stars: 0, bpm: 60, at: '2026-12-04T10:00:00.000Z' });
    const c = T.sanitizeProgress(dirty);
    assert.deepStrictEqual(Object.keys(c.records), Object.keys(good.records).concat(['timed|bpm strano']));
    assert.strictEqual(c.records['timed|bpm strano'].bpm, null);
    assert.deepStrictEqual(c.history, good.history);
  }
}

// --- dettaglio di ogni prova (note, tasti, impostazioni, registro): archivio a parte, una voce per prova
{
  // runNotes: una voce per nota giocata (le saltate, prima di fromBeat, no) con stato, scarto arrotondato a 0,1 ms e note sbagliate; i resta l'indice vero del bersaglio
  {
    const s = mk();
    s.press(60, at(0) - 10);
    s.press(targets[0].midi, at(0) + 150.44);
    s.press(targets[1].midi, at(1) - 30);
    s.tick(at(11) + 5000);
    const notes = T.runNotes(s);
    assert.strictEqual(notes.length, targets.length);
    assert.deepStrictEqual(notes[0], { i: 0, beat: 0, midis: [targets[0].midi], status: 'late', offsetMs: 150.4, wrong: [60] });
    assert.deepStrictEqual(notes[1], { i: 1, beat: 1, midis: [targets[1].midi], status: 'ok', offsetMs: -30, wrong: [] });
    assert.deepStrictEqual(notes[2], { i: 2, beat: 1.5, midis: [targets[2].midi], status: 'missed', offsetMs: null, wrong: [] });
    const w = new T.WaitSession(targets, { fromBeat: 4 });
    const part = T.runNotes(w);
    assert.deepStrictEqual(part.map((n) => n.i), targets.map((t, i) => i).filter((i) => targets[i].beat >= 4));
    assert.strictEqual(part.length, 5);
    assert.ok(part.every((n) => n.status === 'pending'));
    assert.deepStrictEqual(T.runNotes(new T.WaitSession([])), []);
  }

  // runId: stabile, ordinabile per data come testo, diverso per prova diversa
  {
    const r = { score: 'Scala di C', mode: 'timed', at: '2026-12-04T10:00:00.000Z' };
    const id = T.runId(r);
    assert.ok(/^\d{13}-timed-[0-9a-f]{8}$/.test(id), id);
    assert.strictEqual(id.split('-')[0], String(Date.parse(r.at)));
    assert.strictEqual(T.runId({ ...r }), id);
    assert.notStrictEqual(T.runId({ ...r, score: 'Altro' }), id);
    assert.notStrictEqual(T.runId({ ...r, mode: 'wait' }), id);
    assert.notStrictEqual(T.runId({ ...r, at: '2026-12-04T10:00:00.001Z' }), id);
    assert.ok(T.runId({ ...r, at: '2026-12-04T10:00:00.001Z' }) > id);
    assert.ok(T.runId({ ...r, at: '2027-01-01T00:00:00.000Z' }) > id);
    assert.ok(/^\d{13}-wait-[0-9a-f]{8}$/.test(T.runId({ ...r, mode: 'wait', score: 'Scala è «così»' })));
  }

  const notes = T.runNotes(mk());
  const L = (o) => Object.assign({
    score: 'Scala di C', mode: 'timed', percent: 80, stars: 1, bpm: 60, at: '2026-12-04T10:00:00.000Z', fromBeat: 0, beatsPerBar: 4,
    settings: { tolMs: 100, calibMs: -20, outLatMs: 12.5, countBeats: 4, metro: true, sound: false },
    notes: notes.map((n) => ({ ...n, status: 'ok' })),
    events: [
      { t: -20, kind: 'on', midi: 60, src: 'Tastiera', type: 'wrong', index: 0 },
      { t: 150.4, kind: 'on', midi: 67, src: 'MIDI', type: 'late', index: 0, offsetMs: 150.4 },
      { t: 900, kind: 'off', midi: 67, src: 'MIDI', type: 'released' },
    ],
    log: ['10:00:01 Tastiera: C4 (60) -> wrong'],
  }, o);

  // cleanRunDetail: la prova valida resta uguale (anche dopo JSON), quella rotta è null, eventi e registro rotti si scartano uno a uno, mai eccezioni
  {
    assert.deepStrictEqual(T.cleanRunDetail(L()), L());
    assert.deepStrictEqual(T.cleanRunDetail(JSON.parse(JSON.stringify(L()))), L());
    for (const bad of [null, undefined, 5, 'x', [], {}]) assert.strictEqual(T.cleanRunDetail(bad), null);
    const bad = (mut) => { const x = JSON.parse(JSON.stringify(L())); mut(x); return T.cleanRunDetail(x); };
    for (const mut of [(l) => { l.notes[0].status = 'boh'; }, (l) => { l.notes[0].midis = [200]; }, (l) => { l.notes = 'x'; }, (l) => { l.notes = []; }, (l) => { delete l.notes; },
      (l) => { l.mode = 'altro'; }, (l) => { l.percent = 101; }, (l) => { l.beatsPerBar = 0; }, (l) => { l.at = 'ieri'; }, (l) => { l.fromBeat = -1; }, (l) => { l.score = ''; }]) {
      assert.strictEqual(bad(mut), null);
    }
    const r = bad((l) => { l.events.push(null, { t: 'x' }, { t: 1, kind: 'on', midi: 999, src: 'MIDI', type: 'ok' }); l.log.push(5, null); l.extra = 'x'; l.settings.tolMs = 'tanto'; l.settings.altro = 1; l.settings.outLatMs = -5; });
    assert.deepStrictEqual(r.events, L().events);
    assert.deepStrictEqual(r.log, L().log);
    assert.strictEqual(r.extra, undefined);
    assert.strictEqual(r.settings.tolMs, undefined);
    assert.strictEqual(r.settings.altro, undefined);
    assert.strictEqual(r.settings.outLatMs, undefined);
    assert.strictEqual(r.settings.calibMs, -20);
    const big = bad((l) => {
      l.events = Array.from({ length: T.RUN_MAX.events + 10 }, (_, i) => ({ t: i, kind: 'on', midi: 60, src: 'MIDI', type: 'ok' }));
      l.log = Array.from({ length: T.RUN_MAX.log + 10 }, (_, i) => 'riga ' + i);
    });
    assert.strictEqual(big.events.length, T.RUN_MAX.events);
    assert.strictEqual(big.events[0].t, 0);
    assert.strictEqual(big.log.length, T.RUN_MAX.log);
    assert.strictEqual(big.log[big.log.length - 1], 'riga ' + (T.RUN_MAX.log + 9));
    assert.strictEqual(bad((l) => { l.notes = Array.from({ length: T.RUN_MAX.notes + 1 }, () => l.notes[0]); }), null);
    assert.strictEqual(bad((l) => { l.log = ['x'.repeat(1000)]; }).log[0].length, T.RUN_MAX.line);
    assert.deepStrictEqual(Object.keys(T.emptyProgress()).sort(), ['deleted', 'history', 'reading', 'readingDeleted', 'records', 'version']);
  }

  // tentativo scartato: `discarded` = 'auto' (riavvio automatico) o 'stop' (fermato o ricominciato); le note non ancora suonate restano 'pending'; valori sconosciuti si tolgono, la prova resta valida
  {
    const D = (why, o) => L(Object.assign({ discarded: why, notes: L().notes.map((n, k) => (k ? { ...n, status: 'pending', offsetMs: null, wrong: [] } : n)) }, o));
    for (const why of ['auto', 'stop']) assert.strictEqual(T.cleanRunDetail(D(why)).discarded, why);
    assert.deepStrictEqual(T.cleanRunDetail(D('auto')).notes, D('auto').notes);
    assert.strictEqual(T.cleanRunDetail(L()).discarded, undefined, 'una prova normale non ha il campo');
    for (const bad of ['boh', 1, true, null, '', {}]) { const r = T.cleanRunDetail(D(bad)); assert.ok(r); assert.strictEqual(r.discarded, undefined); }
    assert.deepStrictEqual(T.cleanRunDetail(JSON.parse(JSON.stringify(D('stop')))), D('stop'));
    assert.strictEqual(T.runDigest(D('auto')).discarded, 'auto');
    assert.strictEqual('discarded' in T.runDigest(L()), false);
    assert.strictEqual(T.runId(D('auto')), T.runId(L()), 'l\'id non dipende dal campo');
    // le statistiche per nota usano le note giocate dei tentativi scartati e saltano le pending
    const S = (extra) => L(Object.assign({ score: 'Q', at: '2026-12-04T10:00:00.000Z' }, extra));
    const full = S({ notes: [{ i: 0, beat: 0, midis: [60], status: 'ok', offsetMs: 5, wrong: [] }, { i: 1, beat: 1, midis: [62], status: 'ok', offsetMs: 5, wrong: [] }] });
    const cut = S({ at: '2026-12-04T10:05:00.000Z', discarded: 'auto', notes: [{ i: 0, beat: 0, midis: [60], status: 'ok', offsetMs: 5, wrong: [] }, { i: 1, beat: 1, midis: [62], status: 'early', offsetMs: -150, wrong: [] }, { i: 2, beat: 2, midis: [64], status: 'pending', offsetMs: null, wrong: [] }] });
    const st = T.noteStats([full, cut].map(T.cleanRunDetail), 'Q', 'timed');
    assert.strictEqual(st.runs, 2);
    const byBeat = (b) => st.notes.find((n) => n.beat === b);
    assert.strictEqual(byBeat(1).runs, 2); assert.strictEqual(byBeat(1).errors, 1, 'l\'errore del tentativo scartato conta');
    assert.strictEqual(byBeat(2), undefined, 'la nota mai raggiunta non conta');
  }

  // runDigest: il riepilogo di una prova per elenco e statistiche (senza tasti, registro e impostazioni): id = runId, tutto il resto è la prova stessa
  {
    const d = T.runDigest(L());
    assert.deepStrictEqual(Object.keys(d).sort(), ['at', 'beatsPerBar', 'bpm', 'fromBeat', 'id', 'mode', 'notes', 'percent', 'score', 'stars']);
    assert.strictEqual(d.id, T.runId(L()));
    assert.deepStrictEqual(d.notes, L().notes);
    assert.deepStrictEqual([d.score, d.mode, d.percent, d.stars, d.bpm, d.at, d.fromBeat, d.beatsPerBar], ['Scala di C', 'timed', 80, 1, 60, '2026-12-04T10:00:00.000Z', 0, 4]);
    assert.deepStrictEqual(T.runDigest(JSON.parse(JSON.stringify(d))), d);
    assert.deepStrictEqual(T.runDigest(L({ bpm: null, mode: 'wait' })).bpm, null);
    // le note del riepilogo sono una copia: cambiarle non tocca la prova
    const run = L(); const dd = T.runDigest(run); dd.notes[0].status = 'missed'; dd.notes[0].midis.push(1);
    assert.strictEqual(run.notes[0].status, 'ok'); assert.strictEqual(run.notes[0].midis.length, L().notes[0].midis.length);
    // una prova non valida non ha riepilogo
    assert.strictEqual(T.runDigest(null), null);
    assert.strictEqual(T.runDigest({ score: 'x' }), null);
  }
}

// --- note su cui si sbaglia di più, dal dettaglio di tutte le prove
{
  const N = (i, beat, midi, status, offsetMs = null, wrong = []) => ({ i, beat, midis: [midi], status, offsetMs, wrong });
  const day = (d) => new Date(Date.UTC(2026, 0, 1) + d * 86400000).toISOString();
  const R = (d, notes, o = {}) => Object.assign({ score: 'S', mode: 'timed', percent: 80, stars: 1, bpm: 60, at: day(d), fromBeat: 0, beatsPerBar: 2, settings: {}, notes, events: [], log: [] }, o);
  const EMPTY = { runs: 0, notes: [], kinds: { missed: 0, late: 0, early: 0, short: 0, wrong: 0 }, common: null, pairs: [], bars: [] };

  {
    const r1 = R(0, [N(0, 0, 60, 'ok', 10), N(1, 1, 62, 'late', 150), N(2, 2, 64, 'missed')]);
    const r2 = R(1, [N(0, 0, 60, 'ok', 0), N(1, 1, 62, 'late', 120, [60]), N(2, 2, 64, 'ok', -5)]);
    const r3 = R(2, [N(0, 0, 60, 'ok', 5), N(1, 1, 62, 'ok', 20), N(2, 2, 64, 'missed', null, [65])]);
    const other = R(5, [N(0, 0, 70, 'missed')], { score: 'Altro' });
    const wait = R(6, [N(0, 0, 60, 'ok', null, [61, 61])], { mode: 'wait' });
    const all = [r3, other, r1, wait, r2]; // ordine qualsiasi: si ordina per data
    const st = T.noteStats(all, 'S', 'timed');
    assert.strictEqual(st.runs, 3);
    assert.deepStrictEqual(st.notes.map((n) => n.midis[0]), [62, 64, 60]);
    const d4 = st.notes[0], e4 = st.notes[1], c4 = st.notes[2];
    assert.deepStrictEqual([d4.runs, d4.errors, d4.wrong], [3, 2, 1]);
    assert.ok(Math.abs(d4.rate - 2 / 3) < 1e-9);
    assert.deepStrictEqual(d4.counts, { ok: 1, early: 0, late: 2, short: 0, missed: 0 });
    assert.ok(Math.abs(d4.meanOffsetMs - (150 + 120 + 20) / 3) < 1e-9);
    assert.deepStrictEqual(d4.confusions, [{ midi: 60, count: 1 }]);
    assert.deepStrictEqual(e4.counts, { ok: 1, early: 0, late: 0, short: 0, missed: 2 });
    assert.deepStrictEqual(e4.confusions, [{ midi: 65, count: 1 }]);
    assert.deepStrictEqual([c4.errors, c4.rate, c4.confusions], [0, 0, []]);
    assert.strictEqual(d4.trend, null);
    assert.deepStrictEqual(st.kinds, { missed: 2, late: 2, early: 0, short: 0, wrong: 2 });
    assert.strictEqual(st.common, 'missed'); // pari: vale l'ordine missed, late, early, short, wrong
    assert.deepStrictEqual(st.pairs, [{ expected: 62, played: 60, count: 1 }, { expected: 64, played: 65, count: 1 }]);
    assert.deepStrictEqual(st.bars.map((b) => [b.bar, b.attempts, b.errors]), [[2, 3, 2], [1, 6, 2]]);
    // altra modalità e altro spartito: solo le loro prove; senza modalità, tutte quelle dello spartito
    assert.strictEqual(T.noteStats(all, 'S', 'wait').runs, 1);
    assert.deepStrictEqual(T.noteStats(all, 'S', 'wait').kinds, { missed: 0, late: 0, early: 0, short: 0, wrong: 2 });
    assert.strictEqual(T.noteStats(all, 'S').runs, 4);
    assert.strictEqual(T.noteStats(all, 'Altro', 'timed').notes[0].rate, 1);
    // non modifica l'ingresso, nessun dato = struttura vuota
    assert.deepStrictEqual(all.map((x) => x.at), [r3, other, r1, wait, r2].map((x) => x.at));
    assert.deepStrictEqual(T.noteStats([], 'S', 'timed'), EMPTY);
    assert.deepStrictEqual(T.noteStats([wait], 'S', 'timed'), EMPTY);
  }

  // accordi: l'errore conta ma lo scambio nota attesa -> nota suonata solo per note singole
  {
    const chord = { i: 0, beat: 0, midis: [48, 52, 55], status: 'missed', offsetMs: null, wrong: [60] };
    const st = T.noteStats([R(0, [chord])], 'S', 'timed');
    assert.deepStrictEqual([st.notes[0].errors, st.notes[0].wrong, st.pairs], [1, 1, []]);
  }

  // andamento: ultime 5 prove contro le precedenti (servono almeno 3 e 3), migliora/peggiora/uguale a ±20 punti
  {
    const mk2 = (bad) => [N(0, 0, 60, bad ? 'missed' : 'ok', bad ? null : 0), N(1, 1, 62, bad ? 'ok' : 'missed', bad ? 0 : null), N(2, 2, 64, 'ok', 0)];
    const runs = Array.from({ length: 10 }, (_, d) => R(d, mk2(d < 5)));
    const st = T.noteStats(runs, 'S', 'timed');
    const by = (m) => st.notes.find((n) => n.midis[0] === m);
    assert.strictEqual(by(60).trend, 'better');
    assert.strictEqual(by(62).trend, 'worse');
    assert.strictEqual(by(64).trend, 'same');
    assert.strictEqual(T.noteStats(runs.slice(0, 5), 'S', 'timed').notes[0].trend, null); // 5 prove: nessuna «precedente» sufficiente
    assert.strictEqual(T.noteStats(runs.slice(0, 7), 'S', 'timed').notes[0].trend, null); // 5 recenti + 2 precedenti: troppo poche
  }

  // punti deboli da segnare sullo spartito: note con tasso di errore pesato nel tempo (tutte le prove, le recenti contano di più: weightedRate) >= 0,3 e almeno 3 prove, le peggiori per prime, al massimo `max`
  {
    // 8 prove: A in ritardo dalla quarta in poi; B sbagliata 2 volte; C una sola volta; D vista solo 2 volte; E solo errori vecchi; F tasto sbagliato (Re al posto di Do) dalla quinta
    const bad = (d, k) => d >= 3 && k.includes(d);
    const run = (d) => R(d, [
      N(0, 0, 60, d >= 3 ? 'late' : 'ok', d >= 3 ? 150 : 0),
      N(1, 1, 62, bad(d, [4, 7]) ? 'missed' : 'ok', 0),
      N(2, 2, 64, d === 5 ? 'missed' : 'ok', 0),
      ...(d >= 6 ? [N(3, 3, 65, 'missed')] : []),
      N(4, 4, 67, d < 3 ? 'missed' : 'ok', 0),
      N(5, 5, 72, 'ok', 0, d >= 4 ? [74, 74, 73] : []),
    ]);
    const st = T.noteStats(Array.from({ length: 8 }, (_, d) => run(d)), 'S', 'timed');
    const D = Math.pow(0.5, 1 / T.DECAY_HALF_LIFE);
    const wr = (bits) => bits.reduce((a, b, k) => a + b * Math.pow(D, bits.length - 1 - k), 0) / bits.reduce((a, _, k) => a + Math.pow(D, bits.length - 1 - k), 0);
    const rate = { 60: wr([0, 0, 0, 1, 1, 1, 1, 1]), 62: wr([0, 0, 0, 0, 1, 0, 0, 1]), 64: wr([0, 0, 0, 0, 0, 1, 0, 0]), 67: wr([1, 1, 1, 0, 0, 0, 0, 0]), 72: wr([0, 0, 0, 0, 1, 1, 1, 1]) };
    const w = T.weakSpots(st);
    const want = [60, 72, 67].sort((x, y) => rate[y] - rate[x]); // sopra 0,3: A, F e anche E (gli errori vecchi pesano ancora); B (0,26), C e D (2 prove) no
    assert.ok(rate[62] < 0.3 && rate[67] >= 0.3 && rate[72] >= 0.3);
    assert.deepStrictEqual(w.map((x) => x.midis[0]), want);
    assert.ok(Math.abs(w[0].rate - rate[w[0].midis[0]]) < 1e-9);
    const a = w.find((x) => x.midis[0] === 60), f = w.find((x) => x.midis[0] === 72), e = w.find((x) => x.midis[0] === 67);
    assert.deepStrictEqual([a.runs, a.errors, a.kind], [8, 5, 'late'], 'runs ed errors sono i totali, non la finestra recente');
    assert.deepStrictEqual([f.kind, f.swap], ['wrong', 74]); // 2 volte Re5 contro 1 volta Do#5: la più frequente
    assert.deepStrictEqual([e.kind, e.errors], ['missed', 3]);
    assert.ok(!('swap' in a));
    assert.deepStrictEqual(T.weakSpots(st, { max: 1 }).map((x) => x.midis[0]), [want[0]]);
    assert.deepStrictEqual(T.weakSpots(st, { minRate: 0.6 }).map((x) => x.midis[0]), [60]);
    assert.deepStrictEqual(T.weakSpots(st, { minRuns: 9 }), [], 'servono più prove di quelle che ci sono');
    assert.deepStrictEqual(T.weakSpots({ notes: [] }), []);
    assert.deepStrictEqual(T.weakSpots(T.noteStats([], 'S', 'timed')), []);
    // una nota sbagliata per mesi ma giusta nelle ultime 5 prove si vede ancora
    const long = T.noteStats([...Array(60).fill(1), ...Array(5).fill(0)].map((b, k) => R(k, [N(0, 0, 60, b ? 'late' : 'ok', b ? 150 : 0)])), 'S', 'timed');
    assert.strictEqual(long.notes[0].recentRate, 0);
    assert.strictEqual(T.weakSpots(long).length, 1);
  }

  // noteStatsAcc: stesse statistiche accumulate una prova alla volta (in ordine di data), senza tenere le prove in memoria; stesso risultato di noteStats
  {
    let seed = 12345;
    const rnd = () => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return seed / 4294967296; };
    const STAT = ['ok', 'ok', 'ok', 'early', 'late', 'short', 'missed', 'pending'];
    const rndRun = (d) => {
      const notes = [0, 1, 2, 3, 4].map((i) => {
        const status = STAT[Math.floor(rnd() * STAT.length)], wrong = rnd() < 0.3 ? [60 + Math.floor(rnd() * 5)] : [];
        return N(i, i * 0.5, 60 + (i % 3) * 2, status, status === 'missed' || status === 'pending' ? null : Math.round(rnd() * 200 - 100), wrong);
      });
      if (rnd() < 0.3) notes.push({ i: 5, beat: 3, midis: [48, 52, 55], status: 'late', offsetMs: 40, wrong: [60, 61] });
      return R(d, notes, { mode: rnd() < 0.8 ? 'timed' : 'wait', score: rnd() < 0.85 ? 'S' : 'Altro', beatsPerBar: rnd() < 0.5 ? 2 : 4 });
    };
    const runs = Array.from({ length: 60 }, (_, d) => rndRun(d));
    for (const [score, mode] of [['S', 'timed'], ['S', 'wait'], ['S', undefined], ['Altro', 'timed'], ['Nessuno', 'timed']]) {
      const acc = T.noteStatsAcc(score, mode);
      runs.forEach((r) => acc.add(r));
      assert.deepStrictEqual(acc.result(), T.noteStats(runs, score, mode), `${score}/${mode}`);
      assert.deepStrictEqual(acc.result(), acc.result()); // result si può chiamare più volte
    }
    // risultato parziale a ogni passo = noteStats sulle prove viste finora (compreso l'andamento, che cambia con il numero di prove)
    const acc = T.noteStatsAcc('S', 'timed'), seen = [];
    for (const r of runs) { acc.add(r); seen.push(r); assert.deepStrictEqual(acc.result(), T.noteStats(seen, 'S', 'timed')); }
    // ingresso non valido ignorato; nessuna prova = struttura vuota
    const e = T.noteStatsAcc('S', 'timed'); e.add(null); e.add({ score: 'S', mode: 'timed' });
    assert.deepStrictEqual(e.result(), EMPTY);
    // l'andamento regge con migliaia di prove (solo le ultime 5 contro tutte le precedenti)
    const many = Array.from({ length: 3000 }, (_, d) => R(d, [N(0, 0, 60, d < 2990 ? 'missed' : 'ok', d < 2990 ? null : 0)]));
    const big = T.noteStatsAcc('S', 'timed'); many.forEach((r) => big.add(r));
    assert.deepStrictEqual(big.result(), T.noteStats(many, 'S', 'timed'));
    assert.strictEqual(big.result().notes[0].trend, 'better');
  }
}

// --- statistiche dallo storico: serie per spartito, giorni consecutivi, obiettivo settimanale
{
  // date costruite in ora locale, così i test valgono in qualunque fuso
  const at = (y, mo, d, h = 12) => new Date(y, mo - 1, d, h).toISOString();
  const H = (score, mode, percent, when) => ({ score, mode, percent, stars: 0, bpm: null, at: when });
  const day = (y, mo, d) => `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  assert.strictEqual(T.dayKey(at(2026, 12, 4, 0)), day(2026, 12, 4));
  assert.strictEqual(T.dayKey(at(2026, 12, 4, 23)), day(2026, 12, 4));
  assert.strictEqual(T.dayKey(at(2026, 1, 9)), day(2026, 1, 9));

  // seriesFor: solo lo spartito scelto, in ordine di data, con le due modalità
  {
    const hist = [H('B', 'wait', 10, at(2026, 12, 3)), H('A', 'timed', 80, at(2026, 12, 2)), H('A', 'wait', 50, at(2026, 12, 1)), H('A', 'timed', 90, at(2026, 12, 4))];
    const r = T.seriesFor(hist, 'A');
    assert.deepStrictEqual(r.map((x) => [x.mode, x.percent]), [['wait', 50], ['timed', 80], ['timed', 90]]);
    assert.deepStrictEqual(T.seriesFor(hist, 'Z'), []);
    assert.deepStrictEqual(T.seriesFor([], 'A'), []);
    assert.strictEqual(T.seriesFor(hist, 'A', 2).length, 2);
    assert.deepStrictEqual(T.seriesFor(hist, 'A', 2).map((x) => x.percent), [80, 90], 'ultime N');
  }

  // starCounts: quante prove della serie hanno 1, 2, 3 stelle (le prove senza stelle non contano; il totale non supera la lunghezza della serie)
  {
    assert.deepStrictEqual(T.starCounts([]), [0, 0, 0]);
    const mk = (stars) => ({ score: 'A', mode: 'timed', percent: 50, stars, bpm: null, at: at(2026, 12, 1) });
    const ser = [0, 1, 1, 2, 3, 3, 3, 0, 2].map(mk);
    assert.deepStrictEqual(T.starCounts(ser), [2, 2, 3]);
    assert.strictEqual(T.starCounts(ser).reduce((a, b) => a + b, 0), ser.filter((r) => r.stars > 0).length);
    assert.deepStrictEqual(T.starCounts([mk(3)]), [0, 0, 1]);
    assert.deepStrictEqual(T.starCounts([mk(7), mk(-1), mk(1.5), mk(undefined)]), [0, 0, 0], 'valori non validi ignorati');
  }

  // chartSpans: tratti del grafico (giorno, settimana da lunedì o mese, in ora locale) con la prima prova e l'ultima di ognuno; l'unità è la più fine che dà al massimo CHART_MAX_DAYS giorni, poi CHART_MAX_WEEKS settimane, altrimenti mesi
  {
    assert.deepStrictEqual(T.chartSpans([]), { unit: 'day', spans: [] });
    const mk = (when) => ({ score: 'A', mode: 'timed', percent: 50, stars: 1, bpm: null, at: when });
    const cover = (r, n) => r.spans.every((s, i) => s.from <= s.to && (i === 0 ? s.from === 0 : s.from === r.spans[i - 1].to + 1)) && r.spans[r.spans.length - 1].to === n - 1;
    // 5 prove in 2 giorni: righe per giorno, due tratti
    const a = [mk(at(2026, 12, 1, 9)), mk(at(2026, 12, 1, 10)), mk(at(2026, 12, 1, 22)), mk(at(2026, 12, 3, 8)), mk(at(2026, 12, 3, 9))];
    const ra = T.chartSpans(a);
    assert.strictEqual(ra.unit, 'day');
    assert.deepStrictEqual(ra.spans.map((s) => [s.from, s.to]), [[0, 2], [3, 4]]);
    assert.deepStrictEqual(ra.spans.map((s) => s.key), [T.dayKey(a[0].at), T.dayKey(a[3].at)]);
    assert.strictEqual(ra.spans[1].at, a[3].at);
    assert.ok(cover(ra, a.length));
    // una sola prova: un tratto
    assert.deepStrictEqual(T.chartSpans([a[0]]).spans.map((s) => [s.from, s.to]), [[0, 0]]);
    // 7 giorni diversi: ancora giorni; 8 giorni diversi in 2 settimane: settimane
    const days = (n) => Array.from({ length: n }, (_, i) => mk(at(2026, 11, 2 + i, 12)));
    assert.strictEqual(T.chartSpans(days(7)).unit, 'day');
    const rw = T.chartSpans(days(8));
    assert.strictEqual(rw.unit, 'week');
    assert.deepStrictEqual(rw.spans.map((s) => [s.from, s.to]), [[0, 6], [7, 7]], 'il lunedì 2/11 apre la settimana, il lunedì 9/11 la seguente');
    // la settimana comincia di lunedì (in ora locale): domenica 15/11/2026 e lunedì 16/11/2026 sono settimane diverse
    const sw = T.chartSpans([...days(8), mk(at(2026, 11, 9, 13)), mk(at(2026, 11, 15, 23)), mk(at(2026, 11, 16, 0))]);
    assert.strictEqual(sw.unit, 'week');
    assert.ok(sw.spans.length >= 3 && cover(sw, 11));
    // più di 8 settimane: mesi
    const wk = (n) => Array.from({ length: n }, (_, i) => mk(at(2026, 1, 1 + 7 * i, 12)));
    assert.strictEqual(T.chartSpans(wk(8)).unit, 'week');
    const rm = T.chartSpans(wk(9));
    assert.strictEqual(rm.unit, 'month');
    assert.ok(cover(rm, 9));
    assert.deepStrictEqual(rm.spans.map((s) => s.key), ['2026-01', '2026-02']); // 9 settimane da giovedì 1/1: l'ultima è il 26/2
    // una prova per tratto al massimo quanti sono i valori distinti dell'unità: nessun tratto vuoto
    assert.ok(rm.spans.every((s) => s.to >= s.from));
  }

  // chartFloor: il minimo dell'asse del grafico; la parte bassa dove non ci sono valori non si mostra (multipli di 10, 5 punti di margine, sempre almeno 20 punti di altezza, mai sotto 0)
  assert.strictEqual(T.chartFloor([]), 0);
  assert.strictEqual(T.chartFloor([0, 50, 100]), 0);
  assert.strictEqual(T.chartFloor([3, 90]), 0);
  assert.strictEqual(T.chartFloor([50, 70]), 40);
  assert.strictEqual(T.chartFloor([63, 70]), 50);
  assert.strictEqual(T.chartFloor([60, 70]), 50, 'sul 60 esatto resta un margine sotto');
  assert.strictEqual(T.chartFloor([82, 90, 100]), 70);
  assert.strictEqual(T.chartFloor([96, 98]), 80, 'altezza minima 20 punti');
  assert.strictEqual(T.chartFloor([100]), 80);
  for (const v of [[1], [14], [15], [37, 38], [75, 99], [100, 100]]) {
    const f = T.chartFloor(v);
    assert.ok(f % 10 === 0 && f >= 0 && f <= 80, 'multiplo di 10 tra 0 e 80: ' + v);
    assert.ok(Math.min(...v) >= f, 'valore sotto l\'asse: ' + v);
  }

  // streak: giorni consecutivi con almeno una prova, fino a oggi; se oggi non hai ancora suonato la serie vive fino a ieri
  {
    const now = new Date(2026, 11, 4, 15);
    const run = (...ds) => ds.map(([mo, d, h]) => H('A', 'wait', 50, at(2026, mo, d, h)));
    assert.strictEqual(T.streak([], now), 0);
    assert.strictEqual(T.streak(run([12, 4, 9]), now), 1);
    assert.strictEqual(T.streak(run([12, 4, 9], [12, 4, 10], [12, 4, 11]), now), 1, 'più prove nello stesso giorno = un giorno');
    assert.strictEqual(T.streak(run([12, 4, 9], [12, 3, 9], [12, 2, 22]), now), 3);
    assert.strictEqual(T.streak(run([12, 3, 9], [12, 2, 9]), now), 2, 'oggi non ancora: vive fino a ieri');
    assert.strictEqual(T.streak(run([12, 2, 9], [12, 1, 9]), now), 0, 'ieri saltato: serie persa');
    assert.strictEqual(T.streak(run([12, 4, 9], [12, 2, 9], [12, 1, 9]), now), 1, 'buco al 3');
    assert.strictEqual(T.streak(run([11, 30, 9], [12, 1, 9], [12, 2, 9], [12, 3, 9], [12, 4, 9]), now), 5, 'a cavallo di mese');
    assert.strictEqual(T.streak(run([12, 5, 9]), now), 0, 'prove nel futuro non contano');
    // il cambio dell'ora legale non rompe i giorni: 28-29-30 marzo
    assert.strictEqual(T.streak(run([3, 28, 12], [3, 29, 12], [3, 30, 12]), new Date(2026, 2, 30, 20)), 3);
  }

  // weekGoal: la settimana inizia il lunedì alle 00:00 locali; il 4 dicembre 2026 è venerdì, quindi il lunedì è il 30 novembre
  {
    assert.strictEqual(new Date(2026, 11, 4).getDay(), 5);
    assert.strictEqual(new Date(2026, 10, 30).getDay(), 1);
    const now = new Date(2026, 11, 4, 15);
    assert.strictEqual(T.weekStart(now).getTime(), new Date(2026, 10, 30).getTime());
    assert.strictEqual(T.weekStart(new Date(2026, 11, 6, 23, 59)).getTime(), new Date(2026, 10, 30).getTime(), 'domenica');
    assert.strictEqual(T.weekStart(new Date(2026, 11, 7, 0, 0)).getTime(), new Date(2026, 11, 7).getTime(), 'lunedì successivo');
    const { minPercent, runs } = T.WEEK_GOAL;
    const hist = [
      H('A', 'wait', 100, at(2026, 11, 29, 23)),                  // domenica prima: fuori
      H('A', 'wait', minPercent, at(2026, 11, 30, 0)),            // lunedì 00:00: dentro, pari soglia
      H('A', 'timed', minPercent - 1, at(2026, 12, 2)),           // sotto soglia: è una prova ma non vale per l'obiettivo
      H('B', 'timed', 100, at(2026, 12, 4)),
      H('B', 'timed', 100, at(2026, 12, 5)),                      // sabato, dopo «now»: non conta
    ];
    const g = T.weekGoal(hist, now);
    assert.deepStrictEqual(g, { runs: 3, good: 2, target: runs, minPercent, done: false });
    const many = Array.from({ length: runs }, (_, i) => H('A', 'timed', 100, at(2026, 12, 1, i + 1)));
    const g2 = T.weekGoal(many, now);
    assert.strictEqual(g2.good, runs);
    assert.strictEqual(g2.done, true);
    assert.strictEqual(T.weekGoal([], now).good, 0);

    // obiettivo scelto dall'utente: stesse prove (85, 84, 100 nella settimana), soglia e numero diversi
    assert.deepStrictEqual(T.weekGoal(hist, now, { runs: 2, minPercent: 90 }), { runs: 3, good: 1, target: 2, minPercent: 90, done: false });
    assert.deepStrictEqual(T.weekGoal(hist, now, { runs: 1, minPercent: 90 }), { runs: 3, good: 1, target: 1, minPercent: 90, done: true });
    assert.deepStrictEqual(T.weekGoal(hist, now, { runs: 3, minPercent: 50 }), { runs: 3, good: 3, target: 3, minPercent: 50, done: true });
    assert.deepStrictEqual(T.weekGoal(hist, now, undefined), T.weekGoal(hist, now), 'senza obiettivo: quello di default');
    // valori fuori dai limiti o non interi: si usa il default per quel campo, l'altro resta
    const L = T.WEEK_GOAL_LIMITS;
    assert.ok(L.runs[0] <= T.WEEK_GOAL.runs && T.WEEK_GOAL.runs <= L.runs[1] && L.minPercent[0] <= T.WEEK_GOAL.minPercent && T.WEEK_GOAL.minPercent <= L.minPercent[1], 'il default sta nei limiti');
    [[L.runs[0], true], [L.runs[1], true], [L.runs[0] - 1, false], [L.runs[1] + 1, false], [2.5, false], ['3', false], [null, false]].forEach(([v, keep]) =>
      assert.strictEqual(T.weekGoal(hist, now, { runs: v, minPercent: 90 }).target, keep ? v : T.WEEK_GOAL.runs, 'runs ' + v));
    [[L.minPercent[0], true], [L.minPercent[1], true], [L.minPercent[0] - 1, false], [L.minPercent[1] + 1, false], [90.5, false], ['90', false]].forEach(([v, keep]) =>
      assert.strictEqual(T.weekGoal(hist, now, { runs: 2, minPercent: v }).minPercent, keep ? v : T.WEEK_GOAL.minPercent, 'minPercent ' + v));
    assert.strictEqual(T.weekGoal(hist, now, 'boh').target, T.WEEK_GOAL.runs, 'obiettivo non oggetto');
    // salvato con le impostazioni: round-trip e scarto dei valori non validi
    const L2 = T.WEEK_GOAL_LIMITS;
    assert.deepStrictEqual(T.sanitizeSettings(JSON.stringify({ goalRuns: 12, goalPercent: 90 })), { goalRuns: 12, goalPercent: 90 });
    [[L2.runs[0], true], [L2.runs[1], true], [L2.runs[0] - 1, false], [L2.runs[1] + 1, false], [2.5, false], ['4', false]].forEach(([v, keep]) =>
      assert.strictEqual('goalRuns' in T.sanitizeSettings(JSON.stringify({ goalRuns: v })), keep, 'goalRuns ' + v));
    [[L2.minPercent[0], true], [L2.minPercent[1], true], [L2.minPercent[0] - 1, false], [L2.minPercent[1] + 1, false], [85.5, false], ['85', false]].forEach(([v, keep]) =>
      assert.strictEqual('goalPercent' in T.sanitizeSettings(JSON.stringify({ goalPercent: v })), keep, 'goalPercent ' + v));
  }
}

// --- selezione di righe in una tabella (clic, Ctrl, Maiusc, trascinamento): T.pickRows e T.pickDrag
{
  const S = (rows, anchor) => ({ rows, anchor });
  const none = T.pickRows(undefined, 0); // stato assente = nessuna selezione
  assert.deepStrictEqual(none, S([0], 0));
  // clic semplice: solo quella riga; un secondo clic sull'unica riga selezionata la toglie
  assert.deepStrictEqual(T.pickRows(S([1, 3], 3), 2), S([2], 2));
  assert.deepStrictEqual(T.pickRows(S([2], 2), 2), S([], 2));
  assert.deepStrictEqual(T.pickRows(S([1, 2], 2), 2), S([2], 2), 'con più righe il clic semplice tiene solo quella');
  // Ctrl (o Cmd): aggiunge o toglie la riga, le altre restano; l'ancora diventa la riga cliccata
  assert.deepStrictEqual(T.pickRows(S([0], 0), 3, { ctrl: true }), S([0, 3], 3));
  assert.deepStrictEqual(T.pickRows(S([0, 3], 3), 0, { ctrl: true }), S([3], 0));
  assert.deepStrictEqual(T.pickRows(S([5, 1], 1), 3, { ctrl: true }).rows, [1, 3, 5], 'righe sempre ordinate');
  // Maiusc: intervallo dall'ancora alla riga (anche all'indietro), l'ancora non si sposta
  assert.deepStrictEqual(T.pickRows(S([1], 1), 4, { shift: true }), S([1, 2, 3, 4], 1));
  assert.deepStrictEqual(T.pickRows(S([4], 4), 1, { shift: true }), S([1, 2, 3, 4], 4));
  assert.deepStrictEqual(T.pickRows(S([1, 2, 3], 1), 2, { shift: true }), S([1, 2], 1), 'Maiusc sostituisce la selezione di prima');
  assert.deepStrictEqual(T.pickRows(undefined, 2, { shift: true }), S([2], 2), 'senza ancora Maiusc vale come clic');
  assert.deepStrictEqual(T.pickRows(S([0, 6], 6), 3, { shift: true, ctrl: true }), S([0, 3, 4, 5, 6], 6), 'Ctrl+Maiusc aggiunge l\'intervallo');
  // trascinamento: dall'ancora alla riga sotto il mouse, sopra la selezione di partenza (vuota senza Ctrl)
  assert.deepStrictEqual(T.pickDrag([], 2, 5), [2, 3, 4, 5]);
  assert.deepStrictEqual(T.pickDrag([], 5, 2), [2, 3, 4, 5]);
  assert.deepStrictEqual(T.pickDrag([0, 7], 3, 4), [0, 3, 4, 7]);
  assert.deepStrictEqual(T.pickDrag([3], 3, 3), [3]);
  // indici fuori dalla tabella (n righe) si scartano
  assert.deepStrictEqual(T.pickRows(S([0], 0), 9, { shift: true, max: 4 }), S([0], 0), 'riga fuori tabella: nessun cambiamento');
  assert.deepStrictEqual(T.pickDrag([], 2, 9, 4), [2, 3]);
  // dopo un nuovo calcolo le righe si ritrovano per chiave (battito e altezze), non per posizione
  assert.deepStrictEqual(T.pickKeepKeys(['1|60', '2.5|62+65'], [{ beat: 2.5, midis: [62, 65] }, { beat: 0, midis: [60] }, { beat: 1, midis: [60] }]), [0, 2], 'rimappa');
  assert.strictEqual(T.pickKey({ beat: 2.5, midis: [62, 65] }), '2.5|62+65');
  assert.strictEqual(T.pickKey({ beat: 0.1 + 0.2, midis: [60] }), '0.3|60', 'battiti frazionari senza errori di arrotondamento');
}

// --- Calendario: quanto tempo si è davvero suonato (dalle prove, non dal sito aperto)
{
  const S = 1000, MIN = 60 * S;
  assert.strictEqual(T.PRACTICE_PAUSE_MS, 2 * MIN);
  // un blocco = prove con meno di PRACTICE_PAUSE_MS tra una e l'altra: ogni prova vale il tempo dalla precedente; la prima il tempo tipico (mediana) tra le prove del blocco
  {
    const t = [0, 10 * S, 20 * S, 40 * S];
    const b = T.practiceBlocks(t);
    assert.strictEqual(b.length, 1);
    assert.deepStrictEqual(b[0].shares, [10 * S, 10 * S, 10 * S, 20 * S]); // mediana di 10, 10, 20 = 10
    assert.strictEqual(b[0].ms, 50 * S);
    assert.deepStrictEqual([b[0].first, b[0].last], [0, 3]);
    assert.deepStrictEqual(T.practiceShares(t), [10 * S, 10 * S, 10 * S, 20 * S]);
  }
  // una pausa lunga chiude il blocco: non conta come pratica (120 s esatti ancora sì)
  {
    const t = [0, 10 * S, 10 * S + 120 * S, 10 * S + 120 * S + 130 * S, 10 * S + 120 * S + 130 * S + 6 * S];
    const b = T.practiceBlocks(t);
    assert.strictEqual(b.length, 2);
    assert.deepStrictEqual(b[0].shares, [10 * S, 10 * S, 120 * S]);
    assert.deepStrictEqual(b[1].shares, [6 * S, 6 * S]);
    assert.deepStrictEqual([b[1].first, b[1].last], [3, 4]);
  }
  // una prova da sola: tempo di una prova breve
  assert.deepStrictEqual(T.practiceShares([5 * S]), [T.PRACTICE_SINGLE_MS]);
  assert.deepStrictEqual(T.practiceShares([]), []);
  // ordine qualunque in ingresso: lavora sulle date; valori non validi ignorati con quota 0
  assert.deepStrictEqual(T.practiceShares([20 * S, 0, 10 * S]), [10 * S, 10 * S, 10 * S]);
  assert.deepStrictEqual(T.practiceShares([0, NaN, 10 * S]), [10 * S, 0, 10 * S]);
  // somma delle quote = durata dei blocchi
  {
    const t = [0, 7 * S, 50 * S, 400 * S, 405 * S, 407 * S];
    assert.strictEqual(T.practiceShares(t).reduce((a, b) => a + b, 0), T.practiceBlocks(t).reduce((a, b) => a + b.ms, 0));
  }

  // durata scritta
  assert.strictEqual(T.formatDuration(0), '0 min');
  assert.strictEqual(T.formatDuration(20 * S), '< 1 min');
  assert.strictEqual(T.formatDuration(MIN), '1 min');
  assert.strictEqual(T.formatDuration(44 * MIN + 29 * S), '44 min');
  assert.strictEqual(T.formatDuration(44 * MIN + 30 * S), '45 min');
  assert.strictEqual(T.formatDuration(60 * MIN), '1 h');
  assert.strictEqual(T.formatDuration(88 * MIN), '1 h 28 min');
  assert.strictEqual(T.formatDuration(59 * MIN + 40 * S), '1 h');
  assert.strictEqual(T.formatDuration(NaN), '0 min');

  // intensità del giorno (0 = niente)
  assert.deepStrictEqual([0, 1, 9 * MIN, 10 * MIN, 29 * MIN, 30 * MIN, 59 * MIN, 60 * MIN, 5 * 60 * MIN].map(T.practiceLevel), [0, 1, 1, 2, 2, 3, 3, 4, 4]);

  // totali per giorno (ora locale) da [{at: ISO, ms}]
  const iso = (y, m, d, h = 12, mi = 0) => new Date(y, m, d, h, mi).toISOString();
  const tot = T.dayTotals([{ at: iso(2026, 11, 6, 13, 0), ms: 10 * S }, { at: iso(2026, 11, 6, 15, 0), ms: 20 * S }, { at: iso(2026, 11, 5), ms: 5 * S }, { at: 'boh', ms: 9 }]);
  assert.deepStrictEqual(tot, { '2026-12-06': 30 * S, '2026-12-05': 5 * S });

  // mese: settimane da lunedì, giorni fuori mese segnati; dicembre 2026 inizia di martedì e ha 31 giorni
  {
    const m = T.calendarMonth(2026, 11, { '2026-12-06': 88 * MIN, '2026-11-30': 3 * MIN });
    assert.strictEqual(m.weeks.length, 5);
    m.weeks.forEach((w) => assert.strictEqual(w.length, 7));
    const flat = m.weeks.flat();
    assert.strictEqual(flat[0].date, '2026-11-30');
    assert.strictEqual(flat[0].inMonth, false);
    assert.strictEqual(flat[1].date, '2026-12-01');
    assert.strictEqual(flat[1].inMonth, true);
    assert.strictEqual(flat.filter((d) => d.inMonth).length, 31);
    const d6 = flat.find((d) => d.date === '2026-12-06');
    assert.deepStrictEqual([d6.day, d6.ms, d6.level], [6, 88 * MIN, 4]);
    assert.strictEqual(flat.find((d) => d.date === '2026-11-30').ms, 3 * MIN); // anche fuori mese il dato c'è
    assert.strictEqual(flat.find((d) => d.date === '2026-12-07').ms, 0);
    assert.strictEqual(flat[flat.length - 1].date, '2027-01-03');
    assert.strictEqual(m.title, 'dicembre 2026');
    // febbraio 2027 (28 giorni, inizia di lunedì): 4 settimane
    assert.strictEqual(T.calendarMonth(2027, 1, {}).weeks.length, 4);
    // un mese che lo scavalla a sei settimane: maggio 2027 inizia di sabato
    assert.strictEqual(T.calendarMonth(2027, 4, {}).weeks.length, 6);
  }

  // riepilogo del mese: solo i giorni di quel mese
  {
    const s = T.calendarStats({ '2026-12-06': 88 * MIN, '2026-12-05': 32 * MIN, '2026-11-30': 99 * MIN, '2027-01-01': 7 * MIN }, 2026, 11);
    assert.deepStrictEqual([s.ms, s.days, s.avgMs], [120 * MIN, 2, 60 * MIN]);
    assert.deepStrictEqual(s.best, { date: '2026-12-06', ms: 88 * MIN });
    assert.deepStrictEqual(T.calendarStats({}, 2026, 11), { ms: 0, days: 0, avgMs: 0, best: null });
  }
}

// --- tasso pesato nel tempo (weightedRate): tutte le prove contano, le recenti di più (dimezza ogni T.DECAY_HALF_LIFE prove della nota)
{
  const run = (k, bad) => T.cleanRunDetail({ score: 'W', mode: 'wait', percent: 50, stars: 1, bpm: null, at: new Date(Date.UTC(2026, 0, 1, 10, k)).toISOString(), fromBeat: 0, beatsPerBar: 2, settings: {}, events: [], log: [],
    notes: [{ i: 0, beat: 0, midis: [60], status: bad ? 'late' : 'ok', offsetMs: bad ? 90 : 2, wrong: [] }] });
  const rate = (pattern) => T.noteStats(pattern.map((b, k) => run(k, b)), 'W', 'wait').notes[0];
  const always = rate(Array(40).fill(1)), never = rate(Array(40).fill(0));
  assert.ok(Math.abs(always.weightedRate - 1) < 1e-9 && never.weightedRate === 0);
  // 40 prove sbagliate e poi 5 giuste: nelle ultime 5 non c'è nessun errore, ma lo storico pesa ancora
  const healed = rate([...Array(40).fill(1), ...Array(5).fill(0)]);
  assert.strictEqual(healed.recentRate, 0);
  const d = Math.pow(0.5, 1 / T.DECAY_HALF_LIFE), expect = (Math.pow(d, 5) - Math.pow(d, 45)) / (1 - Math.pow(d, 45));
  assert.ok(Math.abs(healed.weightedRate - expect) < 1e-9, `atteso ${expect}, trovato ${healed.weightedRate}`);
  assert.ok(healed.weightedRate > 0.5);
  // l'inverso: 40 giuste e 5 sbagliate pesano meno di metà (non basta una serie per cancellare mesi buoni), ma più di 40+5 sbagliate lontane
  const slipped = rate([...Array(40).fill(0), ...Array(5).fill(1)]);
  assert.strictEqual(slipped.recentRate, 1);
  assert.ok(slipped.weightedRate > 0.1 && slipped.weightedRate < 0.3);
  // a metà vita una prova pesa la metà
  assert.ok(Math.abs(Math.pow(d, T.DECAY_HALF_LIFE) - 0.5) < 1e-9);
}

// --- filtri delle colonne dell'elenco «Prove»: testo contenuto (senza maiuscole né accenti) o confronto numerico («>80», «<=60 %»)
{
  const m = T.columnMatch;
  assert.ok(m('qualunque cosa', ''), 'filtro vuoto: tutto passa');
  assert.ok(m('qualunque cosa', '   '));
  assert.ok(m('Dinah · mano sinistra', 'DINAH'));
  assert.ok(m('Dinah · mano sinistra', 'sinistra'));
  assert.ok(!m('Dinah · mano sinistra', 'destra'));
  assert.ok(m('Perché così', 'perche cosi'), 'senza accenti');
  assert.ok(m('a tempo 60 (parziale)', 'parziale'));
  assert.ok(m('6 dic 2026, 15:12', 'dic'));
  // numerico: il primo numero seguito da % nel testo (o il primo numero) del campo
  assert.ok(m('★★☆ 85%', '>80'));
  assert.ok(m('★★☆ 85%', '>=85'));
  assert.ok(!m('★★☆ 85%', '>85'));
  assert.ok(m('★☆☆ 40%', '< 50 %'));
  assert.ok(!m('★☆☆ 40%', '<=30'));
  assert.ok(m('scartata (fermata o ricominciata) · 4 note · 25%', '<30'), 'conta la percentuale, non il numero di note');
  assert.ok(!m('a tempo 60', '>80'), 'senza percentuale non c\'è nulla da confrontare');
  assert.ok(m('85%', '85'), 'solo un numero: testo contenuto');
}

// --- registro delle letture dentro i progressi (vedi trainer/lettura.js): si salva, si unisce senza doppioni e sopravvive a addRun e removeRun
{
  const rd = (i, o = {}) => ({ at: new Date(Date.UTC(2026, 11, 1, 10, i)).toISOString(), clef: 'both', range: 'staff', acc: false, done: 16, complete: true, percent: 90, avgMs: 5000 - i, totalMs: 80000, mistakes: 1, octaveErrors: 0, slowest: [], confusions: [], per: [], ...o });
  let p = T.addReading(T.emptyProgress(), rd(1));
  assert.deepStrictEqual(p.reading, [rd(1)]);
  assert.deepStrictEqual(T.emptyProgress().reading, [], 'addReading non modifica l\'originale');
  assert.throws(() => T.addReading(T.emptyProgress(), { at: 'no' }), /non valida/);
  const run = { score: 'Scala di C', mode: 'timed', percent: 80, stars: 1, bpm: 60, at: '2026-12-04T10:00:00.000Z' };
  assert.deepStrictEqual(T.addRun(p, run).progress.reading, [rd(1)], 'addRun tiene le letture');
  assert.deepStrictEqual(T.removeRun(T.addRun(p, run).progress, T.runId(run)).reading, [rd(1)], 'removeRun tiene le letture');
  const a = T.addReading(T.addReading(T.emptyProgress(), rd(1)), rd(3)), b = T.addReading(T.addReading(T.emptyProgress(), rd(2)), rd(3));
  const m = T.mergeProgress(a, b);
  assert.deepStrictEqual(m.reading.map((x) => x.at), [rd(1), rd(2), rd(3)].map((x) => x.at), 'unione senza doppioni, per data');
  assert.deepStrictEqual(T.mergeProgress(b, a), m); assert.deepStrictEqual(T.mergeProgress(m, m), m);
  assert.deepStrictEqual(T.sanitizeProgress({ version: 1, records: {}, history: [], reading: [rd(1), { at: 'rotta' }, null, rd(1)] }).reading, [rd(1)], 'scarta le voci rotte e i doppioni');
  assert.deepStrictEqual(T.sanitizeProgress({ version: 1, records: {}, history: [] }).reading, [], 'dati vecchi senza il campo');
  let big = T.emptyProgress();
  const many = Array.from({ length: T.READ_MAX + 5 }, (_, i) => rd(i % 60, { at: new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString() }));
  big = T.sanitizeProgress({ version: 1, records: {}, history: [], reading: many });
  assert.strictEqual(big.reading.length, T.READ_MAX); assert.strictEqual(big.reading[big.reading.length - 1].at, many[many.length - 1].at, 'restano le più recenti');
}

// --- eliminare una lettura: lapide in readingDeleted (per `at`), come per le prove, perché l'unione per somma non la riporti indietro
{
  const rd = (i, o = {}) => ({ at: new Date(Date.UTC(2026, 11, 1, 10, i)).toISOString(), clef: 'both', range: 'staff', acc: false, done: 16, complete: true, percent: 90, avgMs: 5000 - i, totalMs: 80000, mistakes: 1, octaveErrors: 0, slowest: [], confusions: [], per: [], ...o });
  const full = [1, 2, 3].reduce((p, i) => T.addReading(p, rd(i)), T.emptyProgress());
  const p = T.removeReading(full, rd(2).at);
  assert.deepStrictEqual(p.reading.map((x) => x.at), [rd(1).at, rd(3).at], 'la lettura esce dal registro');
  assert.deepStrictEqual(p.readingDeleted, [rd(2).at], 'e lascia la lapide');
  assert.strictEqual(full.reading.length, 3, 'l\'originale non cambia');
  assert.deepStrictEqual(T.removeReading(p, rd(2).at), p, 'ripetuta non cambia nulla');
  assert.deepStrictEqual(T.removeReading(full, rd(9).at).reading, full.reading, 'una data mai vista lascia solo la lapide');
  assert.throws(() => T.removeReading(full, 'no'), /non valida/);
  const old = T.mergeProgress(full, T.emptyProgress());
  assert.deepStrictEqual(T.mergeProgress(p, old).reading.map((x) => x.at), [rd(1).at, rd(3).at], 'una copia vecchia non la riporta indietro');
  assert.deepStrictEqual(T.mergeProgress(old, p), T.mergeProgress(p, old), 'unione indipendente dall\'ordine');
  assert.deepStrictEqual(T.mergeProgress(p, p), p, 'idempotente');
  assert.deepStrictEqual(T.sanitizeProgress({ version: 1, records: {}, history: [], reading: [rd(1), rd(2)], readingDeleted: [rd(2).at] }).reading.map((x) => x.at), [rd(1).at], 'anche chi legge dati con lapide e voce insieme');
  assert.deepStrictEqual(T.sanitizeProgress({ version: 1, records: {}, history: [], readingDeleted: [rd(2).at, 'no', 5, null, rd(2).at] }).readingDeleted, [rd(2).at], 'lapidi non valide e doppie scartate');
  assert.deepStrictEqual(T.sanitizeProgress({ version: 1, records: {}, history: [] }).readingDeleted, [], 'dati vecchi senza il campo');
  const run = { score: 'Scala di C', mode: 'timed', percent: 80, stars: 1, bpm: 60, at: '2026-12-04T10:00:00.000Z' };
  assert.deepStrictEqual(T.addRun(p, run).progress.readingDeleted, [rd(2).at], 'addRun tiene le lapidi');
  assert.deepStrictEqual(T.removeRun(p, T.runId(run)).readingDeleted, [rd(2).at], 'removeRun tiene le lapidi');
  assert.deepStrictEqual(T.addReading(p, rd(4)).readingDeleted, [rd(2).at], 'addReading tiene le lapidi');
  const gone = Array.from({ length: T.READ_DELETED_MAX + 5 }, (_, i) => new Date(Date.UTC(2025, 0, 1, 0, i)).toISOString());
  const cut = T.sanitizeProgress({ version: 1, records: {}, history: [], readingDeleted: gone }).readingDeleted;
  assert.strictEqual(cut.length, T.READ_DELETED_MAX); assert.strictEqual(cut[cut.length - 1], gone[gone.length - 1], 'restano le più recenti');
}
