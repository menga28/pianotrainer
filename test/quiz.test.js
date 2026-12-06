// Test di trainer/quiz.js (parte di trainer.js). Esegui tutto con: node test.js
const assert = require('assert');
const T = require('../trainer.js');

const lcg = (s) => () => (s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296;
const PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const pcOfName = (n) => (PC[n[0]] + [...n.slice(1)].reduce((a, c) => a + (c === '#' ? 1 : c === 'b' ? -1 : 0), 0) + 12) % 12;

// --- quizQuestions: domande di ogni tipo con la risposta calcolata in modo indipendente
{
  const all = T.quizQuestions({ kinds: T.QUIZ_KINDS, count: 300, rng: lcg(4) });
  assert.strictEqual(all.length, 300);
  assert.deepStrictEqual([...new Set(all.map((q) => q.kind))].sort(), [...T.QUIZ_KINDS].sort(), 'tutti i tipi escono');
  all.forEach((q, i) => {
    assert.ok(typeof q.prompt === 'string' && q.prompt.length > 5 && typeof q.label === 'string' && q.label.length);
    assert.ok(q.answer.pcs.length >= 1 && q.answer.pcs.every((p) => Number.isInteger(p) && p >= 0 && p < 12));
    assert.deepStrictEqual(q.answer.pcs, [...new Set(q.answer.pcs)].sort((a, b) => a - b), 'pcs ordinati e senza doppioni');
    if (q.answer.midi !== undefined) { assert.ok(q.answer.midi >= 36 && q.answer.midi <= 96); assert.deepStrictEqual(q.answer.pcs, [q.answer.midi % 12]); }
    if (i) assert.notStrictEqual(q.prompt, all[i - 1].prompt, 'mai la stessa domanda due volte di seguito');
  });
  const of = (k) => all.filter((q) => q.kind === k);
  of('interval').forEach((q) => {
    assert.ok(q.meta.from >= 36 && q.meta.from <= 84);
    assert.strictEqual(q.answer.midi - q.meta.from, T.intervalSemitones(q.meta.number, q.meta.quality), 'la nota è a quell\'intervallo sopra');
    assert.ok(q.answer.midi !== undefined, 'a quella ottava');
  });
  of('chord').forEach((q) => {
    const type = T.CHORD_TYPES.find((c) => c.id === q.meta.type);
    assert.deepStrictEqual(q.answer.pcs, [...new Set(type.intervals.map((v) => (q.meta.root + v) % 12))].sort((a, b) => a - b));
    assert.strictEqual(q.answer.midi, undefined, 'l\'accordo vale in qualunque ottava');
    assert.ok(q.label.startsWith(T.chordRootName(q.meta.root)), 'la sigla comincia dalla tonica');
  });
  of('degree').forEach((q) => {
    const sc = T.scaleNotes(q.meta.tonic, q.meta.minor ? 'minNat' : 'maj');
    assert.deepStrictEqual(q.answer.pcs, [sc.notes[q.meta.degree - 1].pc]);
    assert.ok(q.meta.degree >= 2 && q.meta.degree <= 7);
  });
  of('key').forEach((q) => assert.ok(q.prompt.includes(String(q.meta.count)) || q.meta.count === 0 || /relativa/.test(q.prompt)));
  of('name').forEach((q) => assert.strictEqual(q.meta.midi, q.answer.midi, 'il tasto da suonare è quello del testo'));
  assert.deepStrictEqual(T.quizQuestions({ kinds: ['chord', 'interval'], count: 30, rng: lcg(8) }), T.quizQuestions({ kinds: ['chord', 'interval'], count: 30, rng: lcg(8) }), 'stesso rng, stesse domande');
  assert.ok(T.quizQuestions({ kinds: ['chord'], count: 40, rng: lcg(2) }).every((q) => q.kind === 'chord'), 'solo i tipi scelti');
  assert.throws(() => T.quizQuestions({ kinds: ['boh'], count: 3 }), /tipo/);
  assert.throws(() => T.quizQuestions({ kinds: [], count: 3 }), /tipo/);
  assert.throws(() => T.quizQuestions({ kinds: ['chord'], count: 0 }), /domande/);
}

// --- QuizSession
{
  const q1 = { kind: 'name', prompt: 'a', label: 'a', answer: { pcs: [0], midi: 60 }, meta: {} };
  const q2 = { kind: 'chord', prompt: 'b', label: 'C', answer: { pcs: [0, 4, 7] }, meta: {} };
  const q3 = { kind: 'degree', prompt: 'c', label: 'c', answer: { pcs: [2] }, meta: {} };
  const s = new T.QuizSession([q1, q2, q3], 0);
  assert.strictEqual(s.press({ midi: 72 }, 500).type, 'wrong', 'stesso nome, ottava sbagliata');
  assert.strictEqual(s.octaveErrors, 1);
  assert.strictEqual(s.press({ midi: 61 }, 800).type, 'wrong');
  assert.deepStrictEqual(s.press({ midi: 60 }, 1000), { type: 'ok', index: 0, ms: 1000 });
  assert.strictEqual(s.results[0].status, 'wrong', 'trovata dopo errori');
  assert.strictEqual(s.press({ pc: 4 }, 1500).type, 'partial', 'accordo a metà');
  assert.strictEqual(s.press({ pc: 4 }, 1600).type, 'partial', 'la stessa nota due volte non completa');
  assert.strictEqual(s.press({ pc: 1 }, 1700).type, 'wrong', 'nota fuori: ricomincia l\'accordo');
  assert.strictEqual(s.press({ pc: 0 }, 1800).type, 'partial');
  assert.strictEqual(s.press({ pc: 4 }, 1850).type, 'partial');
  assert.strictEqual(s.press({ midi: 55 }, 1900).type, 'ok', 'G3 = sol in qualunque ottava');
  assert.strictEqual(s.press({ midi: 64 }, 2000).type, 'wrong', 'dopo l\'ok l\'accordo non si ricorda: ora serve il Re');
  assert.strictEqual(s.press({ midi: 62 }, 2600).type, 'ok');
  assert.strictEqual(s.results[2].status, 'wrong');
  assert.strictEqual(s.finished, true);
  assert.strictEqual(s.press({ pc: 0 }, 3000).type, 'ignored');
  const m = s.summary();
  assert.strictEqual(m.total, 3); assert.strictEqual(m.done, 3); assert.strictEqual(m.firstTry, 0); assert.strictEqual(m.percent, 0);
  assert.strictEqual(m.mistakes, 4);
  assert.strictEqual(m.octaveErrors, 1);
  assert.deepStrictEqual(Object.keys(m.byKind).sort(), ['chord', 'degree', 'name']);
  assert.deepStrictEqual(m.byKind.name, { n: 1, firstTry: 0, avgMs: 1000 });
  assert.strictEqual(m.byKind.chord.avgMs, 900, 'tempo dalla comparsa (1000) a 1900');
  assert.strictEqual(m.hardest[0].prompt, 'a');
  assert.strictEqual(m.hardest.length, 3);
  assert.strictEqual(new T.QuizSession([q3], 0).summary().percent, 0);
  const clean = new T.QuizSession([q3, q1], 0);
  clean.press({ pc: 2 }, 700); clean.press({ midi: 60 }, 1200);
  assert.strictEqual(clean.summary().percent, 100);
  assert.deepStrictEqual(clean.summary().hardest, [], 'nessun errore: nessuna domanda difficile');
  assert.throws(() => new T.QuizSession([], 0), /almeno una/);
}

// --- Salta: la risposta si vede e la domanda conta come sbagliata
{
  const q = (a, pcs) => ({ kind: 'degree', prompt: a, label: a, answer: { pcs }, meta: {} });
  const s = new T.QuizSession([q('a', [0]), q('b', [2])], 0);
  s.press({ pc: 5 }, 100);
  assert.deepStrictEqual(s.skip(900), { type: 'skipped', index: 0, ms: 900 });
  assert.strictEqual(s.results[0].status, 'wrong'); assert.strictEqual(s.results[0].skipped, true);
  assert.strictEqual(s.index, 1);
  assert.strictEqual(s.press({ pc: 2 }, 1500).type, 'ok', 'l\'accordo a metà non passa alla domanda dopo');
  assert.strictEqual(s.finished, true);
  assert.strictEqual(s.skip(2000).type, 'ignored');
  const m = s.summary();
  assert.strictEqual(m.done, 2); assert.strictEqual(m.firstTry, 1); assert.strictEqual(m.percent, 50); assert.strictEqual(m.skipped, 1);
  assert.strictEqual(m.hardest[0].prompt, 'a');
  const c = new T.QuizSession([{ kind: 'chord', prompt: 'c', label: 'c', answer: { pcs: [0, 4, 7] }, meta: {} }, q('b', [2])], 0);
  c.press({ pc: 0 }, 10); c.skip(20);
  assert.strictEqual(c.press({ pc: 2 }, 30).type, 'ok', 'dopo Salta le note già premute non contano');
}
