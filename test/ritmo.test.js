// Test di trainer/ritmo.js (parte di trainer.js). Esegui tutto con: node test.js
const assert = require('assert');
const T = require('../trainer.js');

const lcg = (s) => () => (s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296;

// --- rhythmPattern: figure che riempiono esattamente le battute
{
  for (const level of [1, 2, 3]) {
    const ev = T.rhythmPattern({ bars: 6, level, rng: lcg(level) });
    let beat = 0;
    ev.forEach((e) => {
      assert.strictEqual(e.beat, beat, 'le figure si susseguono senza buchi né sovrapposizioni');
      assert.ok(e.beats > 0 && T.RHYTHM_LEVELS[level].includes(e.beats), `durata ${e.beats} ammessa al livello ${level}`);
      assert.ok(['w', 'h', 'q', '8', 'qd', 'hd'].includes(e.vex) || e.vex === T.rhythmVex(e.beats), 'figura per VexFlow');
      assert.strictEqual(e.vex, T.rhythmVex(e.beats));
      beat += e.beats;
      assert.ok(Math.floor(e.beat / 4) === Math.floor((e.beat + e.beats - 0.001) / 4), 'nessuna figura attraversa la stanghetta');
    });
    assert.strictEqual(beat, 24, '6 battute da 4 quarti');
    for (let b = 0; b < 6; b++) assert.ok(ev.some((e) => !e.rest && e.beat >= b * 4 && e.beat < b * 4 + 4), `la battuta ${b + 1} ha almeno una nota da battere`);
    assert.ok(!ev[0].rest, 'si parte con una nota');
  }
  // il livello 1 non ha crome né punti; il 3 prima o poi sì
  assert.ok(T.rhythmPattern({ bars: 40, level: 1, rng: lcg(9) }).every((e) => e.beats === 1 || e.beats === 2 || e.beats === 4));
  assert.ok(T.rhythmPattern({ bars: 40, level: 2, rng: lcg(9) }).some((e) => e.beats === 0.5));
  assert.ok(T.rhythmPattern({ bars: 40, level: 3, rng: lcg(9) }).some((e) => e.beats === 1.5 || e.rest && e.beats === 0.5));
  assert.ok(T.rhythmPattern({ bars: 40, level: 1, rng: lcg(9) }).some((e) => e.rest), 'anche pause');
  assert.deepStrictEqual(T.rhythmPattern({ bars: 4, level: 2, rng: lcg(5) }), T.rhythmPattern({ bars: 4, level: 2, rng: lcg(5) }), 'stesso rng, stesso ritmo');
  assert.throws(() => T.rhythmPattern({ bars: 2, level: 9 }), /livello/);
  assert.throws(() => T.rhythmPattern({ bars: 0, level: 1 }), /battute/);
}

// --- RhythmSession: ogni colpo va alla figura più vicina entro la finestra
{
  const ev = [{ beat: 0, beats: 1, rest: false }, { beat: 1, beats: 1, rest: true }, { beat: 2, beats: 2, rest: false }];
  const mk = () => new T.RhythmSession(ev, { beatMs: 500, startMs: 10000, tolMs: 80 });
  let s = mk();
  assert.strictEqual(s.results.length, 2, 'le pause non si battono');
  assert.deepStrictEqual(s.press(10010), { type: 'ok', index: 0, offsetMs: 10 });
  assert.deepStrictEqual(s.press(11030), { type: 'ok', index: 1, offsetMs: 30 }, 'la seconda nota è sul battito 2 (le pause contano)');
  assert.strictEqual(s.finished, true);
  s = mk();
  assert.strictEqual(s.press(9700).type, 'ignored', 'prima dell\'inizio (conta)');
  assert.strictEqual(s.press(9950).type, 'ok');
  assert.strictEqual(s.press(10190).type, 'extra', 'colpo in più, lontano da ogni figura da battere');
  assert.strictEqual(s.press(10900).type, 'early', 'anticipo oltre la tolleranza: 100 ms prima di 11000');
  s = mk();
  s.press(10200); // 200 ms in ritardo sulla prima: tardi
  assert.strictEqual(s.results[0].status, 'late');
  assert.strictEqual(s.results[0].offsetMs, 200);
  assert.strictEqual(s.tick(11600), true, 'la seconda scade');
  assert.strictEqual(s.results[1].status, 'missed');
  assert.strictEqual(s.tick(11600), false);
  assert.strictEqual(s.finished, true, 'una battuta giudicata e una mancata: finita');
  assert.deepStrictEqual(s.press(20000).type, 'extra', 'a prova finita ogni colpo è in più');
  // un colpo solo non vale per due figure vicine
  const fast = [{ beat: 0, beats: 0.5, rest: false }, { beat: 0.5, beats: 0.5, rest: false }];
  const f = new T.RhythmSession(fast, { beatMs: 600, startMs: 0, tolMs: 60 });
  assert.strictEqual(f.press(10).index, 0);
  assert.strictEqual(f.press(20).type, 'extra', 'il secondo colpo vicino al primo non prende la figura dopo');
  assert.strictEqual(f.press(310).index, 1);
  assert.throws(() => new T.RhythmSession([{ beat: 0, beats: 1, rest: true }], { beatMs: 500, startMs: 0, tolMs: 80 }), /almeno una/);
}

// --- rhythmSummary e rhythmGrade
{
  const ev = Array.from({ length: 6 }, (_, i) => ({ beat: i, beats: 1, rest: false }));
  const s = new T.RhythmSession(ev, { beatMs: 500, startMs: 0, tolMs: 80 });
  [10, 500 - 30, 1000 + 20, 1500 + 150, 2000 - 120].forEach((t) => s.press(t));
  s.press(2200); // colpo in più, lontano dalla figura che resta
  s.tick(99999);
  const m = T.rhythmSummary(s);
  assert.strictEqual(m.total, 6); assert.strictEqual(m.ok, 3); assert.strictEqual(m.late, 1); assert.strictEqual(m.early, 1); assert.strictEqual(m.missed, 1);
  assert.strictEqual(m.extra, 1);
  assert.strictEqual(m.meanOffsetMs, (10 - 30 + 20 + 150 - 120) / 5);
  const mean = m.meanOffsetMs, sd = Math.sqrt([10, -30, 20, 150, -120].reduce((a, x) => a + (x - mean) ** 2, 0) / 5);
  assert.ok(Math.abs(m.spreadMs - sd) < 1e-9, 'spread = deviazione standard degli scarti');
  const g = T.rhythmGrade(m);
  assert.strictEqual(g.percent, Math.round(100 * (3 + 0.5 * 2 - 0.25 * 1) / 6));
  assert.strictEqual(T.rhythmGrade({ total: 4, ok: 4, early: 0, late: 0, missed: 0, extra: 0 }).percent, 100);
  assert.strictEqual(T.rhythmGrade({ total: 4, ok: 0, early: 0, late: 0, missed: 4, extra: 9 }).percent, 0, 'mai sotto 0');
  assert.strictEqual(T.rhythmGrade({ total: 0, ok: 0, early: 0, late: 0, missed: 0, extra: 0 }).percent, 0);
  assert.strictEqual(m.meanOffsetMs !== null, true);
  assert.strictEqual(T.rhythmSummary(new T.RhythmSession(ev, { beatMs: 500, startMs: 0, tolMs: 80 })).meanOffsetMs, null, 'senza colpi niente media');
}
