// Test di trainer/lettura.js (parte di trainer.js). Esegui tutto con: node test.js
const assert = require('assert');
const T = require('../trainer.js');

// rng deterministico: sequenza ciclica di valori in [0, 1)
const seq = (...v) => { let i = 0; return () => v[i++ % v.length]; };
const STEP = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
const midiOf = (n) => 12 * (n.octave + 1) + STEP[n.letter] + (n.acc === '#' ? 1 : n.acc === 'b' ? -1 : 0);
const lcg = (s) => () => (s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296;

// --- readingNotes: note da leggere
{
  for (const clef of ['treble', 'bass']) for (const range of ['staff', 'wide']) {
    const [lo, hi] = T.READ_RANGES[range][clef];
    const ns = T.readingNotes({ clef, count: 200, accidentals: false, range, rng: lcg(7) });
    assert.strictEqual(ns.length, 200);
    ns.forEach((n, i) => {
      assert.strictEqual(n.clef, clef);
      assert.strictEqual(n.acc, '', 'senza alterazioni solo note naturali');
      assert.ok(n.midi >= lo && n.midi <= hi, `${clef}/${range}: ${n.midi} fuori da ${lo}-${hi}`);
      assert.strictEqual(n.midi, midiOf(n), 'il midi è quello del nome');
      assert.strictEqual(n.key, `${n.letter}/${n.octave}`, 'chiave per VexFlow');
      if (i) assert.notStrictEqual(n.midi, ns[i - 1].midi, 'mai la stessa nota due volte di seguito');
    });
    const seen = new Set(ns.map((n) => n.midi));
    assert.ok(seen.size >= 8, 'in 200 note se ne vedono molte diverse');
  }
  assert.deepStrictEqual(T.readingNotes({ clef: 'treble', count: 12, accidentals: true, range: 'wide', rng: lcg(3) }).map((n) => n.midi),
    T.readingNotes({ clef: 'treble', count: 12, accidentals: true, range: 'wide', rng: lcg(3) }).map((n) => n.midi), 'stesso rng, stesse note');

  // con le alterazioni: diesis e bemolli compaiono, mai E#/B#/Cb/Fb, il midi tiene conto dell'alterazione, la chiave di VexFlow la porta
  const al = T.readingNotes({ clef: 'both', count: 600, accidentals: true, range: 'wide', rng: lcg(11) });
  assert.ok(al.some((n) => n.acc === '#') && al.some((n) => n.acc === 'b') && al.some((n) => n.acc === ''));
  al.forEach((n) => {
    assert.ok(!(n.acc === '#' && 'eb'.includes(n.letter)), 'niente E# né B#');
    assert.ok(!(n.acc === 'b' && 'cf'.includes(n.letter)), 'niente Cb né Fb');
    assert.strictEqual(n.midi, midiOf(n));
    assert.strictEqual(n.key, `${n.letter}${n.acc}/${n.octave}`);
    const [lo, hi] = T.READ_RANGES.wide[n.clef];
    assert.ok(n.midi >= lo - 1 && n.midi <= hi + 1);
  });

  // «both»: le chiavi si alternano a righe da `perRow` note (ogni rigo ha una sola chiave)
  const both = T.readingNotes({ clef: 'both', count: 24, accidentals: false, range: 'staff', perRow: 8, rng: lcg(5) });
  assert.deepStrictEqual([0, 1, 2].map((r) => new Set(both.slice(r * 8, r * 8 + 8).map((n) => n.clef)).size), [1, 1, 1]);
  assert.deepStrictEqual([0, 1, 2].map((r) => both[r * 8].clef), ['treble', 'bass', 'treble']);
  assert.throws(() => T.readingNotes({ clef: 'alto', count: 4, range: 'staff' }), /chiave/);
  assert.throws(() => T.readingNotes({ clef: 'treble', count: 4, range: 'enorme' }), /estensione/);
}

// --- readingAnswerOk: la pianola vuole l'ottava giusta, la tastiera del PC solo il nome
{
  const n = { midi: 61, letter: 'c', acc: '#', octave: 4 };
  assert.ok(T.readingAnswerOk(n, { midi: 61 }));
  assert.ok(!T.readingAnswerOk(n, { midi: 73 }), 'pianola: un\'ottava sopra è sbagliata');
  assert.ok(!T.readingAnswerOk(n, { midi: 62 }));
  assert.ok(T.readingAnswerOk(n, { pc: 1 }), 'tastiera: basta il nome (C#)');
  assert.ok(T.readingAnswerOk({ midi: 62, letter: 'e', acc: 'b', octave: 4 }, { pc: 2 }), 'Eb e D# sono lo stesso tasto');
  assert.ok(!T.readingAnswerOk(n, { pc: 0 }));
}

// --- readingKey: lettere digitate (non la mappa «pianoforte» del PC)
{
  const k = (key, shift = false, pending = '') => T.readingKey(key, shift, pending);
  const pcs = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
  for (const [l, pc] of Object.entries(pcs)) {
    assert.deepStrictEqual(k(l), { type: 'note', pc, text: l.toUpperCase() }, 'lettera minuscola = naturale');
    assert.deepStrictEqual(k(l.toUpperCase(), true), { type: 'note', pc: (pc + 1) % 12, text: l.toUpperCase() + '#' }, 'Maiusc + lettera = diesis');
    assert.deepStrictEqual(k(l.toUpperCase()), { type: 'note', pc, text: l.toUpperCase() }, 'maiuscola senza Maiusc (blocco maiuscole) = naturale');
    assert.deepStrictEqual(k(l, true), { type: 'note', pc: (pc + 1) % 12, text: l.toUpperCase() + '#' }, 'Maiusc + blocco maiuscole: la lettera arriva minuscola, ma è sempre diesis');
  }
  assert.deepStrictEqual(k('#'), { type: 'acc', acc: '#' });
  assert.deepStrictEqual(k('+'), { type: 'acc', acc: '#' });
  assert.deepStrictEqual(k('-'), { type: 'acc', acc: 'b' });
  assert.deepStrictEqual(k('e', false, 'b'), { type: 'note', pc: 3, text: 'Eb' }, 'prima il bemolle, poi la lettera');
  assert.deepStrictEqual(k('f', false, '#'), { type: 'note', pc: 6, text: 'F#' });
  assert.deepStrictEqual(k('c', true, 'b'), { type: 'note', pc: 11, text: 'Cb' }, 'il prefisso vince su Maiusc: Cb = B');
  assert.deepStrictEqual(k('a', false, 'b'), { type: 'note', pc: 8, text: 'Ab' });
  assert.deepStrictEqual(k('c', false, '#'), { type: 'note', pc: 1, text: 'C#' });
  for (const x of ['h', 'w', '1', 'Enter', ' ', 'Shift', 'Escape', 'ArrowLeft']) assert.strictEqual(k(x), null, `«${x}» non è una nota`);
}

// --- ReadSession: «Aspetta la nota giusta»
{
  const notes = [
    { clef: 'treble', letter: 'c', acc: '', octave: 4, midi: 60, key: 'c/4' },
    { clef: 'treble', letter: 'd', acc: '', octave: 4, midi: 62, key: 'd/4' },
    { clef: 'treble', letter: 'e', acc: '', octave: 4, midi: 64, key: 'e/4' },
    { clef: 'treble', letter: 'f', acc: '', octave: 4, midi: 65, key: 'f/4' },
  ];
  const s = new T.ReadSession(notes, 1000);
  assert.strictEqual(s.index, 0);
  assert.strictEqual(s.finished, false);
  assert.deepStrictEqual(s.press({ pc: 0 }, 1500), { type: 'ok', index: 0, ms: 500 });
  assert.strictEqual(s.index, 1);
  const w = s.press({ pc: 5 }, 1800);
  assert.deepStrictEqual(w, { type: 'wrong', index: 1, expectedPc: 2, givenPc: 5 });
  assert.strictEqual(s.index, 1, 'sbagliata: la nota resta quella');
  assert.strictEqual(s.press({ midi: 74 }, 1900).type, 'wrong', 'pianola: ottava sbagliata');
  assert.deepStrictEqual(s.press({ midi: 62 }, 2600), { type: 'ok', index: 1, ms: 1100 }, 'i ms contano dal momento in cui la nota è diventata quella corrente, errori compresi');
  assert.deepStrictEqual(s.results.map((r) => r.status), ['ok', 'wrong', 'pending', 'pending'], 'una nota trovata dopo un errore resta segnata come sbagliata');
  assert.deepStrictEqual(s.results[1].wrongs, [5, 2], 'si ricordano i tasti sbagliati (nome)');
  s.press({ pc: 4 }, 3000);
  assert.strictEqual(s.press({ pc: 5 }, 3300).type, 'ok');
  assert.strictEqual(s.finished, true);
  assert.deepStrictEqual(s.press({ pc: 0 }, 4000), { type: 'ignored' }, 'a prova finita non succede più niente');
  const m = s.summary();
  assert.strictEqual(m.total, 4);
  assert.strictEqual(m.firstTry, 3);
  assert.strictEqual(m.percent, 75);
  assert.strictEqual(m.mistakes, 2);
  assert.strictEqual(m.totalMs, 2300, 'dall\'inizio all\'ultima nota giusta');
  assert.strictEqual(m.avgMs, Math.round((500 + 1100 + 400 + 300) / 4));
  assert.deepStrictEqual(m.confusions, [{ expected: 'D', given: 'F', n: 1 }], 'le confusioni: cosa serviva e cosa è stato premuto (l\'ottava sbagliata non è una confusione di nome)');
  assert.strictEqual(m.octaveErrors, 1, 'ottave sbagliate sulla pianola, contate a parte');
  assert.deepStrictEqual(m.slowest.map((x) => x.index), [1, 0, 2], 'le tre più lente, dalla più lenta (1100, 500, 400 ms)');
  assert.deepStrictEqual(m.slowest.map((x) => x.ms), [1100, 500, 400]);
}

// --- ReadSession: riepilogo di una prova perfetta, e prova interrotta
{
  const mk = (l, m) => ({ clef: 'bass', letter: l, acc: '', octave: 3, midi: m, key: `${l}/3` });
  const s = new T.ReadSession([mk('c', 48), mk('d', 50)], 0);
  s.press({ pc: 0 }, 400); s.press({ pc: 2 }, 900);
  const m = s.summary();
  assert.strictEqual(m.percent, 100);
  assert.strictEqual(m.mistakes, 0);
  assert.deepStrictEqual(m.confusions, []);
  const half = new T.ReadSession([mk('c', 48), mk('d', 50), mk('e', 52)], 0);
  half.press({ pc: 0 }, 300);
  const h = half.summary();
  assert.strictEqual(h.done, 1);
  assert.strictEqual(h.total, 3);
  assert.strictEqual(h.percent, 100, 'la percentuale è sulle note fatte');
  assert.strictEqual(half.finished, false);
  assert.strictEqual(new T.ReadSession([mk('c', 48)], 0).summary().percent, 0, 'senza note fatte, 0');
  assert.throws(() => new T.ReadSession([], 0), /almeno una nota/);
}

// --- Etichette per i messaggi
{
  assert.strictEqual(T.readingLabel({ letter: 'c', acc: '#', octave: 4 }), 'C#4 (Do#4)');
  assert.strictEqual(T.readingLabel({ letter: 'b', acc: 'b', octave: 3 }), 'Bb3 (Sib3)');
  assert.strictEqual(T.readingLabel({ letter: 'g', acc: '', octave: 5 }), 'G5 (Sol5)');
}

// --- Registro delle letture: una voce per prova (data, impostazioni, tempi, errori), per vedere la velocità nel tempo
{
  const mkN = (l, m, o = 4) => ({ clef: 'treble', letter: l, acc: '', octave: o, midi: m, key: `${l}/${o}` });
  const notes = [mkN('b', 71), mkN('e', 76, 5), mkN('d', 74, 5), mkN('c', 72, 5)];
  const s = new T.ReadSession(notes, 0);
  s.press({ pc: 4 }, 500); s.press({ pc: 11 }, 11000); s.press({ pc: 4 }, 11500); s.press({ pc: 2 }, 12000); s.press({ pc: 0 }, 13000);
  const sum = s.summary(), opts = { clef: 'both', range: 'staff', accidentals: false }, at = '2026-12-06T10:00:00.000Z';
  const r = T.readRun({ summary: sum, notes, opts, complete: true, at, results: s.results });
  assert.deepStrictEqual(Object.keys(r).sort(), ['acc', 'at', 'avgMs', 'clef', 'complete', 'confusions', 'done', 'mistakes', 'octaveErrors', 'per', 'percent', 'range', 'slowest', 'totalMs']);
  assert.strictEqual(r.at, at);
  assert.strictEqual(r.clef, 'both'); assert.strictEqual(r.range, 'staff'); assert.strictEqual(r.acc, false); assert.strictEqual(r.complete, true);
  assert.strictEqual(r.done, sum.done); assert.strictEqual(r.avgMs, sum.avgMs); assert.strictEqual(r.totalMs, Math.round(sum.totalMs));
  assert.strictEqual(r.percent, sum.percent); assert.strictEqual(r.mistakes, sum.mistakes);
  const bad = (f) => { const x = JSON.parse(JSON.stringify(r)); f(x); return T.cleanReadRun(x); }, bad0 = bad;
  assert.deepStrictEqual(r.slowest[0], { note: T.readingLabel(notes[sum.slowest[0].index]), ms: Math.round(sum.slowest[0].ms) }, 'la più lenta con il suo nome');
  assert.deepStrictEqual(r.confusions, sum.confusions.map((c) => ({ expected: c.expected, given: c.given, n: c.n })));
  assert.deepStrictEqual(T.cleanReadRun(JSON.parse(JSON.stringify(r))), r, 'una voce valida passa invariata');
  assert.deepStrictEqual(r.per.map((x) => x[0]), notes.map((n) => n.midi));
  assert.deepStrictEqual(r.per.map((x) => x[2]), notes.map((_, i) => s.results[i].wrongs.length));
  assert.deepStrictEqual(r.per.map((x) => x[1]), notes.map((_, i) => Math.round(s.results[i].ms)));
  assert.strictEqual(bad0((x) => { x.per = [[71, 'x', 0], [72, 900, 0], [300, 1, 0], [60, 5, -1]]; }).per.length, 1, 'terne rotte scartate');
  assert.strictEqual(bad0((x) => { delete x.per; }).per.length, 0, 'voci senza per (non servono per l\'andamento)');
  const half = new T.ReadSession(notes, 0); half.press({ pc: 11 }, 400);
  assert.strictEqual(T.readRun({ summary: half.summary(), notes, opts, complete: false, at, results: half.results }), null, `sotto ${T.READ_MIN_DONE} note fatte non si registra`);
  assert.strictEqual(T.READ_MIN_DONE >= 2, true);
  // voci rotte

  assert.strictEqual(bad((x) => { x.at = 'ieri'; }), null);
  assert.strictEqual(bad((x) => { x.clef = 'alto'; }), null);
  assert.strictEqual(bad((x) => { x.range = 'x'; }), null);
  assert.strictEqual(bad((x) => { x.done = 0; }), null);
  assert.strictEqual(bad((x) => { x.avgMs = -5; }), null);
  assert.strictEqual(bad((x) => { x.percent = 101; }), null);
  assert.strictEqual(bad((x) => { x.acc = 'si'; }), null);
  assert.strictEqual(T.cleanReadRun(null), null);
  assert.strictEqual(bad((x) => { x.slowest = [{ note: 'A', ms: 'x' }, { note: 'B4', ms: 900 }]; }).slowest.length, 1, 'le righe rotte si scartano una a una');
  assert.strictEqual(bad((x) => { x.confusions = 'no'; }).confusions.length, 0);
  assert.strictEqual(bad((x) => { x.slowest = Array.from({ length: 20 }, () => ({ note: 'C4', ms: 1 })); }).slowest.length, 3);
}

// --- Andamento: ultime prove contro le precedenti (stesse impostazioni)
{
  const mkR = (i, avgMs, o = {}) => ({ at: new Date(Date.UTC(2026, 11, 1 + i)).toISOString(), clef: 'both', range: 'staff', acc: false, done: 16, complete: true, percent: 90, avgMs, totalMs: avgMs * 16, mistakes: 1, octaveErrors: 0, slowest: [], confusions: [], ...o });
  const same = { clef: 'both', range: 'staff', accidentals: false };
  assert.strictEqual(T.readingTrend([], same), null, 'senza prove niente');
  assert.strictEqual(T.readingTrend([mkR(0, 5000)], same).before, null, 'una sola prova: nessun confronto');
  const list = [8000, 7000, 6500, 6000, 5500, 5000, 4500, 4000, 3500, 3000].map((ms, i) => mkR(i, ms));
  const t = T.readingTrend(list, same);
  assert.strictEqual(t.recent.n, 5); assert.strictEqual(t.before.n, 5);
  assert.strictEqual(t.recent.avgMs, (4500 + 4000 + 3500 + 3000 + 5000) / 5, 'media delle ultime 5');
  assert.strictEqual(t.before.avgMs, (8000 + 7000 + 6500 + 6000 + 5500) / 5);
  assert.ok(Math.abs(t.change - (t.recent.avgMs - t.before.avgMs) / t.before.avgMs) < 1e-12);
  assert.ok(t.change < 0, 'più veloce = negativo');
  const mixed = [...list.slice(0, 3), mkR(3, 100, { clef: 'treble' }), ...list.slice(3)];
  assert.deepStrictEqual(T.readingTrend(mixed, same), t, 'le prove con altre impostazioni non contano');
  assert.strictEqual(T.readingTrend(mixed, null).recent.n, 5, 'senza filtro contano tutte');
  const shuffled = [...list].reverse();
  assert.deepStrictEqual(T.readingTrend(shuffled, same), t, 'ordinate per data, non per posizione');
  assert.strictEqual(T.readingTrend(list.slice(0, 3), same).recent.n, 2, 'con 3 prove: l\'ultime 2 contro la prima');
}

// --- readingSeries: punti del grafico dell'andamento (una lettura per punto)
{
  const mkR = (i, avgMs, o = {}) => ({ at: new Date(Date.UTC(2026, 11, 1 + i)).toISOString(), clef: 'both', range: 'staff', acc: false, done: 16, complete: true, percent: 90, avgMs, totalMs: avgMs * 16, mistakes: 1, octaveErrors: 0, slowest: [], confusions: [], ...o });
  const same = { clef: 'both', range: 'staff', accidentals: false };
  assert.deepStrictEqual(T.readingSeries([], same), [], 'senza prove nessun punto');
  const list = [8000, 7000, 6000, 5000].map((ms, i) => mkR(i, ms, { percent: 60 + 10 * i }));
  const s = T.readingSeries(list, same);
  assert.deepStrictEqual(s.map((p) => [p.at, p.avgMs, p.percent]), list.map((r) => [r.at, r.avgMs, r.percent]), 'un punto per lettura: data, ms a nota, % al primo colpo');
  assert.deepStrictEqual(T.readingSeries([...list].reverse(), same), s, 'ordinate per data, non per posizione');
  const mixed = [list[0], mkR(1, 100, { clef: 'treble' }), mkR(2, 100, { range: 'wide' }), mkR(3, 100, { acc: true }), list[1]];
  assert.strictEqual(T.readingSeries(mixed, same).length, 2, 'le prove con altre impostazioni non contano');
  assert.strictEqual(T.readingSeries(mixed, null).length, 5, 'senza filtro contano tutte');
  assert.strictEqual(T.readingSeries([mkR(0, 3000, { complete: false, done: 6 })], same)[0].complete, false, 'si sa se la prova era completa');
  const many = Array.from({ length: T.READ_CHART_MAX + 20 }, (_, i) => mkR(i, 3000 + i));
  const cut = T.readingSeries(many, same);
  assert.strictEqual(cut.length, T.READ_CHART_MAX, 'al massimo READ_CHART_MAX punti');
  assert.strictEqual(cut[cut.length - 1].avgMs, many[many.length - 1].avgMs, 'restano le più recenti');
}

// --- Lettura adattiva: pesi per nota dallo storico e note scelte di conseguenza
{
  const E = (i, per, o = {}) => ({ at: new Date(Date.UTC(2026, 11, 1, 10, i)).toISOString(), clef: 'both', range: 'staff', acc: false, done: per.length, complete: true, percent: 90, avgMs: 3000, totalMs: 1, mistakes: 0, octaveErrors: 0, slowest: [], confusions: [], per, ...o });
  assert.deepStrictEqual(T.readingWeights([]), {}, 'senza storico nessun peso (tutte uguali)');
  // 60 e 62 sempre veloci e giuste; 64 lenta; 65 sbagliata; 67 vista una volta sola
  const hist = [0, 1, 2, 3, 4].map((i) => E(i, [[60, 1000, 0], [62, 1000, 0], [64, 4000, 0], [65, 1000, 1]]));
  const w = T.readingWeights(hist);
  assert.strictEqual(w[60], 1); assert.strictEqual(w[62], 1);
  assert.ok(w[64] > 1.5, 'la lenta pesa di più: ' + w[64]);
  assert.ok(w[65] > w[64], 'la sbagliata ogni volta pesa ancora di più');
  assert.ok(Object.values(w).every((v) => v >= 1 && v <= T.READ_WEIGHT_MAX), 'pesi tra 1 e il massimo');
  // le prove recenti contano di più: nota sbagliata solo all'inizio → peso basso rispetto a sbagliata di recente
  const old = T.readingWeights([E(0, [[60, 1000, 3], [62, 1000, 0]]), ...[1, 2, 3, 4, 5, 6, 7, 8].map((i) => E(i, [[60, 1000, 0], [62, 1000, 0]]))]);
  const fresh = T.readingWeights([...[0, 1, 2, 3, 4, 5, 6, 7].map((i) => E(i, [[60, 1000, 0], [62, 1000, 0]])), E(8, [[60, 1000, 3], [62, 1000, 0]])]);
  assert.ok(fresh[60] > old[60], 'l\'errore recente pesa più del vecchio');
  assert.deepStrictEqual(T.readingWeights(hist.slice().reverse()), w, 'ordinate per data');
  // note scelte: la nota pesata esce più spesso, ma anche le altre
  const lcg2 = (s) => () => (s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296;
  const count = (weights) => { const c = {}; T.readingNotes({ clef: 'treble', count: 3000, range: 'staff', rng: lcg2(11), weights }).forEach((n) => { c[n.midi] = (c[n.midi] || 0) + 1; }); return c; };
  const flat = count(undefined), heavy = count({ 67: T.READ_WEIGHT_MAX });
  assert.ok(heavy[67] > 2.5 * flat[67], `67 esce molto più spesso: ${heavy[67]} contro ${flat[67]}`);
  const others = Object.keys(heavy).filter((k) => k !== '67');
  assert.ok(others.length >= 8 && others.every((k) => heavy[k] > 0), 'le altre note escono ancora');
  const ns = T.readingNotes({ clef: 'both', count: 400, range: 'wide', accidentals: true, rng: lcg2(5), weights: { 62: 5, 50: 5 } });
  ns.forEach((n, i) => { if (i) assert.notStrictEqual(n.midi, ns[i - 1].midi); });
  assert.deepStrictEqual(T.readingNotes({ clef: 'treble', count: 20, range: 'staff', rng: lcg2(2), weights: {} }), T.readingNotes({ clef: 'treble', count: 20, range: 'staff', rng: lcg2(2) }), 'pesi vuoti = come prima');
}
