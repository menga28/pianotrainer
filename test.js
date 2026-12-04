// Esegui con: node test.js   (sul mini PC: docker run --rm -v ~/pianotrainer:/app -w /app node:22-alpine node test.js)
const assert = require('assert');
const T = require('./trainer.js');

// --- nomi e parsing
assert.strictEqual(T.noteName(60), 'Do4');
assert.strictEqual(T.noteName(67), 'Sol4');
assert.strictEqual(T.noteName(61), 'Do#4');
assert.strictEqual(T.parseToken('g4/q').midi, 67);
assert.strictEqual(T.parseToken('f#4/8').midi, 66);
assert.strictEqual(T.parseToken('bb3/h').midi, 58);
assert.strictEqual(T.parseToken('c4/q.').beats, 1.5);
assert.strictEqual(T.parseToken('r/h').rest, true);
assert.throws(() => T.parseToken('c4'));
assert.throws(() => T.parseToken('h4/q'));

const SRC = 'g4/q e4/8 c4/8 | g4/8 g4/8 e4/8 c4/8 | g4/q c4/q | c4/8 c4/8 c4/q';
const measures = T.parseExercise(SRC);
assert.strictEqual(measures.length, 4);
const targets = T.targetsOf(measures);
assert.strictEqual(targets.length, 12);
assert.deepStrictEqual(targets.map((t) => t.beat), [0, 1, 1.5, 2, 2.5, 3, 3.5, 4, 5, 6, 6.5, 7]);
assert.strictEqual(T.targetsOf(T.parseExercise('c4/q r/q | d4/h')).length, 2);

// --- modalità aspetta
{
  const s = new T.WaitSession(targets);
  assert.strictEqual(s.press(60).type, 'wrong'); // serve Sol
  assert.strictEqual(s.press(67).type, 'ok');
  assert.strictEqual(s.index, 1);
  assert.deepStrictEqual(s.results[0].wrong, [60]);
  for (const t of targets.slice(1)) assert.strictEqual(s.press(t.midi).type, 'ok');
  assert.ok(s.finished);
  assert.strictEqual(s.press(60).type, 'extra');
}

// --- modalità a tempo: 60 bpm => 1 battito = 1000 ms; primo battito a t=10000, tolleranza 100 ms
const mk = () => new T.TimedSession(targets, { bpm: 60, startMs: 10000, tolMs: 100 });
const at = (i) => 10000 + targets[i].beat * 1000;
{
  // tutto perfetto
  const s = mk();
  targets.forEach((t, i) => assert.strictEqual(s.press(t.midi, at(i) + 20).type, 'ok'));
  assert.ok(s.finished);
  const m = T.summary(s);
  assert.strictEqual(m.ok, 12);
  assert.ok(Math.abs(m.meanOffsetMs - 20) < 1e-9);
}
{
  // presto e tardi
  const s = mk();
  assert.strictEqual(s.press(67, at(0) - 150).type, 'early');
  assert.strictEqual(s.results[0].offsetMs, -150);
  assert.strictEqual(s.press(64, at(1) + 180).type, 'late');
  assert.strictEqual(s.press(60, at(2) + 100).type, 'ok'); // al limite della tolleranza
}
{
  // nota sbagliata: resta in attesa, poi quella giusta vale
  const s = mk();
  assert.strictEqual(s.press(62, at(0) + 10).type, 'wrong');
  assert.strictEqual(s.results[0].status, 'pending');
  assert.strictEqual(s.press(67, at(0) + 60).type, 'ok');
  assert.deepStrictEqual(s.results[0].wrong, [62]);
}
{
  // nota mancata: la seconda viene saltata, la terza suonata a tempo vale per la terza
  const s = mk();
  s.press(67, at(0));
  // corcheo (0.5 battiti = 500 ms): scade dopo max(100, 250) = 250 ms dopo l'istante atteso
  assert.strictEqual(s.press(60, at(2) + 5).type, 'ok');
  assert.strictEqual(s.results[1].status, 'missed');
  assert.strictEqual(s.results[2].status, 'ok');
}
{
  // tick segna le mancate col passare del tempo
  const s = mk();
  assert.strictEqual(s.tick(at(0) + 50), false);
  assert.strictEqual(s.tick(at(0) + 600), true);
  assert.strictEqual(s.results[0].status, 'missed');
  const m = T.summary(s);
  assert.strictEqual(m.missed >= 1, true);
}
{
  // conta iniziale ignorata
  const s = mk();
  assert.strictEqual(s.press(67, 5000).type, 'ignored');
  assert.strictEqual(s.results[0].status, 'pending');
  // dopo la fine, tasti in più
  targets.forEach((t, i) => s.press(t.midi, at(i)));
  assert.strictEqual(s.press(60, 20000).type, 'extra');
}

console.log('tutti i test passati');
