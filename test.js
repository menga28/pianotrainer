// Esegui con: node test.js   (sul mini PC: docker run --rm -v ~/pianotrainer:/app -w /app node:22-alpine node test.js)
const assert = require('assert');
const T = require('./trainer.js');

// --- nomi e parsing
assert.strictEqual(T.noteName(60), 'C4');
assert.strictEqual(T.noteName(67), 'G4');
assert.strictEqual(T.noteName(61), 'C#4');
assert.strictEqual(T.noteNameIt(60), 'Do4');
assert.strictEqual(T.noteNameIt(67), 'Sol4');
assert.strictEqual(T.noteNameIt(61), 'Do#4');
// le due notazioni indicano sempre la stessa nota: stessa alterazione e stessa ottava, nome diverso solo per le naturali
{
  const EN = { C: 'Do', D: 'Re', E: 'Mi', F: 'Fa', G: 'Sol', A: 'La', B: 'Si' };
  for (let m = 21; m <= 108; m++) {
    const en = T.noteName(m), it = T.noteNameIt(m);
    const [, letter, acc, oct] = en.match(/^([A-G])(#?)(\d)$/);
    assert.strictEqual(it, EN[letter] + acc + oct, `midi ${m}`);
  }
}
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
  assert.ok(!s.finished); // l'ultima semiminima va ancora tenuta (HOLD_MIN_BEATS)
  s.tick(at(targets.length - 1) + 750);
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

// --- partenza: la prima nota dell'esercizio fa partire (o ripartire) da capo, senza pulsante Inizia
{
  const first = targets[0].midi;
  assert.strictEqual(T.startsOn(null, targets, first), true); // nessuna sessione: la prima nota avvia
  assert.strictEqual(T.startsOn(null, targets, targets[1].midi), false); // un'altra nota no
  const w = new T.WaitSession(targets);
  assert.strictEqual(T.startsOn(w, targets, first), false); // sessione in corso: è una nota normale
  for (const t of targets) w.press(t.midi);
  assert.ok(w.finished);
  assert.strictEqual(T.startsOn(w, targets, first), true); // a brano finito riparte
  assert.strictEqual(T.startsOn(w, targets, targets[1].midi), false);
  const t = mk();
  assert.strictEqual(T.startsOn(t, targets, first), false); // a tempo, non finita
  targets.forEach((x, i) => t.press(x.midi, at(i)));
  t.tick(at(targets.length - 1) + 1000); // l'ultima nota è stata tenuta
  assert.ok(t.finished);
  assert.strictEqual(T.startsOn(t, targets, first), true);
}

// --- aiuto grafico: battito corrente e posizione del cursore sullo spartito
{
  assert.strictEqual(T.beatAt(10000 + 1500, 10000, 1000), 1.5);
  assert.strictEqual(T.beatAt(10000 - 4000, 10000, 1000), -4); // conta iniziale: battiti negativi
  assert.strictEqual(T.beatInBar(0, 2), 0);
  assert.strictEqual(T.beatInBar(2.9, 2), 0);
  assert.strictEqual(T.beatInBar(1.2, 2), 1);
  assert.strictEqual(T.beatInBar(-1, 2), 1); // ultimo battito della conta: l'ultimo della battuta
  assert.strictEqual(T.beatInBar(-4, 2), 0);
  assert.strictEqual(T.beatInBar(-1, 3), 2);

  // due battute da 2 battiti: per ognuna le note (beat, x) e, in fondo, la stanghetta (beat di fine, x)
  const A = [
    [{ beat: 0, x: 100 }, { beat: 1, x: 150 }, { beat: 1.5, x: 170 }, { beat: 2, x: 200 }],
    [{ beat: 2, x: 230 }, { beat: 3, x: 300 }, { beat: 4, x: 400 }],
  ];
  assert.deepStrictEqual(T.playheadAt(-3, A), { m: 0, x: 100 }); // prima di partire: ferma sulla prima nota
  assert.deepStrictEqual(T.playheadAt(0, A), { m: 0, x: 100 });
  assert.deepStrictEqual(T.playheadAt(1, A), { m: 0, x: 150 });
  assert.deepStrictEqual(T.playheadAt(1.5, A), { m: 0, x: 170 });
  assert.deepStrictEqual(T.playheadAt(2, A), { m: 1, x: 230 }); // il confine appartiene alla battuta dopo
  assert.deepStrictEqual(T.playheadAt(3, A), { m: 1, x: 300 });
  assert.deepStrictEqual(T.playheadAt(4, A), { m: 1, x: 400 });
  // tra due note il cursore resta tra le loro x e non torna mai indietro (interpolazione liscia, ma monotona)
  for (let b = 0; b < 4; b += 0.05) {
    const p0 = T.playheadAt(b, A), p1 = T.playheadAt(b + 0.05, A);
    assert.ok(p1.x >= p0.x - 1e-9, 'indietro a ' + b);
  }
  assert.ok(T.playheadAt(0.5, A).x > 100 && T.playheadAt(0.5, A).x < 150);
  assert.ok(T.playheadAt(3.5, A).x > 300 && T.playheadAt(3.5, A).x < 400);
  assert.deepStrictEqual(T.playheadAt(99, A), { m: 1, x: 400 }); // oltre la fine: resta in fondo
  // l'istante di ogni nota cade esattamente sulla sua x
  const ms = T.parseExercise('g4/q e4/8 c4/8 | g4/q c4/q');
  const AN = ms.map((m) => [...m.map((ev, k) => ({ beat: ev.beat, x: 50 + ev.beat * 40 + k })), { beat: m[m.length - 1].beat + m[m.length - 1].beats, x: 50 + (m[m.length - 1].beat + m[m.length - 1].beats) * 40 + 9 }]);
  ms.flat().forEach((ev, i) => {
    const mi = ms.findIndex((m) => m.includes(ev)), k = ms[mi].indexOf(ev);
    assert.strictEqual(T.playheadAt(ev.beat, AN).x, AN[mi][k].x, 'nota ' + i);
  });
}

// --- cursore: la velocità non cambia a scatti sulle note (crome larghe, semiminime strette) e i punti allineati restano una retta
{
  const speed = (b, an) => (T.playheadAt(b + 1e-4, an).x - T.playheadAt(b - 1e-4, an).x) / 2e-4;
  // battute da 2 battiti bridged: crome larghe (68 px/battito) poi semiminime strette (43 px/battito)
  const C = T.bridgeAnchors([
    [{ beat: 0, x: 100 }, { beat: 0.5, x: 134 }, { beat: 1, x: 168 }, { beat: 2, x: 200 }],
    [{ beat: 2, x: 200 }, { beat: 3, x: 243 }, { beat: 4, x: 300 }],
  ], 2);
  const linearJump = Math.abs(2 * 34 - 32); // sulla nota a beat 1 la retta spezzata passerebbe da 68 a 32 px/battito
  [1, 3].forEach((b) => {
    const before = (T.playheadAt(b, C).x - T.playheadAt(b - 1e-4, C).x) / 1e-4, after = (T.playheadAt(b + 1e-4, C).x - T.playheadAt(b, C).x) / 1e-4;
    assert.ok(Math.abs(after - before) < linearJump / 20, 'scatto di velocità a ' + b + ': ' + before + ' -> ' + after);
  });
  assert.ok(Math.abs(speed(2 - 1e-3, C) - speed(2 + 1e-3, C)) < 1, 'scatto al confine tra due battute sulla stessa riga');
  // la velocità resta positiva e tra la più lenta e la più veloce dei tratti vicini (niente rallentamenti o accelerazioni nuovi)
  for (let b = 0.01; b < 3.99; b += 0.07) assert.ok(speed(b, C) > 0 && speed(b, C) <= 2 * 68 + 1e-6, 'velocità ' + speed(b, C) + ' a ' + b);
  // note equidistanti: nessun effetto, è una retta
  const L = [[{ beat: 0, x: 0 }, { beat: 1, x: 50 }, { beat: 2, x: 100 }]];
  for (let b = 0; b <= 2; b += 0.25) assert.ok(Math.abs(T.playheadAt(b, L).x - 50 * b) < 1e-9, 'retta a ' + b);
  // a capo di riga (stanghetta e prima nota della riga dopo non sono lo stesso punto) non si interpola da una riga all'altra
  const R = [[{ beat: 0, x: 100 }, { beat: 1, x: 150 }, { beat: 2, x: 200 }], [{ beat: 2, x: 40 }, { beat: 3, x: 90 }, { beat: 4, x: 140 }]];
  assert.strictEqual(T.playheadAt(2 - 1e-9, R).m, 0);
  assert.ok(T.playheadAt(2 - 1e-9, R).x <= 200 + 1e-6, 'oltre la stanghetta prima del capo');
  assert.strictEqual(T.playheadAt(2, R).x, 40);
}

// --- tastiere: estensione e disposizione dei tasti per numero di tasti
{
  const WHITE_PC = [0, 2, 4, 5, 7, 9, 11];
  assert.deepStrictEqual(T.KEYBOARD_SIZES, [25, 37, 49, 61, 76, 88]);
  assert.throws(() => T.keyboardLayout(50));
  // estensioni usuali (convenzione dei costruttori, non letta da una pianola vera)
  const RANGES = { 25: ['C3', 'C5'], 37: ['C3', 'C6'], 49: ['C2', 'C6'], 61: ['C2', 'C7'], 76: ['E1', 'G7'], 88: ['A0', 'C8'] };
  T.KEYBOARD_SIZES.forEach((n) => {
    const L = T.keyboardLayout(n);
    assert.strictEqual(L.keys.length, n, n + ' tasti');
    assert.strictEqual(L.high - L.low + 1, n);
    assert.deepStrictEqual([T.noteName(L.low), T.noteName(L.high)], RANGES[n], n + ' estensione');
    L.keys.forEach((k, i) => assert.strictEqual(k.midi, L.low + i));
    const whites = L.keys.filter((k) => !k.black);
    assert.strictEqual(L.whites, whites.length);
    assert.strictEqual(whites.length, L.keys.filter((k) => WHITE_PC.includes(k.midi % 12)).length);
    whites.forEach((k, i) => assert.strictEqual(k.white, i)); // i bianchi sono numerati da sinistra
    assert.strictEqual(L.keys[0].black, false); // si parte e si finisce su un tasto bianco
    assert.strictEqual(L.keys[n - 1].black, false);
    // un tasto nero sta sul confine a destra del bianco appena sotto
    L.keys.filter((k) => k.black).forEach((k) => assert.strictEqual(k.white, L.keys.find((x) => x.midi === k.midi - 1).white));
  });
  assert.strictEqual(T.keyboardLayout(49).whites, 29);
  assert.strictEqual(T.keyboardLayout(88).whites, 52);

  // posizione di una nota: tasto n. (da sinistra) e quante volte compare quel nome fino a lì
  const P = T.keyPosition(67, 49);
  const L49 = T.keyboardLayout(49);
  assert.strictEqual(P.index, L49.keys.findIndex((k) => k.midi === 67) + 1);
  assert.strictEqual(P.nth, L49.keys.filter((k) => k.midi <= 67 && k.midi % 12 === 7).length);
  assert.deepStrictEqual([P.index, P.nth], [32, 3]); // il G4 è il 3° G su una 49 tasti
  assert.strictEqual(T.keyPosition(67, 88).nth, 4);  // su una 88 tasti è il 4°
  assert.strictEqual(T.keyPosition(35, 49), null);
  assert.strictEqual(T.keyPosition(85, 49), null);
  assert.strictEqual(T.keyPosition(36, 49).index, 1);

  // note fuori estensione: ordinate e senza doppioni
  assert.deepStrictEqual(T.outOfRange([60, 67], 49), []);
  assert.deepStrictEqual(T.outOfRange([73, 47, 60, 47], 25), [47, 73]);
  assert.deepStrictEqual(T.outOfRange([60], 88), []);
}

// --- cursore continuo tra una battuta e l'altra (stessa riga); a capo di riga il salto resta
{
  const A = [
    [{ beat: 0, x: 100 }, { beat: 1, x: 150 }, { beat: 2, x: 200 }],
    [{ beat: 2, x: 230 }, { beat: 3, x: 300 }, { beat: 4, x: 400 }],
    [{ beat: 4, x: 50 }, { beat: 5, x: 120 }, { beat: 6, x: 190 }],
  ];
  const B = T.bridgeAnchors(A, 2); // 2 battute per riga
  assert.strictEqual(B[0][B[0].length - 1].x, A[1][0].x); // la 0 finisce dove inizia la 1
  assert.strictEqual(B[0][B[0].length - 1].beat, A[0][A[0].length - 1].beat); // il beat non cambia
  assert.strictEqual(B[1][B[1].length - 1].x, A[1][A[1].length - 1].x); // a capo di riga: resta la stanghetta
  assert.strictEqual(B[2][B[2].length - 1].x, A[2][A[2].length - 1].x); // ultima battuta invariata
  assert.strictEqual(A[0][A[0].length - 1].x, 200); // l'input non viene modificato
  // nessun salto: un attimo prima e un attimo dopo il confine il cursore è praticamente nello stesso punto
  const eps = 1e-6, before = T.playheadAt(2 - eps, B), after = T.playheadAt(2, B);
  assert.strictEqual(before.m, 0);
  assert.strictEqual(after.m, 1);
  assert.ok(Math.abs(after.x - before.x) < 1e-3, 'salto di ' + Math.abs(after.x - before.x));
  // le note restano sulla loro x
  assert.strictEqual(T.playheadAt(1, B).x, 150);
  assert.strictEqual(T.playheadAt(3, B).x, 300);
  // tra l'ultima nota e il confine il cursore avanza fino alla prima nota della battuta dopo
  assert.ok(T.playheadAt(1.75, B).x > 150 && T.playheadAt(1.75, B).x < 230);
}

// --- guida sulla tastiera: quale tasto premere ora e quale dopo
{
  const tg = T.targetsOf(T.parseExercise('g4/q e4/8 c4/8 | g4/q'));
  const [G, E, C] = [67, 64, 60];
  const pend = () => tg.map(() => ({ status: 'pending' }));
  // modalità «aspetta» (battito null): sempre la prima nota ancora da suonare, e dopo di lei la successiva
  assert.deepStrictEqual(T.keyGuide(tg, pend(), null, 0), { now: [G], next: [E] });
  let r = pend(); r[0].status = 'ok';
  assert.deepStrictEqual(T.keyGuide(tg, r, null, 0), { now: [E], next: [C] });
  r[1].status = 'ok'; r[2].status = 'ok';
  assert.deepStrictEqual(T.keyGuide(tg, r, null, 0), { now: [G], next: [] }); // ultima nota
  r[3].status = 'ok';
  assert.deepStrictEqual(T.keyGuide(tg, r, null, 0), { now: [], next: [] }); // finito
  // una nota mancata non è più da suonare: si passa alla successiva
  r = pend(); r[0].status = 'missed';
  assert.deepStrictEqual(T.keyGuide(tg, r, null, 0).now, [E]);
  // a tempo: la nota diventa «ora» da `lead` battiti prima del suo istante; prima è solo «prossima»
  assert.strictEqual(tg[0].beat, 0); assert.strictEqual(tg[1].beat, 1); assert.strictEqual(tg[2].beat, 1.5);
  assert.deepStrictEqual(T.keyGuide(tg, pend(), -3, 0.2), { now: [], next: [G] }); // conta iniziale: il primo tasto già in vista
  assert.deepStrictEqual(T.keyGuide(tg, pend(), -0.3, 0.2), { now: [], next: [G] });
  assert.deepStrictEqual(T.keyGuide(tg, pend(), -0.2, 0.2), { now: [G], next: [E] }); // proprio al limite
  assert.deepStrictEqual(T.keyGuide(tg, pend(), 0.4, 0.2), { now: [G], next: [E] }); // in ritardo ma non ancora mancata: resta «ora»
  r = pend(); r[0].status = 'ok';
  assert.deepStrictEqual(T.keyGuide(tg, r, 0.5, 0.2), { now: [], next: [E] });
  assert.deepStrictEqual(T.keyGuide(tg, r, 0.8, 0.2), { now: [E], next: [C] });
  assert.deepStrictEqual(T.keyGuide([], [], null, 0), { now: [], next: [] });
}

// --- spartiti per categoria
{
  assert.deepStrictEqual(T.SCORE_CATEGORIES, ['Esercizi', 'Principiante', 'Intermedio', 'Avanzato', 'Miei']);
  const list = [
    { name: 'a', category: 'Avanzato' }, { name: 'b', category: 'Esercizi' },
    { name: 'c', category: 'Principiante' }, { name: 'd', category: 'Esercizi' },
  ];
  const g = T.groupByCategory(list);
  // ordine delle categorie fisso (dal più semplice), vuote omesse; dentro la categoria resta l'ordine della lista
  assert.deepStrictEqual(g.map((x) => x.category), ['Esercizi', 'Principiante', 'Avanzato']);
  assert.deepStrictEqual(g[0].items.map((x) => x.score.name), ['b', 'd']);
  // index = posizione nella lista originale, per ritrovare lo spartito dalla scelta
  g.forEach((grp) => grp.items.forEach((it) => assert.strictEqual(list[it.index], it.score)));
  assert.deepStrictEqual(T.groupByCategory([]), []);
  // una categoria sbagliata (refuso) o mancante è un errore, non uno spartito che sparisce
  assert.throws(() => T.groupByCategory([{ name: 'x', category: 'Principante' }]), /Principante/);
  assert.throws(() => T.groupByCategory([{ name: 'y' }]), /y/);
}

// --- accordi: più note insieme in un token (c3+e3+g3/h), per il rigo del basso
{
  const c = T.parseToken('c3+e3+g3/h');
  assert.strictEqual(c.chord, true);
  assert.deepStrictEqual(c.midis, [0, 4, 7].map((st) => 12 * (3 + 1) + st));
  assert.strictEqual(c.midi, c.midis[0]); // midi = la nota più grave
  assert.strictEqual(c.beats, 2);
  assert.deepStrictEqual(c.keys, ['c/3', 'e/3', 'g/3']);
  assert.deepStrictEqual(c.accs, ['', '', '']);
  assert.deepStrictEqual(T.parseToken('g3+c3+e3/h').midis, c.midis); // l'ordine di scrittura non conta: le note sono ordinate dalla più grave
  assert.deepStrictEqual(T.parseToken('eb3+g3+bb3/q').accs, ['b', '', 'b']);
  assert.deepStrictEqual(T.parseToken('c3+e3+g#3/q').midis, [48, 52, 56]);
  // una nota sola resta una nota sola
  const g = T.parseToken('g4/q');
  assert.strictEqual(g.chord, false);
  assert.deepStrictEqual(g.midis, [g.midi]);
  assert.deepStrictEqual(g.keys, [g.key]);
  assert.strictEqual(T.parseToken('r/q').midis.length, 0);
  assert.throws(() => T.parseToken('c3+r/q'), /c3\+r/);
  assert.throws(() => T.parseToken('c3+/h'), /c3\+/);
  assert.throws(() => T.parseToken('c3+c3/h'), /doppion|c3\+c3/);
  assert.throws(() => T.parseToken('c3+x3/h'), /c3\+x3/);
  // le battute con accordi si leggono come le altre: il token non ha spazi
  const m = T.parseExercise('c3+e3+g3/h | c3+e3+g3/q c3+e3+g3/q');
  assert.deepStrictEqual(m.map((b) => b.length), [1, 2]);
  assert.deepStrictEqual(m.flat().map((e) => e.beat), [0, 2, 3]);
}

// --- bersagli di mano destra e sinistra insieme: ordinati per battito, a parità prima l'accordo
{
  const MEL = 'g4/q e4/8 c4/8 | g4/8 g4/8 e4/8 c4/8 | g4/q c4/q';
  const BAS = 'c3+e3+g3/h | c3+e3+g3/h | c3+e3+g3/h';
  const tg = T.buildTargets(T.parseExercise(MEL), T.parseExercise(BAS));
  assert.strictEqual(tg.length, 3 + 4 + 2 + 3);
  assert.deepStrictEqual(tg.map((t) => t.beat), tg.map((t) => t.beat).slice().sort((a, b) => a - b));
  assert.deepStrictEqual(tg.filter((t) => t.part === 'bass').map((t) => t.beat), [0, 2, 4]);
  assert.strictEqual(tg[0].part, 'bass'); // a parità di battito l'accordo viene prima
  assert.strictEqual(tg[1].part, 'melody');
  assert.strictEqual(tg[0].beat, tg[1].beat);
  assert.strictEqual(tg.filter((t) => t.part === 'melody').length, T.targetsOf(T.parseExercise(MEL)).length);
  // senza basso: stesso risultato di targetsOf, tutte di melodia
  const only = T.buildTargets(T.parseExercise(MEL), null);
  assert.deepStrictEqual(only.map((t) => t.midi), T.targetsOf(T.parseExercise(MEL)).map((t) => t.midi));
  assert.ok(only.every((t) => t.part === 'melody'));
  // i due righi devono avere lo stesso numero di battute e la stessa durata per battuta
  assert.throws(() => T.buildTargets(T.parseExercise(MEL), T.parseExercise('c3+e3+g3/h | c3+e3+g3/h')), /battute/);
  assert.throws(() => T.buildTargets(T.parseExercise('g4/q c4/q | g4/q c4/q'), T.parseExercise('c3+e3+g3/w | c3+e3+g3/h')), /battuta 1/);
  // le pause non sono bersagli, nemmeno nel basso
  const r = T.buildTargets(T.parseExercise('g4/q c4/q | g4/h'), T.parseExercise('c3+e3+g3/h | r/h'));
  assert.deepStrictEqual(r.map((t) => t.part), ['bass', 'melody', 'melody', 'melody']);
}

// --- riferimento indipendente per l'ortografia degli accordi (una lettera per grado, scritto qui e non preso da trainer.js)
const SP_LET = 'CDEFGAB', SP_NAT = [0, 2, 4, 5, 7, 9, 11];
const spAcc = (a) => (a > 0 ? '#'.repeat(a) : 'b'.repeat(-a));
const spPc = (name) => { const m = /^([A-G])(#*)(b*)$/.exec(name); return (SP_NAT[SP_LET.indexOf(m[1])] + m[2].length - m[3].length + 12) % 12; };
const spSpell = (letter, pc) => { let a = (pc - SP_NAT[SP_LET.indexOf(letter)] + 12) % 12; if (a > 6) a -= 12; return letter + spAcc(a); };
// nomi (senza ottava) delle note di un accordo, nell'ordine di CHORD_TYPES[].intervals: la lettera la dà il numero del grado nella formula
const refChordNames = (rootName, id) => {
  const type = T.CHORD_TYPES.find((c) => c.id === id), li = SP_LET.indexOf(rootName[0]);
  return type.degrees.split(' ').map((d, k) => spSpell(SP_LET[(li + Number(d.replace(/[b#]/g, '')) - 1) % 7], (spPc(rootName) + type.intervals[k]) % 12));
};
// nome del basso nella sigla slash: la nota dell'accordo se ha al più un'alterazione e non è un tasto bianco scritto con un segno (Fa♭, Do♭, Mi#, Si#), altrimenti il nome convenzionale della sua classe di nota
const refBassName = (rootName, id, inv) => { const n = refChordNames(rootName, id)[inv], white = SP_NAT.includes(spPc(n)); return n.length <= 2 && (n.length === 1 || !white) ? n : T.CHORD_ROOTS[spPc(n)]; };
const refRootNames = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];

// --- nomi di accordi e di gruppi di note
{
  assert.strictEqual(T.chordSymbol([48, 52, 55]), 'C');
  assert.strictEqual(T.chordSymbol([55, 48, 52]), 'C'); // l'ordine non conta
  assert.strictEqual(T.chordSymbol([57, 60, 64]), 'Am');
  assert.strictEqual(T.chordSymbol([65, 69, 72]), 'F');
  assert.strictEqual(T.chordSymbol([49, 53, 56]), 'Db'); // nome convenzionale della tonica (vedi CHORD_ROOTS)
  for (let root = 36; root < 60; root++) {
    const name = refRootNames[root % 12];
    assert.strictEqual(T.chordSymbol([root, root + 4, root + 7]), name, 'maggiore ' + root);
    assert.strictEqual(T.chordSymbol([root, root + 3, root + 7]), name + 'm', 'minore ' + root);
  }
  assert.strictEqual(T.chordSymbol([48, 52]), null); // non è una triade
  assert.strictEqual(T.chordSymbol([48, 53, 57]), 'F/C'); // secondo rivolto di Fa: sigla con il basso dopo la barra
  assert.strictEqual(T.chordSymbol([60]), null);
  // tutti i tipi di accordo, in stato fondamentale, su ogni tonica: la sigla si ricava dal catalogo CHORD_TYPES
  assert.ok(T.CHORD_TYPES.length >= 17);
  assert.strictEqual(new Set(T.CHORD_TYPES.map((c) => c.id)).size, T.CHORD_TYPES.length, 'id unici');
  assert.strictEqual(new Set(T.CHORD_TYPES.map((c) => c.intervals.join())).size, T.CHORD_TYPES.length, 'intervalli unici: la sigla non è ambigua');
  T.CHORD_TYPES.forEach((c) => {
    assert.strictEqual(c.intervals[0], 0, c.id);
    assert.ok(c.intervals.every((v, i, a) => i === 0 || v > a[i - 1]), 'intervalli crescenti ' + c.id);
    for (let root = 36; root < 60; root++) {
      const midis = T.chordMidis(root, c.id);
      assert.deepStrictEqual(midis, c.intervals.map((v) => root + v), c.id + ' ' + root);
      assert.strictEqual(T.chordSymbol(midis), refRootNames[root % 12] + c.suffix, c.id + ' ' + root);
      assert.strictEqual(T.chordSymbol(midis.slice().reverse()), T.chordSymbol(midis), 'l\'ordine non conta ' + c.id);
    }
  });
  assert.strictEqual(T.chordSymbol([48, 52, 56]), 'Caug');
  assert.strictEqual(T.chordSymbol([50, 53, 56]), 'Ddim');
  assert.strictEqual(T.chordSymbol([48, 52, 55, 58]), 'C7');
  assert.strictEqual(T.chordSymbol([48, 52, 55, 59]), 'Cmaj7');
  assert.strictEqual(T.chordSymbol([57, 60, 64, 67]), 'Am7');
  assert.strictEqual(T.chordSymbol([48, 50, 55]), 'Csus2');
  assert.strictEqual(T.chordSymbol([48, 53, 55]), 'Csus4');
  assert.strictEqual(T.chordSymbol([48, 52, 55, 60]), null); // raddoppio all'ottava (stessa nota due volte): non lo riconosco
  assert.strictEqual(T.chordSymbol([48, 49, 50]), null);
  assert.strictEqual(T.chordMidis(48, 'xyz'), null);
  // chordInfo(classe di altezza della tonica 0-11, tipo): nomi in lettere e sillabe (una lettera per grado, senza ottava; pitches con l'ottava) e note intorno al Do centrale
  assert.deepStrictEqual(T.chordInfo(0, 'maj'), { symbol: 'C', rootName: 'C', nameIt: 'Do maggiore', midis: [60, 64, 67], notes: ['C', 'E', 'G'], notesIt: ['Do', 'Mi', 'Sol'], pitches: ['C4', 'E4', 'G4'], inversion: 0, inversionIt: 'stato fondamentale', readAs: null });
  // terzo argomento: MIDI del Do da cui parte la tonica (default 60); 48 = ottava del basso, come l'accordo C3 E3 G3 di «Mouse in the House»
  assert.deepStrictEqual(T.chordInfo(0, 'maj', 48).midis, [48, 52, 55]);
  assert.deepStrictEqual(T.chordInfo(9, 'min', 48).midis, T.chordInfo(9, 'min').midis.map((m) => m - 12));
  assert.strictEqual(T.chordInfo(0, 'maj', 48).symbol, 'C');
  assert.deepStrictEqual(T.chordInfo(0, 'maj', 48).notes, ['C', 'E', 'G']);
  assert.strictEqual(T.chordSymbol(T.chordInfo(0, 'maj', 48).midis), 'C');
  assert.strictEqual(T.chordInfo(9, 'min').symbol, 'Am');
  assert.strictEqual(T.chordInfo(9, 'min').nameIt, 'La minore');
  assert.strictEqual(T.chordInfo(1, 'maj').nameIt, 'Reb maggiore');
  T.CHORD_TYPES.forEach((c) => { for (let pc = 0; pc < 12; pc++) {
    const i = T.chordInfo(pc, c.id);
    assert.deepStrictEqual(i.midis, c.intervals.map((v) => 60 + pc + v));
    assert.deepStrictEqual(i.notes, refChordNames(refRootNames[pc], c.id), 'una lettera per grado ' + c.id + ' ' + pc);
    assert.deepStrictEqual(i.notesIt, i.notes.map((n) => T.syllableOf(n)));
    assert.deepStrictEqual(i.pitches.map((p) => p.replace(/-?\d+$/, '')), i.notes);
    assert.deepStrictEqual(i.pitches.map((p) => T.parseSpelled(p).midi), i.midis, 'le note scritte suonano gli stessi tasti ' + c.id + ' ' + pc);
    assert.ok(i.nameIt.startsWith(T.syllableOf(refRootNames[pc]) + ' '));
  } });
  assert.strictEqual(T.labelOf([48, 52, 55]), 'C3+E3+G3');
  assert.strictEqual(T.labelOf([67]), 'G4');
  assert.strictEqual(T.labelOf([]), '');
}

// --- tipi di accordo nuovi, rivolti e riconoscimento della sigla con basso (slash)
{
  const ids = T.CHORD_TYPES.map((c) => c.id);
  ['maj', 'min', 'dim', 'aug', 'sus2', 'sus4', '7', 'maj7', 'm7', '6', 'm6', '9', 'add9', 'dim7', 'm7b5', '7sus4', '6/9'].forEach((id) => assert.ok(ids.includes(id), 'tipo ' + id));
  const sortNum = (a) => a.slice().sort((x, y) => x - y);
  const pcsFrom = (c, root) => sortNum(c.intervals.map((v) => (root + v) % 12));
  // la sigla in stato fondamentale non è ambigua solo se gli insiemi di classi di nota (dalla tonica) sono tutti diversi
  assert.strictEqual(new Set(T.CHORD_TYPES.map((c) => pcsFrom(c, 0).join())).size, T.CHORD_TYPES.length, 'insiemi di classi unici');
  // formula (gradi) e nota di colore: la formula deve dare gli stessi semitoni di intervals
  const DEG = { 1: 0, b2: 1, 2: 2, b3: 3, 3: 4, 4: 5, b5: 6, 5: 7, '#5': 8, 6: 9, bb7: 9, b7: 10, 7: 11, 9: 14 };
  T.CHORD_TYPES.forEach((c) => {
    assert.deepStrictEqual(c.degrees.split(' ').map((d) => { assert.ok(d in DEG, c.id + ' grado ' + d); return DEG[d]; }), c.intervals, 'formula di ' + c.id);
    assert.ok(typeof c.color === 'string' && c.color.length > 15, 'nota di colore di ' + c.id);
  });
  // rivolti: chordMidis(tonica, tipo, rivolto) alza di un'ottava le prime `rivolto` note; massimo 3, mai oltre il numero di note - 1 e senza la nona (oltre l'ottava) al basso
  assert.deepStrictEqual(T.INVERSIONS_IT, ['stato fondamentale', 'primo rivolto', 'secondo rivolto', 'terzo rivolto']);
  T.CHORD_TYPES.forEach((c) => {
    const n = c.intervals.length, max = T.maxInversion(c.id);
    assert.strictEqual(max, Math.min(c.intervals.filter((v) => v < 12).length - 1, 3), 'rivolti di ' + c.id);
    for (let root = 36; root < 60; root++) {
      const base = T.chordMidis(root, c.id);
      assert.deepStrictEqual(T.chordMidis(root, c.id, 0), base);
      for (let inv = 0; inv <= max; inv++) {
        const m = T.chordMidis(root, c.id, inv), tag = c.id + ' ' + root + ' rivolto ' + inv;
        assert.strictEqual(m.length, n, tag);
        assert.ok(m.every((x, i) => i === 0 || x > m[i - 1]), 'dal basso verso l\'alto ' + tag);
        assert.deepStrictEqual(sortNum(m.map((x) => x % 12)), sortNum(base.map((x) => x % 12)), 'stesse classi di nota ' + tag);
        assert.strictEqual(m[0], base[inv], 'il basso è la nota ' + inv + ' dell\'accordo, nella sua ottava ' + tag);
        assert.deepStrictEqual(m, sortNum(base.map((x, i) => (i < inv ? x + 12 : x))), tag);
      }
      [max + 1, -1, 1.5, '1', NaN].forEach((bad) => assert.strictEqual(T.chordMidis(root, c.id, bad), null, 'rivolto non valido ' + bad));
    }
  });
  assert.deepStrictEqual(T.chordMidis(60, 'maj', 1), [64, 67, 72]);
  assert.deepStrictEqual(T.chordMidis(60, 'maj', 2), [67, 72, 76]);
  assert.deepStrictEqual(T.chordMidis(60, '7', 3), [70, 72, 76, 79]);
  assert.strictEqual(T.chordMidis(60, 'maj', 3), null); // una triade ha solo due rivolti
  assert.deepStrictEqual([T.maxInversion('maj'), T.maxInversion('7'), T.maxInversion('add9'), T.maxInversion('9'), T.maxInversion('6/9')], [2, 3, 2, 3, 3]);
  assert.deepStrictEqual(T.chordMidis(60, '9', 1), [64, 67, 70, 72, 74]);
  assert.strictEqual(T.chordMidis(60, 'xyz', 1), null);
  assert.strictEqual(T.maxInversion('xyz'), null);

  // riconoscimento: regola documentata. 1) se la nota più grave è la tonica di un tipo, vale lo stato fondamentale (C6 e non Am7/C);
  // 2) altrimenti è un rivolto: tra le letture possibili vince il tipo che viene prima in CHORD_TYPES (Am7/E e non C6/E); 3) note con la stessa classe due volte: nessun nome.
  const ref = (midis) => {
    const s = sortNum(midis), pcs = s.map((x) => x % 12);
    if (new Set(pcs).size !== pcs.length) return null;
    const key = sortNum(pcs).join(), found = [];
    T.CHORD_TYPES.forEach((c, ti) => pcs.forEach((root) => { if (pcsFrom(c, root).join() === key) found.push({ id: c.id, root, ti }); }));
    const r = found.find((f) => f.root === pcs[0]) || found.sort((a, b) => a.ti - b.ti)[0];
    return r ? { ...r, bass: pcs[0], count: found.length } : null;
  };
  const NAMES = refRootNames;
  let canonical = 0;
  T.CHORD_TYPES.forEach((c) => {
    for (let pc = 0; pc < 12; pc++) for (let inv = 0; inv <= T.maxInversion(c.id); inv++) {
      const m = T.chordMidis(48 + pc, c.id, inv), tag = c.id + ' ' + NAMES[pc] + ' rivolto ' + inv, r = ref(m), a = T.chordAnalyze(m);
      assert.ok(a, tag);
      assert.strictEqual(a.id, r.id, tag); assert.strictEqual(a.pc, r.root, tag); assert.strictEqual(a.bass, m[0] % 12, tag);
      const type = T.CHORD_TYPES.find((t) => t.id === a.id), idx = type.intervals.map((v) => (a.pc + v) % 12).indexOf(a.bass);
      assert.strictEqual(a.inversion, idx, 'numero di rivolto ' + tag);
      assert.strictEqual(T.chordSymbol(m), NAMES[a.pc] + type.suffix + (a.inversion ? '/' + refBassName(NAMES[a.pc], a.id, a.inversion) : ''), tag);
      assert.strictEqual(T.chordSymbol(m), a.symbol, tag);
      assert.strictEqual(T.chordSymbol(m.slice().reverse()), T.chordSymbol(m), 'l\'ordine non conta ' + tag);
      // la lettura restituita contiene davvero le note suonate
      assert.deepStrictEqual(pcsFrom(type, a.pc), sortNum(m.map((x) => x % 12)), 'stesse note ' + tag);
      // senza ambiguità si ritrova esattamente tipo, tonica e rivolto scelti
      if (r.count === 1) { canonical++; assert.deepStrictEqual([a.id, a.pc, a.inversion], [c.id, pc, inv], 'tipo, tonica e rivolto ' + tag); }
      // tutte le ottave: la sigla non dipende dall'altezza
      assert.strictEqual(T.chordSymbol(m.map((x) => x + 12)), a.symbol, 'ottava ' + tag);
    }
  });
  assert.ok(canonical > 100, 'molti casi senza ambiguità: ' + canonical);
  // in stato fondamentale ogni tipo si ritrova per intero, su tutte le toniche
  T.CHORD_TYPES.forEach((c) => {
    for (let pc = 0; pc < 12; pc++) assert.deepStrictEqual([T.chordAnalyze(T.chordMidis(48 + pc, c.id)).id, T.chordAnalyze(T.chordMidis(48 + pc, c.id)).inversion], [c.id, 0], 'stato fondamentale ' + c.id + ' ' + pc);
  });
  assert.strictEqual(T.chordSymbol([52, 55, 60]), 'C/E');
  assert.strictEqual(T.chordSymbol([55, 60, 64]), 'C/G');
  assert.strictEqual(T.chordSymbol([57, 60, 65]), 'F/A');
  assert.strictEqual(T.chordSymbol([60, 55, 64]), 'C/G'); // l'ordine in cui sono date non conta, conta la più grave
  assert.strictEqual(T.chordSymbol([57, 60, 64]), 'Am'); // stato fondamentale: invariato
  assert.strictEqual(T.chordSymbol([52, 57, 60]), 'Am/E');
  // ambiguità documentate
  assert.strictEqual(T.chordSymbol([48, 52, 55, 57]), 'C6'); // C E G A: la più grave è la tonica di C6, non Am7/C
  assert.strictEqual(T.chordSymbol([57, 60, 64, 67]), 'Am7'); // le stesse note con il La sotto: Am7
  assert.strictEqual(T.chordSymbol([52, 55, 57, 60]), 'Am7/E'); // E G A C: due letture (Am7/E e C6/E): vince il tipo che sta prima nel catalogo
  assert.strictEqual(T.chordSymbol([48, 51, 54, 57]), 'Cdim7');
  assert.strictEqual(T.chordSymbol([51, 54, 57, 60]), 'Ebdim7'); // ogni rivolto del dim7 è un altro dim7: sempre stato fondamentale sul basso
  assert.strictEqual(T.chordSymbol([54, 57, 60, 63]), 'F#dim7');
  assert.strictEqual(T.chordSymbol([52, 56, 60]), 'Eaug'); // lo stesso per l'aumentato
  assert.strictEqual(T.chordSymbol([48, 51, 54, 58]), 'Cm7b5');
  assert.strictEqual(T.chordSymbol([51, 54, 58, 60]), 'Ebm6'); // Eb Gb Bb C è anche Cm7b5: con l'Eb sotto vince la tonica Eb
  assert.strictEqual(T.chordSymbol([54, 58, 60, 63]), 'Cm7b5/Gb'); // Gb Bb C Eb: Cm7b5/Gb ed Ebm6/Gb, prima m7b5
  assert.strictEqual(T.chordSymbol([48, 50, 55]), 'Csus2');
  assert.strictEqual(T.chordSymbol([55, 60, 62]), 'Gsus4'); // G C D = Gsus4 e anche Csus2 con il Sol sotto: la tonica è il basso
  assert.strictEqual(T.chordSymbol([50, 55, 60]), 'Csus2/D'); // D G C: nessuna tonica sul basso, sus2 prima di sus4
  assert.strictEqual(T.chordSymbol([48, 52, 55, 62]), 'Cadd9');
  assert.strictEqual(T.chordSymbol([48, 52, 55, 57]), 'C6');
  assert.strictEqual(T.chordSymbol([48, 52, 55, 58, 62]), 'C9');
  assert.strictEqual(T.chordSymbol([48, 52, 55, 57, 62]), 'C6/9');
  assert.strictEqual(T.chordSymbol([48, 53, 55, 58]), 'C7sus4');
  assert.strictEqual(T.chordSymbol([48, 51, 55, 57]), 'Cm6');
  assert.strictEqual(T.chordSymbol([48, 52, 55, 60]), null); // il Do due volte
  assert.strictEqual(T.chordSymbol([48, 52]), null);

  // chordInfo(pc, tipo, base, rivolto)
  assert.deepStrictEqual(T.chordInfo(0, 'maj', 60, 1), { symbol: 'C/E', rootName: 'C', pitches: ['E4', 'G4', 'C5'], nameIt: 'Do maggiore', midis: [64, 67, 72], notes: ['E', 'G', 'C'], notesIt: ['Mi', 'Sol', 'Do'], inversion: 1, inversionIt: 'primo rivolto', readAs: null });
  assert.strictEqual(T.chordInfo(0, 'maj', 60, 2).symbol, 'C/G');
  assert.strictEqual(T.chordInfo(0, 'maj', 60, 2).inversionIt, 'secondo rivolto');
  assert.strictEqual(T.chordInfo(7, '7', 48, 3).inversionIt, 'terzo rivolto');
  assert.strictEqual(T.chordInfo(0, 'maj', 60, 3), null); // la triade non ha terzo rivolto
  assert.strictEqual(T.chordInfo(0, 'maj', 60, -1), null);
  assert.strictEqual(T.chordInfo(0, '6', 60, 1).symbol, 'C6/E');
  assert.strictEqual(T.chordInfo(0, '6', 60, 1).readAs, 'Am7/E'); // le stesse note si leggono anche così (regola del riconoscimento)
  assert.strictEqual(T.chordInfo(0, 'dim7', 48, 1).symbol, 'Cdim7/Eb');
  assert.strictEqual(T.chordInfo(0, 'dim7', 48, 1).readAs, 'Ebdim7');
  assert.strictEqual(T.chordInfo(0, 'dim7', 48, 1).nameIt, 'Do diminuito di settima');
  T.CHORD_TYPES.forEach((c) => { for (let pc = 0; pc < 12; pc++) for (let inv = 0; inv <= T.maxInversion(c.id); inv++) {
    const i = T.chordInfo(pc, c.id, 48, inv), tag = c.id + ' ' + pc + ' ' + inv, bass = refChordNames(NAMES[pc], c.id)[inv];
    assert.deepStrictEqual(i.midis, T.chordMidis(48 + pc, c.id, inv), tag);
    assert.strictEqual(i.symbol, NAMES[pc] + c.suffix + (inv ? '/' + refBassName(NAMES[pc], c.id, inv) : ''), tag);
    assert.strictEqual(i.inversion, inv, tag);
    assert.strictEqual(i.inversionIt, T.INVERSIONS_IT[inv], tag);
    const names = refChordNames(NAMES[pc], c.id), order = c.intervals.map((v, k) => ({ v: v + (k < inv ? 12 : 0), n: names[k] })).sort((x, y) => x.v - y.v).map((x) => x.n);
    assert.deepStrictEqual(i.notes, order, 'notes dal basso, una lettera per grado ' + tag);
    assert.deepStrictEqual(i.notesIt, order.map((n) => T.syllableOf(n)), tag);
    assert.strictEqual(i.notes[0], bass, tag);
    // readAs: come lo leggerebbe chordSymbol, solo se diverso da quello scelto
    assert.strictEqual(i.readAs, T.chordSymbol(i.midis) === i.symbol ? null : T.chordSymbol(i.midis), tag);
  } });
}

// --- gruppo da suonare ora: i bersagli ancora da suonare sul primo battito rimasto
{
  const tg = T.buildTargets(T.parseExercise('g4/q e4/q | g4/q'), T.parseExercise('c3+e3+g3/h | c3+e3+g3/q'));
  // ordine: accordo@0, G@0, E@1, accordo@2, G@2
  const pend = () => tg.map(() => ({ status: 'pending' }));
  assert.deepStrictEqual(T.focusOf(tg, pend()), [0, 1]);
  let r = pend(); r[0].status = 'ok';
  assert.deepStrictEqual(T.focusOf(tg, r), [1]);
  r[1].status = 'late';
  assert.deepStrictEqual(T.focusOf(tg, r), [2]);
  r[2].status = 'missed';
  assert.deepStrictEqual(T.focusOf(tg, r), [3, 4]);
  r = pend(); r[1].status = 'ok'; // la mano destra può arrivare prima
  assert.deepStrictEqual(T.focusOf(tg, r), [0]);
  tg.forEach((_, i) => { r[i].status = 'ok'; });
  assert.deepStrictEqual(T.focusOf(tg, r), []);
  assert.deepStrictEqual(T.focusOf([], []), []);

  // si parte con una qualsiasi nota del primo gruppo (accordo o melodia), non con le altre
  const [C3, E3, G3, G4, E4] = [48, 52, 55, 67, 64];
  [C3, E3, G3, G4].forEach((m) => assert.strictEqual(T.startsOn(null, tg, m), true, 'parte con ' + m));
  assert.strictEqual(T.startsOn(null, tg, E4), false);

  // guida: nel gruppo ci sono tutte le note dell'accordo e della melodia; «dopo» è il gruppo seguente
  assert.deepStrictEqual(T.keyGuide(tg, pend(), null, 0), { now: [C3, E3, G3, G4], next: [E4] });
  r = pend(); r[0].status = 'ok'; r[1].status = 'ok'; r[2].status = 'ok';
  assert.deepStrictEqual(T.keyGuide(tg, r, null, 0), { now: [C3, E3, G3, G4], next: [] }); // accordo e G alla battuta 2: nessun gruppo dopo
  // a tempo: prima del limite solo «dopo»
  assert.deepStrictEqual(T.keyGuide(tg, pend(), -1, 0.2), { now: [], next: [C3, E3, G3, G4] });
  assert.deepStrictEqual(T.keyGuide(tg, pend(), -0.2, 0.2), { now: [C3, E3, G3, G4], next: [E4] });
  // una nota presente sia nel gruppo «ora» sia in «dopo» non compare due volte nello stesso elenco
  const dup = T.buildTargets(T.parseExercise('g4/q g4/q'), T.parseExercise('g3+b3+d4/q g3+b3+d4/q'));
  assert.deepStrictEqual(T.keyGuide(dup, dup.map(() => ({ status: 'pending' })), null, 0).now, [55, 59, 62, 67]);
}

// --- sessioni con accordi: le note di un accordo devono arrivare entro la finestra (80 ms), in qualsiasi ordine
{
  const MEL = 'g4/q e4/8 c4/8 | g4/8 g4/8 e4/8 c4/8 | g4/q c4/q';
  const BAS = 'c3+e3+g3/h | c3+e3+g3/h | c3+e3+g3/h';
  const tg = T.buildTargets(T.parseExercise(MEL), T.parseExercise(BAS));
  const ix = (part, beat) => tg.findIndex((t) => t.part === part && t.beat === beat);
  const [CH0, G0, E1] = [ix('bass', 0), ix('melody', 0), ix('melody', 1)];
  const [C3, E3, G3, G4, E4] = [48, 52, 55, 67, 64];
  assert.strictEqual(T.CHORD_WINDOW_MS, 80);
  assert.deepStrictEqual([CH0, G0, E1], [0, 1, 2]);

  // aspetta: mano destra e sinistra in qualsiasi ordine, l'accordo si completa con la terza nota
  {
    const s = new T.WaitSession(tg);
    assert.strictEqual(s.press(E3, 0).type, 'partial');
    assert.strictEqual(s.press(C3, 10).type, 'partial');
    assert.strictEqual(s.index, 0); // l'accordo non è finito
    const m = s.press(G4, 20);
    assert.deepStrictEqual([m.type, m.index], ['ok', G0]); // la melodia vale da sola
    assert.strictEqual(s.index, 0);
    const c = s.press(G3, 30);
    assert.deepStrictEqual([c.type, c.index], ['ok', CH0]);
    assert.strictEqual(s.results[CH0].status, 'ok');
    assert.strictEqual(s.index, 2); // si passa al battito dopo
    assert.strictEqual(s.press(C3, 40).type, 'wrong'); // il gruppo ora è solo E4: l'accordo del battito 2 non è ancora da suonare
  }
  // la finestra: la nota più vecchia di 80 ms non conta più (80 esatti sì)
  {
    const s = new T.WaitSession(tg);
    s.press(C3, 0); s.press(E3, 50);
    const late = s.press(G3, 120);
    assert.strictEqual(late.type, 'partial'); // C3 è caduta, restano E3 e G3
    assert.strictEqual(s.results[CH0].status, 'pending');
    assert.strictEqual(s.press(C3, 130).type, 'ok'); // E3 è di 80 ms prima: ancora valida
  }
  // una nota estranea: errore, i progressi restano; `expected` elenca le note che mancano al gruppo
  {
    const s = new T.WaitSession(tg);
    s.press(C3, 0);
    const w = s.press(62, 10);
    assert.strictEqual(w.type, 'wrong');
    assert.deepStrictEqual(w.expected, [E3, G3, G4]);
    assert.deepStrictEqual(s.results[CH0].wrong, [62]);
    assert.strictEqual(s.press(E3, 20).type, 'partial');
    assert.strictEqual(s.press(G3, 30).type, 'ok');
  }
  // senza istante (come nei test sopra) non c'è finestra; una nota sola segue la regola di sempre
  {
    const s = new T.WaitSession(tg);
    [C3, E3, G3, G4].forEach((m) => s.press(m));
    assert.strictEqual(s.index, 2);
    assert.strictEqual(s.press(E4).type, 'ok');
    const s1 = new T.WaitSession(T.targetsOf(T.parseExercise('g4/q')));
    assert.deepStrictEqual(s1.press(60).expected, [67]);
  }
  // un brano intero: ogni bersaglio conta una volta
  {
    const s = new T.WaitSession(tg);
    tg.forEach((t, i) => t.midis.forEach((m, k) => s.press(m, i * 1000 + k)));
    assert.ok(s.finished);
    assert.strictEqual(T.summary(s).total, tg.length);
    assert.strictEqual(T.summary(s).ok, tg.length);
    assert.strictEqual(s.press(C3, 99999).type, 'extra');
  }

  // a tempo: 60 bpm, primo battito a 10000, tolleranza 100 ms
  const mk2 = () => new T.TimedSession(tg, { bpm: 60, startMs: 10000, tolMs: 100 });
  const at2 = (i) => 10000 + tg[i].beat * 1000;
  {
    // l'offset dell'accordo è quello dell'ultima nota, che lo completa; la melodia ha il suo
    const s = mk2();
    assert.strictEqual(s.press(C3, at2(CH0) + 5).type, 'partial');
    assert.strictEqual(s.press(E3, at2(CH0) + 20).type, 'partial');
    const m = s.press(G4, at2(CH0) + 25);
    assert.deepStrictEqual([m.type, m.index, m.offsetMs], ['ok', G0, 25]);
    const c = s.press(G3, at2(CH0) + 60);
    assert.deepStrictEqual([c.type, c.index, c.offsetMs], ['ok', CH0, 60]);
    assert.strictEqual(s.results[CH0].offsetMs, 60);
    assert.strictEqual(s.results[G0].offsetMs, 25);
  }
  {
    // accordo in ritardo: lo stato viene dall'ultima nota
    const s = mk2();
    s.press(C3, at2(CH0) + 120); s.press(E3, at2(CH0) + 150);
    const c = s.press(G3, at2(CH0) + 190);
    assert.deepStrictEqual([c.type, c.offsetMs], ['late', 190]);
    // in anticipo
    const e = mk2();
    e.press(E3, at2(CH0) - 200); e.press(C3, at2(CH0) - 170);
    assert.strictEqual(e.press(G3, at2(CH0) - 150).type, 'early');
  }
  {
    // accordo non «insieme»: le note troppo vecchie cadono e l'accordo si completa solo con tre note entro 80 ms
    const s = mk2(), t0 = at2(CH0);
    s.press(C3, t0); s.press(E3, t0 + 50);
    assert.strictEqual(s.press(G3, t0 + 200).type, 'partial');
    assert.strictEqual(s.results[CH0].status, 'pending');
    s.press(C3, t0 + 210);
    const c = s.press(E3, t0 + 220);
    assert.deepStrictEqual([c.type, c.offsetMs], ['late', 220]);
  }
  {
    // accordo mancato: scade dopo mezzo battito (il prossimo battito è 1 battito dopo), la melodia suonata resta valida
    const s = mk2();
    s.press(G4, at2(G0));
    assert.strictEqual(s.tick(at2(CH0) + 300), false); // con la scadenza calcolata sul battito dopo, non su uno stesso battito
    assert.strictEqual(s.results[CH0].status, 'pending');
    assert.strictEqual(s.tick(at2(CH0) + 600), true);
    assert.strictEqual(s.results[CH0].status, 'missed');
    assert.strictEqual(s.results[G0].status, 'ok');
    // l'E4 del battito dopo ora si può suonare
    assert.strictEqual(s.press(E4, at2(E1)).type, 'ok');
  }
  {
    // finché il gruppo del battito 0 non è risolto, una nota del battito dopo è un errore
    const s = mk2();
    const w = s.press(E4, at2(CH0) + 10);
    assert.strictEqual(w.type, 'wrong');
    assert.deepStrictEqual(w.expected, [C3, E3, G3, G4]);
    assert.deepStrictEqual(s.results[CH0].wrong, [E4]);
  }
  {
    // un brano suonato a tempo: ogni bersaglio conta una volta
    const s = mk2();
    tg.forEach((t, i) => t.midis.forEach((m, k) => s.press(m, at2(i) + 10 + k * 5)));
    s.tick(at2(tg.length - 1) + 10000); // le note lunghe finali sono state tenute
    assert.ok(s.finished);
    const sum = T.summary(s);
    assert.deepStrictEqual([sum.total, sum.ok, sum.wrong], [tg.length, tg.length, 0]);
  }
}

// --- impostazioni salvate: si accetta solo ciò che è valido, il resto si scarta senza rompere nulla
{
  const ok = { exercise: 'Scala di C', mode: 'timed', bpm: 80, tol: 120, calib: -15, metro: false, sound: true, guide: false, keys: 61, tab: 'teoria', open: { Spartito: false, Tastiera: true } };
  assert.deepStrictEqual(T.sanitizeSettings(JSON.stringify(ok)), ok); // tutto valido: round-trip identico
  assert.deepStrictEqual(T.sanitizeSettings(null), {});            // niente salvato
  assert.deepStrictEqual(T.sanitizeSettings(undefined), {});
  assert.deepStrictEqual(T.sanitizeSettings('{non json'), {});     // JSON rotto
  assert.deepStrictEqual(T.sanitizeSettings('[1,2]'), {});         // non è un oggetto
  assert.deepStrictEqual(T.sanitizeSettings(JSON.stringify({ ...ok, chordclef: 'bass', chordSel: { clef: 'treble' } })), ok); // chiavi sconosciute (es. la vecchia scelta della chiave degli accordi): ignorate senza errori
  assert.deepStrictEqual(T.sanitizeSettings('42'), {});
  // ogni campo non valido si scarta, gli altri restano
  const bad = { exercise: '', mode: 'boh', bpm: 999, tol: 'cento', calib: null, metro: 'si', sound: 1, guide: true, keys: 50, tab: 'altro', open: 'x', extra: 1 };
  assert.deepStrictEqual(T.sanitizeSettings(JSON.stringify(bad)), { guide: true });
  // limiti: dentro si tiene, fuori si scarta (bpm 40-160, tolleranza 30-250)
  T.KEYBOARD_SIZES.forEach((n) => assert.strictEqual(T.sanitizeSettings(JSON.stringify({ keys: n })).keys, n));
  [[40, true], [160, true], [39, false], [161, false]].forEach(([v, keep]) => assert.strictEqual('bpm' in T.sanitizeSettings(JSON.stringify({ bpm: v })), keep, 'bpm ' + v));
  [[30, true], [250, true], [29, false], [251, false]].forEach(([v, keep]) => assert.strictEqual('tol' in T.sanitizeSettings(JSON.stringify({ tol: v })), keep, 'tol ' + v));
  // quali note suona il sito nella prova a tempo: solo i quattro valori noti
  ['none', 'all', 'right', 'left'].forEach((v) => assert.strictEqual(T.sanitizeSettings(JSON.stringify({ plays: v })).plays, v, 'plays ' + v));
  ['boh', 1, null, ''].forEach((v) => assert.ok(!('plays' in T.sanitizeSettings(JSON.stringify({ plays: v }))), 'plays non valido ' + v));
  // nelle sezioni aperte/chiuse contano solo i booleani
  assert.deepStrictEqual(T.sanitizeSettings(JSON.stringify({ open: { A: true, B: 'x', C: false } })).open, { A: true, C: false });
}

// --- ripartire da un punto: le note prima della battuta scelta sono «skipped» e non contano
{
  const from = 4; // un battito in mezzo al brano di SRC (la 3ª battuta inizia al battito 4)
  const idx = targets.findIndex((t) => t.beat >= from);
  const before = targets.filter((t) => t.beat < from).length;
  assert.ok(before > 0 && idx === before);

  const w = new T.WaitSession(targets, { fromBeat: from });
  assert.deepStrictEqual(w.results.map((r) => r.status === 'skipped'), targets.map((t) => t.beat < from));
  assert.strictEqual(w.index, idx); // la prima nota da suonare è la prima dopo il punto
  assert.deepStrictEqual(T.focusOf(w.targets, w.results), [idx]);
  assert.strictEqual(w.press(targets[idx].midi).type, 'ok');
  targets.slice(idx + 1).forEach((t) => assert.strictEqual(w.press(t.midi).type, 'ok'));
  assert.ok(w.finished);
  const sw = T.summary(w);
  assert.deepStrictEqual([sw.total, sw.skipped, sw.ok], [targets.length - before, before, targets.length - before]); // il totale non conta le saltate
  assert.strictEqual(new T.WaitSession(targets).results.every((r) => r.status === 'pending'), true); // senza fromBeat nulla cambia

  // a tempo: startMs resta l'istante del battito 0, la partenza (goMs) è quella del battito `from`; la conta iniziale finisce lì
  const ts = new T.TimedSession(targets, { bpm: 60, startMs: 10000, tolMs: 100, fromBeat: from });
  assert.strictEqual(ts.goMs, 10000 + from * 1000);
  assert.strictEqual(ts.timeOf(idx), 10000 + targets[idx].beat * 1000); // gli istanti attesi non si spostano
  assert.strictEqual(ts.press(targets[idx].midi, ts.goMs - 3000).type, 'ignored'); // conta iniziale
  assert.strictEqual(ts.results[idx].status, 'pending');
  assert.strictEqual(ts.tick(ts.goMs - 100), false); // le saltate non diventano «mancate» col tempo
  assert.strictEqual(ts.results.slice(0, idx).every((r) => r.status === 'skipped'), true);
  targets.slice(idx).forEach((t, k) => assert.strictEqual(ts.press(t.midi, ts.timeOf(idx + k) + 10).type, 'ok'));
  ts.tick(ts.timeOf(targets.length - 1) + 1000); // l'ultima nota è stata tenuta
  assert.ok(ts.finished);
  const st = T.summary(ts);
  assert.deepStrictEqual([st.total, st.skipped, st.ok, st.missed], [targets.length - before, before, targets.length - before, 0]);
  assert.ok(Math.abs(st.meanOffsetMs - 10) < 1e-9);
  assert.strictEqual(new T.TimedSession(targets, { bpm: 60, startMs: 10000, tolMs: 100 }).goMs, 10000); // senza fromBeat parte dal battito 0

  // la nota che fa partire è la prima dopo il punto, non quella d'inizio brano
  assert.strictEqual(T.startsOn(null, targets, targets[idx].midi, from), true);
  assert.strictEqual(T.startsOn(null, targets, targets[0].midi, from), targets[0].midi === targets[idx].midi);
  assert.strictEqual(T.startsOn(null, targets, targets[idx + 1].midi, from), targets[idx + 1].midi === targets[idx].midi);
  assert.deepStrictEqual(T.firstGroup(targets, from).map((t) => t.beat), [targets[idx].beat]);
  assert.deepStrictEqual(T.firstGroup(targets, 0), [targets[0]]);
  assert.deepStrictEqual(T.firstGroup(targets, 999), []); // oltre la fine: nessuna nota
  assert.strictEqual(T.startsOn(null, targets, targets[0].midi, 999), false);
}

// --- inizio di una battuta: bars = battito di inizio di ciascuna, numeri di battuta da 1 (come li vede l'utente)
{
  const bars = [0, 2, 4, 7]; // la penultima battuta dura 3 battiti (non tutte uguali: anacrusi, cambi di tempo)
  assert.strictEqual(T.beatOfBar(bars, 1), 0);
  assert.strictEqual(T.beatOfBar(bars, 3), 4);
  assert.strictEqual(T.beatOfBar(bars, 4), 7);
  assert.strictEqual(T.beatOfBar(bars, 0), 0);   // sotto il minimo: la prima
  assert.strictEqual(T.beatOfBar(bars, 99), 7);  // sopra il massimo: l'ultima
  assert.strictEqual(T.beatOfBar(bars, 2.7), 2); // decimali: si arrotonda per difetto
  assert.strictEqual(T.beatOfBar(bars, NaN), 0); // campo vuoto
  assert.strictEqual(T.beatOfBar([], 1), 0);
}

// --- conta iniziale: numeri che scendono (4 3 2 1) e poi «via»; il primo click è a firstMs, uno per battito
{
  const first = 5000, beat = 500, n = 4;
  assert.strictEqual(T.countdownAt(first - 50, first, beat, n), 4); // prima del primo click mostra già 4
  assert.strictEqual(T.countdownAt(first, first, beat, n), 4);
  assert.strictEqual(T.countdownAt(first + beat - 1, first, beat, n), 4);
  assert.strictEqual(T.countdownAt(first + beat, first, beat, n), 3);
  assert.strictEqual(T.countdownAt(first + 2 * beat, first, beat, n), 2);
  assert.strictEqual(T.countdownAt(first + 3 * beat + 499, first, beat, n), 1);
  assert.strictEqual(T.countdownAt(first + 4 * beat, first, beat, n), 0); // è il «via»: la nota va suonata ora
  assert.strictEqual(T.countdownAt(first + 99 * beat, first, beat, n), 0);
  assert.strictEqual(T.countdownAt(first, first, beat, 0), 0); // senza conta niente numeri
}

// --- suoni della conta: un tono per battito della conta, uguale per tutti, poi un tono diverso (più acuto e lungo) sul «Via!»; dopo, niente (ci pensa il metronomo)
{
  const n = 4;
  const count = [0, 1, 2, 3].map((k) => T.countInCue(k, n));
  count.forEach((c) => assert.ok(c && c.freq > 0 && c.dur > 0, 'tono della conta'));
  assert.ok(count.every((c) => c.freq === count[0].freq && c.dur === count[0].dur), 'i battiti della conta suonano tutti uguali');
  const go = T.countInCue(n, n);
  assert.ok(go.freq > count[0].freq, 'il «Via!» è più acuto');
  assert.ok(go.dur > count[0].dur, 'il «Via!» è più lungo');
  assert.strictEqual(T.countInCue(n + 1, n), null);
  assert.strictEqual(T.countInCue(99, n), null);
  assert.deepStrictEqual(T.countInCue(0, 0), go); // senza conta c'è solo il «Via!»
}

// --- clic sullo spartito: quale battuta c'è sotto il punto (coordinate dello SVG); bars = [{left,right,top,bottom}]
{
  const bars = [
    { left: 10, right: 110, top: 20, bottom: 80 }, { left: 110, right: 210, top: 20, bottom: 80 },
    { left: 10, right: 110, top: 200, bottom: 260 },
  ];
  assert.strictEqual(T.barAt(bars, 50, 50), 0);
  assert.strictEqual(T.barAt(bars, 150, 50), 1);
  assert.strictEqual(T.barAt(bars, 50, 230), 2);
  assert.strictEqual(T.barAt(bars, 50, 90, 20), 0);   // sotto il rigo, tra le note e i nomi: margine verticale
  assert.strictEqual(T.barAt(bars, 50, 90, 0), -1);
  assert.strictEqual(T.barAt(bars, 300, 50), -1);     // fuori
  assert.strictEqual(T.barAt(bars, 50, 150), -1);     // tra due righe
  assert.strictEqual(T.barAt([], 50, 50), -1);
  assert.strictEqual(T.barAt(null, 50, 50), -1);      // senza riquadri (OSMD non li ha dati)
}

// --- impostazioni: conta iniziale 1-8 battiti, intera
{
  assert.strictEqual(T.sanitizeSettings(JSON.stringify({ count: 4 })).count, 4);
  [[1, true], [8, true], [0, false], [9, false], [2.5, false], ['4', false]].forEach(([v, keep]) => assert.strictEqual('count' in T.sanitizeSettings(JSON.stringify({ count: v })), keep, 'count ' + v));
}

// --- durate delle note (tabella per la scheda Teoria): coerente con il parsing degli esercizi, ognuna è la metà della precedente
{
  assert.deepStrictEqual(T.DURATIONS.map((d) => d.nameIt), ['semibreve', 'minima', 'semiminima', 'croma', 'semicroma']);
  assert.strictEqual(new Set(T.DURATIONS.map((d) => d.id)).size, T.DURATIONS.length);
  T.DURATIONS.forEach((d, i) => {
    assert.strictEqual(T.parseToken('c4/' + d.id).beats, d.beats, d.nameIt);            // stessa durata che usano gli esercizi
    assert.strictEqual(T.parseToken('c4/' + d.id + '.').beats, d.beats * 1.5, d.nameIt); // puntata = +metà
    assert.strictEqual(T.parseToken('r/' + d.id).beats, d.beats, 'pausa ' + d.nameIt);
    assert.ok(d.nameEn && d.restIt, d.nameIt);
    if (i) assert.strictEqual(d.beats, T.DURATIONS[i - 1].beats / 2, d.nameIt);
  });
  assert.strictEqual(T.DURATIONS.find((d) => d.beats === 2).nameIt, 'minima'); // la «nota da due tempi»
}

// --- impostazioni: argomento di Teoria aperto (testo breve, la pagina controlla che esista)
{
  assert.strictEqual(T.sanitizeSettings(JSON.stringify({ topic: 'durate' })).topic, 'durate');
  ['', 5, null, 'x'.repeat(41)].forEach((v) => assert.strictEqual('topic' in T.sanitizeSettings(JSON.stringify({ topic: v })), false, 'topic ' + v));
}

// --- bersagli dalle note lette da OSMD (un passo del cursore = un istante con le sue note; durate e istanti in frazioni di semibreve)
{
  // costruisce i passi di OSMD dagli stessi spartiti scritti a mano: righe in ordine melodia poi basso, un passo per istante
  const stepsOf = (treble, bass) => {
    const by = new Map();
    const add = (ms, staff) => ms.flat().forEach((ev) => {
      const time = ev.beat / 4;
      if (!by.has(time)) by.set(time, { time, notes: [] });
      if (ev.rest) by.get(time).notes.push({ rest: true, length: ev.beats / 4, staff });
      else ev.midis.forEach((m) => by.get(time).notes.push({ halfTone: m - 12, length: ev.beats / 4, staff }));
    });
    add(treble, 1); if (bass) add(bass, 2);
    return [...by.values()].sort((a, b) => a.time - b.time);
  };
  const shape = (tg) => tg.map((t) => ({ midi: t.midi, midis: t.midis, chord: t.chord, beat: t.beat, beats: t.beats, part: t.part }));

  const SC = 'c4/q d4/q | e4/q f4/q | g4/q a4/q | b4/q c5/q';
  assert.deepStrictEqual(shape(T.targetsFromSteps(stepsOf(T.parseExercise(SC)))), shape(T.buildTargets(T.parseExercise(SC), null)));

  // due mani, accordi, note puntate, pause: stesso risultato di buildTargets (basso prima a parità di battito, part, midis ordinati)
  const MEL = 'g4/q. e4/8 | g4/8 g4/8 e4/q | g4/q r/8 c4/8';
  const BAS = 'c3+e3+g3/h | r/q c3+g3/q | c3+e3+g3/h';
  assert.deepStrictEqual(
    shape(T.targetsFromSteps(stepsOf(T.parseExercise(MEL), T.parseExercise(BAS)))),
    shape(T.buildTargets(T.parseExercise(MEL), T.parseExercise(BAS)))
  );

  // altezze: halfTone di OSMD è il MIDI meno 12 (C4 = 48 per OSMD, 60 per noi)
  const one = T.targetsFromSteps([{ time: 0, notes: [{ halfTone: 48, length: 0.25, staff: 1 }] }]);
  assert.strictEqual(one[0].midi, 60);
  assert.deepStrictEqual(one[0].midis, [60]);
  assert.strictEqual(one[0].chord, false);
  assert.strictEqual(one[0].beat, 0);
  assert.strictEqual(one[0].beats, 1); // un quarto di semibreve = 1 battito (semiminima)
  assert.strictEqual(one[0].part, 'melody');

  // accordo: note ordinate dalla più bassa, midi = la più bassa, anche se arrivano in disordine
  const ch = T.targetsFromSteps([{ time: 0, notes: [{ halfTone: 55, length: 0.5, staff: 1 }, { halfTone: 48, length: 0.5, staff: 1 }, { halfTone: 52, length: 0.5, staff: 1 }] }]);
  assert.strictEqual(ch.length, 1);
  assert.deepStrictEqual(ch[0].midis, [60, 64, 67]);
  assert.strictEqual(ch[0].midi, 60);
  assert.strictEqual(ch[0].chord, true);

  // le pause non sono bersagli; un passo di sole pause non produce nulla
  assert.deepStrictEqual(T.targetsFromSteps([{ time: 0, notes: [{ rest: true, length: 0.25, staff: 1 }] }]), []);
  assert.deepStrictEqual(T.targetsFromSteps([]), []);

  // una nota legata alla precedente non va suonata di nuovo
  const tie = T.targetsFromSteps([
    { time: 0, notes: [{ halfTone: 48, length: 0.25, staff: 1 }] },
    { time: 0.25, notes: [{ halfTone: 48, length: 0.25, staff: 1, tiedFrom: true }] },
    { time: 0.5, notes: [{ halfTone: 50, length: 0.25, staff: 1 }] },
  ]);
  assert.deepStrictEqual(tie.map((t) => t.beat), [0, 2]);

  // istanti uguali scritti con arrotondamenti diversi restano lo stesso battito: i due righi si raggruppano come un accordo solo se coincidono
  const f = T.targetsFromSteps([
    { time: 0.1 + 0.2, notes: [{ halfTone: 48, length: 0.25, staff: 1 }, { halfTone: 36, length: 0.25, staff: 2 }] },
  ]);
  assert.strictEqual(f[0].beat, f[1].beat);
  assert.strictEqual(f[0].beat, 1.2);

  // in ogni caso basso prima della melodia a parità di battito, anche se nel passo la melodia è elencata prima
  assert.deepStrictEqual(f.map((t) => t.part), ['bass', 'melody']);

  // ogni bersaglio dice da quale passo (indice in steps) e da quale rigo viene, per ritrovare le note disegnate
  const where = T.targetsFromSteps([
    { time: 0, notes: [{ rest: true, length: 0.25, staff: 1 }, { halfTone: 36, length: 0.25, staff: 2 }] },
    { time: 0.25, notes: [{ halfTone: 48, length: 0.25, staff: 1 }, { halfTone: 52, length: 0.25, staff: 1 }, { halfTone: 36, length: 0.25, staff: 2 }] },
  ]);
  assert.deepStrictEqual(where.map((t) => [t.step, t.staff, t.part]), [[0, 2, 'bass'], [1, 2, 'bass'], [1, 1, 'melody']]);

  // dati incompleti: errore leggibile, non un bersaglio con NaN
  assert.throws(() => T.targetsFromSteps([{ time: 0, notes: [{ length: 0.25, staff: 1 }] }]), /altezza/);
  assert.throws(() => T.targetsFromSteps([{ time: 0, notes: [{ halfTone: 48, staff: 1 }] }]), /durata/);
  assert.throws(() => T.targetsFromSteps([{ notes: [{ halfTone: 48, length: 0.25, staff: 1 }] }]), /istante/);
}

// --- note lunghe: vanno tenute premute (a tempo), un accordo da 4/4 rilasciato subito non è corretto
{
  const C3 = 48, E3 = 52, G3 = 55, G4 = 67;
  // 60 bpm: 1 battito = 1000 ms, primo battito a 10000; accordo intero (4 battiti) poi una semiminima
  const tg = [
    { midi: C3, midis: [C3, E3, G3], chord: true, beat: 0, beats: 4, part: 'bass' },
    { midi: G4, midis: [G4], chord: false, beat: 4, beats: 1, part: 'melody' },
  ];
  const mk3 = (o = {}) => new T.TimedSession(tg, { bpm: 60, startMs: 10000, tolMs: 100, ...o });
  const chord = (s, t = 10000) => { s.press(C3, t); s.press(E3, t + 10); return s.press(G3, t + 20); };
  assert.strictEqual(T.HOLD_MIN_BEATS, 1);
  assert.strictEqual(T.HOLD_FRACTION, 0.75);
  {
    // rilasciato subito: preso a tempo ma non tenuto, non vale come corretto
    const s = mk3();
    assert.strictEqual(chord(s).type, 'ok');
    const r = s.release(E3, 10150);
    assert.deepStrictEqual([r.type, r.index, r.heldMs, r.neededMs], ['short', 0, 150, 3000]); // tenuto 150 ms dall'istante atteso; serve il 75% di 4000 ms
    assert.strictEqual(s.results[0].status, 'short');
    assert.strictEqual(s.results[0].offsetMs, 20); // l'attacco resta misurato
    s.press(G4, 14000);
    s.tick(14750); // anche la semiminima finale va tenuta
    assert.ok(s.finished);
    const m = T.summary(s);
    assert.deepStrictEqual([m.ok, m.short, m.missed, m.total], [1, 1, 0, 2]);
  }
  {
    // basta lasciare una sola nota dell'accordo
    const s = mk3();
    chord(s);
    assert.strictEqual(s.release(C3, 11000).type, 'short');
  }
  {
    // tenuto fino al 75% della durata: il rilascio dopo è lecito, e la sessione non finisce prima
    const s = new T.TimedSession(tg.slice(0, 1), { bpm: 60, startMs: 10000, tolMs: 100 });
    chord(s);
    assert.strictEqual(s.finished, false); // l'accordo è ancora da tenere
    assert.strictEqual(s.tick(12999), false);
    assert.strictEqual(s.finished, false);
    s.tick(13000);
    assert.ok(s.finished);
    assert.strictEqual(s.release(E3, 13500), null); // già valutato
    assert.strictEqual(s.results[0].status, 'ok');
  }
  {
    // rilascio proprio al 75%: va bene
    const s = mk3();
    chord(s);
    assert.strictEqual(s.release(G3, 13000), null);
    assert.strictEqual(s.results[0].status, 'ok');
  }
  {
    // la durata si misura dall'istante atteso, non da quello della pressione: un attacco in anticipo non accorcia l'impegno
    const s = mk3();
    chord(s, 9850);
    assert.strictEqual(s.release(C3, 12500).type, 'short'); // 2650 ms dopo l'attacco ma prima del 75% dell'istante atteso
  }
  {
    // la semiminima (1 battito, HOLD_MIN_BEATS) va tenuta il 75%: rilasciata subito diventa short, tenuta 750 ms va bene
    const s = mk3();
    chord(s);
    assert.strictEqual(s.press(G4, 14000).type, 'ok');
    const r = s.release(G4, 14010);
    assert.deepStrictEqual([r.type, r.index, r.neededMs], ['short', 1, 750]);
    assert.strictEqual(s.results[1].status, 'short');
    const s2 = mk3();
    chord(s2);
    s2.press(G4, 14000);
    assert.strictEqual(s2.release(G4, 14750), null);
    assert.strictEqual(s2.results[1].status, 'ok');
  }
  {
    // la croma (sotto HOLD_MIN_BEATS) non ha obbligo di tenuta
    const tc = [{ midi: G4, midis: [G4], chord: false, beat: 0, beats: 0.5, part: 'melody' }];
    const s = new T.TimedSession(tc, { bpm: 60, startMs: 10000, tolMs: 100 });
    assert.strictEqual(s.press(G4, 10000).type, 'ok');
    assert.strictEqual(s.release(G4, 10010), null);
    assert.strictEqual(s.results[0].status, 'ok');
  }
  {
    // una nota rilasciata prima che l'accordo sia completo non conta più per l'accordo
    const s = mk3();
    s.press(C3, 10000);
    assert.strictEqual(s.release(C3, 10010), null);
    assert.strictEqual(s.press(E3, 10020).type, 'partial');
    const p = s.press(G3, 10030);
    assert.deepStrictEqual([p.type, p.missing], ['partial', [C3]]);
    assert.strictEqual(s.press(C3, 10040).type, 'ok');
  }
  {
    // note estranee o mai valutate: nessun effetto
    const s = mk3();
    assert.strictEqual(s.release(60, 10000), null);
    chord(s);
    assert.strictEqual(s.release(60, 10100), null);
    assert.strictEqual(s.results[0].status, 'ok');
  }
  {
    // holdFraction 0 spegne il controllo
    const s = mk3({ holdFraction: 0 });
    chord(s);
    assert.strictEqual(s.release(E3, 10100), null);
    assert.strictEqual(s.results[0].status, 'ok');
  }
  {
    // un accordo mancato non ha tenuta
    const s = mk3();
    s.tick(12001);
    assert.strictEqual(s.results[0].status, 'missed');
    assert.strictEqual(s.release(C3, 12100), null);
  }
  {
    // «aspetta» non ha tempo: nessun rilascio da valutare
    const s = new T.WaitSession(tg);
    s.press(C3, 0); s.press(E3, 10); s.press(G3, 20);
    assert.strictEqual(s.release(E3, 30), null);
    assert.strictEqual(s.results[0].status, 'ok');
  }
}

// --- punteggio e stelle a fine prova
{
  const sm = (o) => Object.assign({ total: 0, ok: 0, early: 0, late: 0, short: 0, missed: 0, wrong: 0 }, o);
  // a tempo: ogni nota vale 1 se a tempo, W_PARTIAL se presto/tardi/rilasciata presto, 0 se mancata; ogni nota sbagliata toglie WRONG_PENALTY
  const { PARTIAL_WEIGHT: PW, WRONG_PENALTY: WP, STAR_MIN } = T.GRADE;
  const pct = (points, total) => Math.round(100 * Math.max(0, points) / total);
  {
    const g = T.grade(sm({ total: 10, ok: 10 }), 'timed');
    assert.strictEqual(g.percent, 100);
    assert.strictEqual(g.stars, 3);
  }
  {
    const s = sm({ total: 20, ok: 10, early: 3, late: 2, short: 1, missed: 4, wrong: 2 });
    const g = T.grade(s, 'timed');
    assert.strictEqual(g.percent, pct(10 + PW * (3 + 2 + 1) - WP * 2, 20));
  }
  {
    // le note sbagliate non portano sotto zero
    const g = T.grade(sm({ total: 2, ok: 0, missed: 2, wrong: 50 }), 'timed');
    assert.strictEqual(g.percent, 0);
    assert.strictEqual(g.stars, 0);
  }
  {
    // le soglie delle stelle: 3, 2, 1 al minimo, 0 sotto la prima; provate sul valore esatto e poco sotto, con total 1000 per avere un punto per ogni 0,1%
    for (const [stars, min] of [[1, STAR_MIN[0]], [2, STAR_MIN[1]], [3, STAR_MIN[2]]]) {
      assert.strictEqual(T.grade(sm({ total: 1000, ok: min * 10 }), 'timed').stars, stars, `${min}%`);
      assert.strictEqual(T.grade(sm({ total: 1000, ok: min * 10 - 10 }), 'timed').stars, stars - 1, `${min - 1}%`);
    }
    assert.ok(STAR_MIN[0] < STAR_MIN[1] && STAR_MIN[1] < STAR_MIN[2] && STAR_MIN[2] <= 100);
  }
  {
    // il punteggio più alto è sempre il migliore: più note a tempo non peggiorano mai
    let prev = -1;
    for (let ok = 0; ok <= 10; ok++) {
      const g = T.grade(sm({ total: 10, ok, missed: 10 - ok }), 'timed');
      assert.ok(g.percent >= prev);
      prev = g.percent;
    }
  }
  {
    // nessuna nota da suonare: niente da valutare
    const g = T.grade(sm({ total: 0 }), 'timed');
    assert.strictEqual(g.percent, 0);
    assert.strictEqual(g.stars, 0);
  }
  // aspetta: tutte le note finiscono giuste, contano solo gli errori
  {
    const w = (wrong) => T.grade(sm({ total: 10, ok: 10, wrong }), 'wait');
    assert.strictEqual(w(0).percent, 100);
    assert.strictEqual(w(0).stars, 3);
    assert.strictEqual(w(1).stars, 2);
    assert.strictEqual(w(2).stars, 2);
    assert.strictEqual(w(3).stars, 1);
    assert.strictEqual(w(90).stars, 1);
    assert.strictEqual(w(10).percent, Math.round(100 * 10 / (10 + 10)));
  }
  // con le sessioni vere: tutte a tempo = 3 stelle, tutte mancate = 0, mezze note sbagliate = meno del massimo
  {
    const good = mk();
    targets.forEach((t, i) => good.press(t.midi, at(i)));
    assert.deepStrictEqual(T.grade(T.summary(good), 'timed'), { percent: 100, stars: 3 });
    const bad = mk();
    bad.tick(1e9);
    assert.deepStrictEqual(T.grade(T.summary(bad), 'timed'), { percent: 0, stars: 0 });
    const half = mk();
    targets.forEach((t, i) => { if (i % 2) half.press(t.midi, at(i)); });
    half.tick(1e9);
    const sh = T.summary(half);
    assert.strictEqual(T.grade(sh, 'timed').percent, Math.round(100 * sh.ok / sh.total));
    const w = new T.WaitSession(targets);
    targets.forEach((t) => { w.press(t.midi + 1); w.press(t.midi); });
    assert.strictEqual(T.grade(T.summary(w), 'wait').stars, 1);
  }
}

// --- ripartenza dalla pianola: primo e ultimo tasto della tastiera premuti insieme
{
  for (const n of T.KEYBOARD_SIZES) {
    const { low, high } = T.keyboardLayout(n), mid = Math.floor((low + high) / 2), W = T.RESTART_WINDOW_MS;
    assert.deepStrictEqual(T.restartKeys(n), { low, high }, n + ' tasti');
    const g = () => new T.RestartGesture(T.restartKeys(n));
    // i due estremi, in qualunque ordine, entro la finestra (estremo incluso)
    { const x = g(); assert.strictEqual(x.press(low, 1000), 'first'); assert.strictEqual(x.press(high, 1000 + W), 'done'); }
    { const x = g(); assert.strictEqual(x.press(high, 1000), 'first'); assert.strictEqual(x.press(low, 1000 + 50), 'done'); }
    { const x = g(); assert.strictEqual(x.press(low, 1000), 'first'); assert.strictEqual(x.press(high, 1000), 'done'); }
    // troppo distanti: il secondo diventa a sua volta il «primo»; ma un terzo tasto vicino al secondo completa
    { const x = g(); x.press(low, 1000); assert.strictEqual(x.press(high, 1000 + W + 1), 'first'); assert.strictEqual(x.press(low, 1000 + W + 1 + W), 'done'); }
    // lo stesso estremo due volte non basta
    { const x = g(); assert.strictEqual(x.press(low, 1000), 'first'); assert.strictEqual(x.press(low, 1010), 'first'); assert.strictEqual(x.press(high, 1020), 'done'); }
    { const x = g(); x.press(high, 1000); assert.strictEqual(x.press(high, 1010), 'first'); }
    // gli altri tasti non c'entrano e non azzerano
    { const x = g(); assert.strictEqual(x.press(mid, 1000), null); x.press(low, 1010); assert.strictEqual(x.press(mid, 1020), null); assert.strictEqual(x.press(high, 1030), 'done'); }
    // dopo «done» si riparte da zero: un solo estremo non basta
    { const x = g(); x.press(low, 0); x.press(high, 10); assert.strictEqual(x.press(low, 20), 'first'); assert.strictEqual(x.press(low, 30), 'first'); }
    // reset
    { const x = g(); x.press(low, 0); x.reset(); assert.strictEqual(x.press(high, 10), 'first'); }
    assert.ok(x_isKey(g(), low) && x_isKey(g(), high) && !x_isKey(g(), mid));
  }
  function x_isKey(x, m) { return x.isKey(m); }
  assert.ok(T.RESTART_WINDOW_MS > 0 && T.RESTART_WINDOW_MS <= 1000);
  // disponibile solo se l'esercizio non usa nessuno dei due estremi (altrimenti quella nota sarebbe riservata e non si potrebbe suonare)
  {
    const chord = [{ midis: [48, 52, 55] }, { midis: [67] }];
    for (const n of T.KEYBOARD_SIZES) {
      const { low, high } = T.keyboardLayout(n), uses = chord.some((t) => t.midis.some((m) => m === low || m === high));
      assert.strictEqual(T.restartAvailable(chord, n), !uses, n + ' tasti');
    }
    assert.strictEqual(T.restartAvailable(chord, 49), true);
    assert.strictEqual(T.restartAvailable(chord, 25), false); // il C3 è il primo tasto
    assert.strictEqual(T.restartAvailable([{ midis: [T.keyboardLayout(49).high] }], 49), false);
    assert.strictEqual(T.restartAvailable([], 49), true);
  }
  assert.throws(() => T.restartKeys(50), /tasti/);
}

// --- progressi salvati (record e storico): funzioni pure, il salvataggio vero sta in index.html e server.py
{
  const run = (o) => Object.assign({ score: 'Scala di C', mode: 'timed', percent: 80, stars: 1, bpm: 60, at: '2026-12-04T10:00:00.000Z' }, o);
  const E = () => T.emptyProgress();
  assert.deepStrictEqual(E(), { version: 1, records: {}, history: [], deleted: [] });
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
    assert.deepStrictEqual(Object.keys(T.emptyProgress()).sort(), ['deleted', 'history', 'records', 'version']);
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
  }
}

// --- travi e aste delle note legate sugli spartiti OSMD (geometria in unità dello SVG)
{
  // stemOwner: la nota la cui testa sta sotto l'asta (x dentro la testa, y a contatto); null se nessuna
  const head = (x, y) => ({ x, y, width: 10, height: 8 });
  const heads = [[head(0, 50)], [head(20, 30), head(20, 38)], []];
  assert.strictEqual(T.stemOwner({ x: 9.5, y1: 10, y2: 54 }, heads), 0, 'asta sul bordo destro della testa');
  assert.strictEqual(T.stemOwner({ x: 21, y1: 5, y2: 40 }, heads), 1, 'accordo: una sola asta per due teste');
  assert.strictEqual(T.stemOwner({ x: 40, y1: 5, y2: 40 }, heads), null, 'nessuna testa a quella x (nota legata dalla precedente)');
  assert.strictEqual(T.stemOwner({ x: 5, y1: 100, y2: 140 }, heads), null, 'x giusta ma asta lontana in verticale');
  assert.strictEqual(T.stemOwner({ x: 5, y1: 10, y2: 40 }, []), null, 'nessuna nota');

  // beamClips: un tratto di trave per nota, da metà strada dall'asta precedente a metà strada dalla successiva
  const sp = (i, x) => ({ i, x });
  let c = T.beamClips({ x: 10, width: 60 }, [sp(0, 10), sp(1, 40), sp(2, 70)]);
  assert.deepStrictEqual(c, [{ i: 0, from: 8, to: 25 }, { i: 1, from: 25, to: 55 }, { i: 2, from: 55, to: 72 }]);
  // i tratti si toccano senza buchi né sovrapposizioni e coprono tutta la trave
  c.slice(1).forEach((s, k) => assert.strictEqual(s.from, c[k].to));
  // aste fuori dalla trave (altro gruppo) o in disordine
  c = T.beamClips({ x: 10, width: 60 }, [sp(2, 70), sp(9, 200), sp(0, 10), sp(1, 40), sp(7, -50)]);
  assert.deepStrictEqual(c.map((s) => s.i), [0, 1, 2]);
  // tratto breve (uncino di semicroma): solo l'asta a cui è attaccato
  assert.deepStrictEqual(T.beamClips({ x: 31, width: 9 }, [sp(0, 10), sp(1, 40), sp(2, 70)]), [{ i: 1, from: 29, to: 42 }]);
  // la stessa nota con due aste (voci o accordi) conta una volta
  assert.deepStrictEqual(T.beamClips({ x: 10, width: 30 }, [sp(0, 10), sp(0, 10.5), sp(1, 40)]).map((s) => s.i), [0, 1]);
  // nota legata dalla precedente (i = null): la sua asta divide la trave ma il suo tratto non si colora, e non rubo la metà alla nota accanto
  c = T.beamClips({ x: 10, width: 60 }, [sp(null, 10), sp(1, 40), sp(2, 70)]);
  assert.deepStrictEqual(c, [{ i: 1, from: 25, to: 55 }, { i: 2, from: 55, to: 72 }]);
  c = T.beamClips({ x: 10, width: 90 }, [sp(0, 10), sp(null, 40), sp(null, 70), sp(null, 100)]);
  assert.deepStrictEqual(c, [{ i: 0, from: 8, to: 25 }], 'catena di legature: solo la prima nota è colorata');
  // più aste senza nota non si fondono tra loro
  c = T.beamClips({ x: 10, width: 90 }, [sp(0, 10), sp(null, 40), sp(1, 70), sp(null, 100)]);
  assert.deepStrictEqual(c, [{ i: 0, from: 8, to: 25 }, { i: 1, from: 55, to: 85 }]);
  assert.deepStrictEqual(T.beamClips({ x: 10, width: 60 }, []), []);
  assert.deepStrictEqual(T.beamClips({ x: 10, width: 60 }, [sp(null, 10), sp(null, 40)]), []);
}

// --- latenza di uscita dell'audio: da aspettare che si stabilizzi prima di programmare la conta
{
  const W = T.LATENCY_SETTLE_MS;
  const ramp = (lats, step = 25) => lats.map((lat, i) => ({ t: i * step, lat }));
  assert.strictEqual(T.latencySettled([]), false); // nessuna misura: non si sa
  assert.strictEqual(T.latencySettled(ramp([0.24])), false); // una misura sola non copre la finestra
  // costante ma misurata da meno della finestra: non ancora
  const short = ramp(Array(Math.floor(W / 25)).fill(0.24)); // copre W - 25 ms
  assert.strictEqual(T.latencySettled(short), false);
  // costante per tutta la finestra: stabile
  const steady = ramp(Array(Math.ceil(W / 25) + 1).fill(0.24));
  assert.strictEqual(T.latencySettled(steady), true);
  // rampa misurata nel browser (0 -> 0,24 s a gradini di ~40 ms): non è stabile finché sale, anche se un gradino dura quasi la finestra
  const measured = [0, 0.032, 0.032, 0.064, 0.064, 0.104, 0.104, 0.104, 0.104, 0.184, 0.184, 0.184, 0.24];
  for (let n = 1; n <= measured.length; n++) assert.strictEqual(T.latencySettled(ramp(measured.slice(0, n), 25)), false, `rampa fino a ${n}`);
  // dopo la rampa il valore finale che dura per la finestra è stabile
  assert.strictEqual(T.latencySettled(ramp(measured.concat(Array(Math.ceil(W / 25)).fill(0.24)))), true);
  // un solo salto dentro la finestra rompe la stabilità; piccole oscillazioni (< 2 ms) no
  const jump = steady.map((s, i) => (i === steady.length - 1 ? { ...s, lat: 0.3 } : s));
  assert.strictEqual(T.latencySettled(jump), false);
  const jitter = steady.map((s, i) => ({ ...s, lat: 0.24 + (i % 2) * 0.001 }));
  assert.strictEqual(T.latencySettled(jitter), true);
  // il browser non espone outputLatency (undefined/NaN): niente da aspettare
  assert.strictEqual(T.latencySettled([{ t: 0, lat: undefined }]), true);
  assert.strictEqual(T.latencySettled([{ t: 0, lat: NaN }]), true);
  // una latenza costantemente 0 non è diversa da una costante qualsiasi
  assert.strictEqual(T.latencySettled(ramp(Array(Math.ceil(W / 25) + 1).fill(0))), true);
}

// --- da tempo del contesto audio a performance.now() (getOutputTimestamp: contextTime è ciò che si sente ora, performanceTime l'istante di quella misura)
{
  const ts = { contextTime: 2.756, performanceTime: 3205.9 };
  assert.strictEqual(T.audibleMs(2.756, ts), 3205.9); // l'istante che si sente ora
  assert.ok(Math.abs(T.audibleMs(3.756, ts) - (3205.9 + 1000)) < 1e-9); // un secondo di contesto dopo = 1000 ms dopo
  assert.ok(Math.abs(T.audibleMs(2.256, ts) - (3205.9 - 500)) < 1e-9);
  // misura non ancora valida (all'avvio del contesto vale 0 / 0) o mancante: null, il chiamante ripiega su currentTime + outputLatency
  assert.strictEqual(T.audibleMs(1, { contextTime: 0, performanceTime: 0 }), null);
  assert.strictEqual(T.audibleMs(1, null), null);
  assert.strictEqual(T.audibleMs(1, undefined), null);
  assert.strictEqual(T.audibleMs(1, { contextTime: NaN, performanceTime: 10 }), null);
  assert.strictEqual(T.audibleMs(1, {}), null);
}

// ===== Teoria (scale, intervalli, tonalità, tempo): inizio =====
// Scale, intervalli, tonalità: ortografia con una lettera per grado; le asserzioni sono proprietà calcolate (non tabelle copiate).
{
  const LET = 'CDEFGAB', NAT = [0, 2, 4, 5, 7, 9, 11];
  const accStr = (a) => (a > 0 ? '#'.repeat(a) : 'b'.repeat(-a));
  const mod12 = (x) => ((x % 12) + 12) % 12;
  const pcOfName = (n) => { const m = /^([A-G])(#*)(b*)/.exec(n); return mod12(NAT[LET.indexOf(m[1])] + m[2].length - m[3].length); };
  const TONICS = []; for (const l of LET) for (const a of [-1, 0, 1]) TONICS.push(l + accStr(a));
  const COMMON = ['C', 'G', 'D', 'A', 'E', 'B', 'F#', 'F', 'Bb', 'Eb', 'Ab', 'Db', 'Gb'];

  // parseSpelled / spellName / sillabe / simboli
  {
    const p = T.parseSpelled('Bb3');
    assert.deepStrictEqual([p.letter, p.acc, p.pc, p.octave, p.midi], ['B', -1, 10, 3, 58]);
    const q = T.parseSpelled('F##4');
    assert.deepStrictEqual([q.letter, q.acc, q.pc, q.midi], ['F', 2, 7, 67]);
    assert.strictEqual(T.parseSpelled('C').octave, null);
    assert.strictEqual(T.parseSpelled('C').midi, null);
    ['H4', 'C#b4', 'c4', '', 'C###4', 'Bbbb2'].forEach((x) => assert.throws(() => T.parseSpelled(x), x));
    for (const l of LET) for (const a of [-2, -1, 0, 1, 2]) for (let o = 1; o <= 7; o++) {
      const name = l + accStr(a) + o, pp = T.parseSpelled(name);
      assert.strictEqual(pp.midi, 12 * (o + 1) + NAT[LET.indexOf(l)] + a, name);
      assert.strictEqual(T.spellName(l, a), l + accStr(a));
      if (a >= 0 && a <= 1 && !(l === 'B' && a === 1) && !(l === 'E' && a === 1)) assert.strictEqual(T.noteName(pp.midi), name, 'coerente con noteName (solo diesis): ' + name);
    }
    assert.strictEqual(T.syllableOf('Bb'), 'Sib');
    assert.strictEqual(T.syllableOf('F#'), 'Fa#');
    assert.strictEqual(T.syllableOf('Ebb'), 'Mibb');
    for (const l of LET) assert.strictEqual(T.syllableOf(l), T.noteNameIt(60 + NAT[LET.indexOf(l)]).replace(/\d+$/, ''));
    assert.strictEqual(T.prettyNote('Bb'), 'B♭');
    assert.strictEqual(T.prettyNote('F#4'), 'F♯4');
    assert.strictEqual(T.prettyNote('Sib'), 'Si♭');
    assert.strictEqual(T.prettyNote('F##'), 'F♯♯');
    assert.strictEqual(T.prettyNote('B'), 'B');
    assert.strictEqual(T.prettyNote('Si3'), 'Si3');
  }

  // scale: struttura, ortografia, derivazione dalle scale madre
  {
    const MAJ_STEPS = T.scaleNotes('C', 'maj').steps;
    assert.strictEqual(T.scaleNotes('C', 'maj').structure.join(' '), 'T T S T T T S', 'struttura della scala maggiore');
    const rot = (a, k) => a.slice(k).concat(a.slice(0, k));
    const byId = (id) => T.SCALE_TYPES.find((t) => t.id === id);
    ['maj', 'minNat', 'minHarm', 'minMel', 'majPent', 'minPent', 'blues', 'dorian', 'phrygian', 'lydian', 'mixolydian', 'locrian'].forEach((id) => assert.ok(byId(id), id));
    assert.strictEqual(new Set(T.SCALE_TYPES.map((t) => t.id)).size, T.SCALE_TYPES.length, 'id unici');
    assert.throws(() => T.scaleNotes('C', 'nonesiste'));
    assert.throws(() => T.scaleNotes('H', 'maj'));

    // i modi sono rotazioni della scala maggiore; minore naturale = modo di la (eolio)
    const modeStart = { maj: 0, dorian: 1, phrygian: 2, lydian: 3, mixolydian: 4, minNat: 5, locrian: 6 };
    Object.keys(modeStart).forEach((id) => assert.deepStrictEqual(T.scaleNotes('C', id).steps, rot(MAJ_STEPS, modeStart[id]), id));

    for (const tonic of TONICS) {
      const tpc = pcOfName(tonic);
      T.SCALE_TYPES.forEach((type) => {
        const sc = T.scaleNotes(tonic, type.id), ctx = `${tonic} ${type.id}`;
        assert.strictEqual(sc.steps.reduce((s, x) => s + x, 0), 12, 'si chiude all\'ottava: ' + ctx);
        assert.strictEqual(sc.notes.length, sc.steps.length, ctx);
        assert.strictEqual(sc.notes[0].name, tonic, ctx);
        assert.strictEqual(sc.top.pc, tpc, ctx);
        assert.strictEqual(sc.top.midi, sc.notes[0].midi + 12, ctx);
        let off = 0;
        sc.notes.forEach((n, i) => {
          assert.strictEqual(n.pc, mod12(tpc + off), `${ctx} grado ${i}`);
          assert.strictEqual(pcOfName(n.name), n.pc, `${ctx} nome/pc ${n.name}`);
          assert.strictEqual(mod12(n.midi), n.pc);
          assert.strictEqual(n.nameIt, T.syllableOf(n.name));
          assert.strictEqual(n.pitch, n.name + n.octave);
          assert.strictEqual(n.key, `${n.letter.toLowerCase()}${accStr(n.acc)}/${n.octave}`);
          off += sc.steps[i];
          if (i) assert.ok(n.midi > sc.notes[i - 1].midi, 'ascendente ' + ctx);
          assert.strictEqual(T.parseSpelled(n.pitch).midi, n.midi, `${ctx} ${n.pitch}`);
        });
        // una lettera per grado: le scale di 7 note usano ogni lettera una volta
        const letters = sc.notes.map((n) => n.letter), li0 = LET.indexOf(tonic[0]);
        assert.deepStrictEqual(letters, sc.notes.map((n) => LET[(li0 + n.span - 1) % 7]), 'lettera = tonica + grado: ' + ctx);
        if (sc.notes.length === 7) assert.strictEqual(new Set(letters).size, 7, 'sette lettere diverse: ' + ctx);
      });
    }

    for (const tonic of TONICS) {
      const P = (id) => T.scaleNotes(tonic, id).notes.map((n) => n.pc);
      const maj = P('maj'), nat = P('minNat'), harm = P('minHarm'), mel = P('minMel');
      assert.deepStrictEqual(harm, nat.map((x, i) => (i === 6 ? mod12(x + 1) : x)), 'armonica = naturale con la 7a alzata ' + tonic);
      assert.deepStrictEqual(mel, nat.map((x, i) => (i >= 5 ? mod12(x + 1) : x)), 'melodica = naturale con 6a e 7a alzate ' + tonic);
      assert.deepStrictEqual(P('majPent'), [0, 1, 2, 4, 5].map((i) => maj[i]), 'pentatonica maggiore = maggiore senza 4a e 7a ' + tonic);
      assert.deepStrictEqual(P('minPent'), [0, 2, 3, 4, 6].map((i) => nat[i]), 'pentatonica minore = minore senza 2a e 6a ' + tonic);
      const mp = P('minPent'), bl = P('blues'), tri = mod12(mp[0] + 6);
      assert.strictEqual(bl.length, 6);
      assert.deepStrictEqual(bl.filter((x) => x !== tri), mp, 'blues = pentatonica minore + quinta diminuita ' + tonic);
      assert.ok(bl.includes(tri));
    }

    const names = (t, id) => T.scaleNotes(t, id).notes.map((n) => n.name).join(' ');
    assert.strictEqual(names('F', 'maj'), 'F G A Bb C D E');
    assert.strictEqual(names('C#', 'maj'), 'C# D# E# F# G# A# B#');
    assert.strictEqual(names('Db', 'maj'), 'Db Eb F Gb Ab Bb C');
    assert.strictEqual(names('A', 'minHarm'), 'A B C D E F G#');
    assert.strictEqual(names('A', 'minMel'), 'A B C D E F# G#');
    assert.strictEqual(names('C', 'blues'), 'C Eb F Gb G Bb');
    assert.strictEqual(names('D', 'dorian'), 'D E F G A B C');
    COMMON.forEach((t) => assert.strictEqual(T.scaleNotes(t, 'maj').doubleAcc, false, 'senza doppie alterazioni: ' + t));
    assert.strictEqual(T.scaleNotes('G#', 'maj').doubleAcc, true, 'Sol# maggiore ha Fa##');
    assert.strictEqual(T.scaleNotes('G#', 'maj').notes[6].name, 'F##');
    assert.strictEqual(T.scaleNotes('C', 'maj').notes[0].midi, 60);
    assert.strictEqual(T.scaleNotes('C', 'maj', 48).notes[0].midi, 48);
    assert.strictEqual(T.scaleNotes('Bb', 'maj').notes[0].pitch, 'Bb4');
    assert.deepStrictEqual(T.scaleNotes('C', 'maj').notes.map((n) => n.degree), [1, 2, 3, 4, 5, 6, 7]);
    // blues: due note sulla stessa lettera (quinta diminuita e quinta giusta), grado = numero nella scala madre
    assert.deepStrictEqual(T.scaleNotes('C', 'blues').notes.map((n) => n.span), [1, 3, 4, 5, 5, 7]);
    assert.strictEqual(T.scaleNotes('C', 'blues').notes.map((n) => n.label).join(' '), '1 b3 4 b5 5 b7');
    assert.strictEqual(T.scaleNotes('A', 'minMel').notes.map((n) => n.label).join(' '), '1 2 b3 4 5 6 7');
  }

  // intervalli
  {
    const iv = T.intervalBetween('C4', 'E4');
    assert.deepStrictEqual([iv.number, iv.quality, iv.semitones, iv.nameIt, iv.abbr], [3, 'M', 4, 'terza maggiore', 'M3']);
    const nm = (a, b) => T.intervalBetween(a, b).nameIt;
    assert.strictEqual(nm('C4', 'G4'), 'quinta giusta');
    assert.strictEqual(nm('C4', 'F#4'), 'quarta aumentata');
    assert.strictEqual(nm('C4', 'Gb4'), 'quinta diminuita');
    assert.strictEqual(nm('C4', 'C5'), 'ottava giusta');
    assert.strictEqual(nm('C4', 'C4'), 'unisono giusto');
    assert.strictEqual(nm('C4', 'C#4'), 'unisono aumentato');
    assert.strictEqual(nm('C4', 'D5'), 'nona maggiore');
    assert.strictEqual(nm('E4', 'C5'), 'sesta minore');
    assert.strictEqual(nm('B3', 'F4'), 'quinta diminuita');
    assert.strictEqual(nm('C4', 'C6'), 'quindicesima giusta');
    assert.strictEqual(T.intervalBetween('C4', 'F#4').semitones, T.intervalBetween('C4', 'Gb4').semitones, 'enarmonici: stessi semitoni, nome diverso');
    const rev = T.intervalBetween('G4', 'C4');
    assert.strictEqual(rev.swapped, true, 'nomi dati al contrario: si ordinano dal basso');
    assert.strictEqual(rev.nameIt, 'quinta giusta');
    assert.strictEqual(T.intervalBetween('C4', 'G4').swapped, false);
    assert.throws(() => T.intervalBetween('C', 'G'), 'serve l\'ottava');

    const OCT = [3, 4], pitches = [];
    for (const l of LET) for (const a of [-1, 0, 1]) for (const o of OCT) pitches.push(l + accStr(a) + o);
    const dpos = (n) => { const p = T.parseSpelled(n); return p.octave * 7 + LET.indexOf(p.letter); };
    let pairs = 0;
    const INV_Q = { P: 'P', M: 'm', m: 'M', A: 'd', d: 'A', AA: 'dd', dd: 'AA' };
    for (const a of pitches) for (const b of pitches) {
      if (dpos(b) < dpos(a) || dpos(b) - dpos(a) > 14) continue;
      if (dpos(b) === dpos(a) && T.parseSpelled(b).midi < T.parseSpelled(a).midi) continue; // stessa lettera ma più bassa: l'intervallo si conta dal basso
      pairs++;
      const x = T.intervalBetween(a, b), ctx = a + '→' + b;
      assert.strictEqual(x.number, dpos(b) - dpos(a) + 1, ctx);
      assert.strictEqual(x.semitones, T.parseSpelled(b).midi - T.parseSpelled(a).midi, ctx);
      if (x.quality === null) { assert.ok(/eccezionale|più di un/.test(x.nameIt), 'qualità fuori tabella (più di due alterazioni di scarto): ' + ctx); continue; }
      assert.strictEqual(x.nameIt, T.intervalName(x.number, x.quality), ctx);
      assert.strictEqual(x.semitones, T.intervalSemitones(x.number, x.quality), 'semitoni coerenti con numero e qualità ' + ctx);
      assert.strictEqual(T.noteAbove(a, x.number, x.quality).pitch, b, 'andata e ritorno ' + ctx);
      if (x.number <= 8) {
        const inv = T.invertInterval(x.number, x.quality);
        if (inv === null) { assert.ok(x.number === 8 && (x.quality === 'A' || x.quality === 'AA'), 'rivolto assente solo per l\'ottava aumentata: ' + ctx); continue; }
        assert.strictEqual(inv.number + x.number, 9, ctx);
        assert.strictEqual(inv.quality, INV_Q[x.quality], ctx);
        assert.strictEqual(T.intervalSemitones(inv.number, inv.quality) + x.semitones, 12, 'rivolto: i semitoni fanno 12 ' + ctx);
        const aUp = T.parseSpelled(a), up = a.replace(/\d$/, '') + (aUp.octave + 1);
        const y = T.intervalBetween(b, up);
        assert.deepStrictEqual([y.number, y.quality], [inv.number, inv.quality], 'rivolto = salire la nota bassa di un\'ottava ' + ctx);
      }
    }
    assert.ok(pairs > 500, 'abbastanza coppie provate: ' + pairs);
    assert.strictEqual(T.noteAbove('C4', 3, 'm').pitch, 'Eb4');
    assert.strictEqual(T.noteAbove('E4', 5, 'P').pitch, 'B4');
    assert.strictEqual(T.noteAbove('B4', 2, 'M').pitch, 'C#5');
    assert.strictEqual(T.noteAbove('C4', 3, 'P'), null, 'una terza non è mai giusta');
    assert.strictEqual(T.noteAbove('C4', 5, 'M'), null, 'una quinta non è mai maggiore');
    assert.strictEqual(T.noteAbove('F4', 1, 'P').pitch, 'F4');
    assert.strictEqual(T.noteAbove('F4', 8, 'P').pitch, 'F5');

    // elenco degli intervalli da proporre: coerente con le funzioni, ordinato, senza doppioni
    const L = T.INTERVAL_TYPES;
    assert.strictEqual(new Set(L.map((t) => t.id)).size, L.length);
    L.forEach((t) => {
      assert.strictEqual(t.semitones, T.intervalSemitones(t.number, t.quality), t.id);
      assert.strictEqual(t.nameIt, T.intervalName(t.number, t.quality), t.id);
      assert.strictEqual(t.id, T.intervalAbbr(t.number, t.quality), t.id);
    });
    L.slice(1).forEach((t, i) => assert.ok(t.semitones > L[i].semitones || (t.semitones === L[i].semitones && t.number > L[i].number), 'ordine ' + t.id));
    assert.strictEqual(L[0].id, 'P1');
    assert.ok(L.some((t) => t.number === 8) && L.some((t) => t.number === 15), 'da unisono a quindicesima');
    assert.ok(L.some((t) => t.id === 'A4') && L.some((t) => t.id === 'd5'), 'tritono nei due nomi');
    // consonanza: dipende dal grado semplice
    const cons = (n, q) => T.consonanceOf(n, q).id;
    [[1, 'P'], [5, 'P'], [8, 'P'], [12, 'P'], [15, 'P']].forEach(([n, q]) => assert.strictEqual(cons(n, q), 'perfetta', n + q));
    [[3, 'M'], [3, 'm'], [6, 'M'], [6, 'm'], [10, 'M'], [13, 'm']].forEach(([n, q]) => assert.strictEqual(cons(n, q), 'imperfetta', n + q));
    [[2, 'M'], [2, 'm'], [7, 'M'], [7, 'm'], [9, 'm'], [4, 'A'], [5, 'd'], [3, 'A'], [1, 'A']].forEach(([n, q]) => assert.strictEqual(cons(n, q), 'dissonante', n + q));
    assert.strictEqual(cons(4, 'P'), 'dipende');
    L.forEach((t) => assert.ok(['perfetta', 'imperfetta', 'dissonante', 'dipende'].includes(T.consonanceOf(t.number, t.quality).id), t.id));
  }

  // tonalità e armature
  {
    const fifths = [-7, -6, -5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5, 6, 7];
    fifths.forEach((f) => assert.strictEqual(T.fifthsOf(T.majorKeyOf(f)), f, 'andata e ritorno ' + f));
    assert.strictEqual(T.majorKeyOf(0), 'C');
    assert.strictEqual(T.majorKeyOf(1), 'G');
    assert.strictEqual(T.majorKeyOf(-1), 'F');
    assert.strictEqual(T.majorKeyOf(7), 'C#');
    assert.strictEqual(T.majorKeyOf(-7), 'Cb');
    assert.strictEqual(T.majorKeyOf(6), 'F#');
    assert.strictEqual(T.majorKeyOf(-6), 'Gb');
    assert.throws(() => T.majorKeyOf(8));
    // ogni quinta in su sposta la tonica di 7 semitoni
    for (let f = -7; f < 7; f++) assert.strictEqual(mod12(pcOfName(T.majorKeyOf(f + 1)) - pcOfName(T.majorKeyOf(f))), 7, 'quinta ' + f);

    fifths.forEach((f) => {
      const sig = T.keySignature(f), maj = T.scaleNotes(T.majorKeyOf(f), 'maj');
      assert.strictEqual(sig.count, Math.abs(f));
      assert.strictEqual(sig.kind, f > 0 ? '#' : f < 0 ? 'b' : '');
      assert.strictEqual(sig.letters.length, sig.count);
      // le note alterate della scala maggiore sono esattamente quelle dell'armatura, e solo con quel segno
      const altered = maj.notes.filter((n) => n.acc !== 0);
      assert.deepStrictEqual(altered.map((n) => n.letter).sort(), sig.letters.slice().sort(), 'note alterate ' + f);
      altered.forEach((n) => assert.strictEqual(n.acc, f > 0 ? 1 : -1, `${f} ${n.name}`));
      assert.deepStrictEqual(sig.notes, sig.letters.map((l) => l + sig.kind));
    });
    // ordine dei diesis: ogni segno una quinta sopra il precedente (F C G D A E B); dei bemolli una quinta sotto (B E A D G C F)
    const sh = T.keySignature(7), fl = T.keySignature(-7);
    for (let i = 1; i < 7; i++) {
      assert.strictEqual(mod12(pcOfName(sh.notes[i]) - pcOfName(sh.notes[i - 1])), 7, 'diesis ' + i);
      assert.strictEqual(mod12(pcOfName(fl.notes[i]) - pcOfName(fl.notes[i - 1])), 5, 'bemolli ' + i);
    }
    assert.strictEqual(sh.letters.join(''), 'FCGDAEB');
    assert.strictEqual(fl.letters.join(''), 'BEADGCF');
    assert.deepStrictEqual(T.keySignature(3).letters, sh.letters.slice(0, 3), 'le armature crescono una alterazione per volta');
    assert.deepStrictEqual(T.keySignature(-3).letters, fl.letters.slice(0, 3));
    // l'ultimo diesis è la sensibile (un semitono sotto la tonica), l'ultimo bemolle è il quarto grado
    for (let f = 1; f <= 7; f++) assert.strictEqual(mod12(pcOfName(T.majorKeyOf(f)) - pcOfName(T.keySignature(f).notes[f - 1])), 1, 'ultimo diesis = sensibile ' + f);
    for (let f = 1; f <= 7; f++) assert.strictEqual(T.keySignature(-f).notes[f - 1], T.scaleNotes(T.majorKeyOf(-f), 'maj').notes[3].name, 'ultimo bemolle = quarta grado ' + f);

    // le dodici note: ogni nota è tonica di una tonalità con al massimo 6 alterazioni, e tutte hanno 0-7 alterazioni
    const keys = fifths.map((f) => ({ f, tonic: T.majorKeyOf(f) }));
    for (let pc = 0; pc < 12; pc++) {
      const ks = keys.filter((k) => pcOfName(k.tonic) === pc);
      assert.ok(ks.length >= 1 && ks.length <= 2, 'pc ' + pc);
      assert.ok(Math.min(...ks.map((k) => Math.abs(k.f))) <= 6, 'una scrittura con al massimo 6 alterazioni: pc ' + pc);
      if (ks.length === 2) assert.strictEqual(ks[0].f + 12, ks[1].f, 'enarmoniche: differiscono di 12 quinte');
    }
    assert.strictEqual(new Set(keys.map((k) => Math.abs(k.f))).size, 8, 'da 0 a 7 alterazioni');

    // relative: minore = terza minore sotto (stessa armatura, stesse note della maggiore)
    fifths.forEach((f) => {
      const M = T.majorKeyOf(f), m = T.relativeMinor(M);
      assert.strictEqual(T.relativeMajor(m), M, 'andata e ritorno ' + M);
      assert.strictEqual(mod12(pcOfName(m) + 3), pcOfName(M), 'relativa minore = 3 semitoni sotto ' + M);
      assert.strictEqual(LET[(LET.indexOf(M[0]) + 5) % 7], m[0], 'la sesta lettera ' + M);
      const nat = T.scaleNotes(m, 'minNat').notes.map((n) => n.name), maj = T.scaleNotes(M, 'maj').notes.map((n) => n.name);
      assert.deepStrictEqual(nat.slice().sort(), maj.slice().sort(), 'stesse note, stessa ortografia ' + M);
      assert.strictEqual(T.keyInfo(f).minor, m);
      assert.strictEqual(T.keyInfo(f).major, M);
      assert.strictEqual(T.fifthsOfMinor(m), f, 'armatura della minore ' + m);
    });
    assert.strictEqual(T.relativeMinor('C'), 'A');
    assert.strictEqual(T.relativeMinor('Eb'), 'C');
    assert.strictEqual(T.relativeMinor('F#'), 'D#');
    assert.strictEqual(T.relativeMajor('A'), 'C');
    assert.strictEqual(T.relativeMajor('F#'), 'A');
    assert.strictEqual(T.relativeMajor('Bb'), 'Db');
    assert.strictEqual(T.keyInfo(-2).major, 'Bb');
    assert.strictEqual(T.keyInfo(-2).minor, 'G');
    assert.strictEqual(T.keyInfo(-2).signature.count, 2);
    assert.strictEqual(T.keyInfo(-2).majorScale.notes[0].name, 'Bb');

    // cerchio delle quinte: dodici posti, ogni posto una quinta sopra il precedente, enarmoniche a 5/6/7
    const C = T.circleOfFifths();
    assert.strictEqual(C.length, 12);
    assert.strictEqual(C[0].major, 'C');
    assert.strictEqual(C[0].minor, 'A');
    C.forEach((e, i) => {
      assert.strictEqual(e.pos, i);
      assert.strictEqual(e.major, T.majorKeyOf(e.fifths));
      assert.strictEqual(e.minor, T.relativeMinor(e.major));
      if (i) assert.strictEqual(mod12(pcOfName(e.major) - pcOfName(C[i - 1].major)), 7);
      if (e.enh) {
        assert.strictEqual(pcOfName(T.majorKeyOf(e.enh)), pcOfName(e.major), 'enarmonica ' + e.major);
        assert.strictEqual(Math.abs(e.enh - e.fifths), 12);
        assert.ok(Math.abs(e.enh) <= 7);
      }
    });
    assert.deepStrictEqual(C.filter((e) => e.enh !== undefined).map((e) => e.pos), [5, 6, 7]);
    assert.strictEqual(new Set(C.map((e) => pcOfName(e.major))).size, 12, 'ogni nota una volta');
  }

  // tempo e battute
  {
    const DEN = { 2: 'h', 4: 'q', 8: '8' };
    assert.deepStrictEqual(T.TIME_SIGNATURES, ['2/4', '3/4', '4/4', '6/8']);
    T.TIME_SIGNATURES.forEach((ts) => {
      const info = T.timeSigInfo(ts), [num, den] = ts.split('/').map(Number), unit = T.DURATIONS.find((d) => d.id === DEN[den]);
      assert.strictEqual(info.num, num);
      assert.strictEqual(info.den, den);
      assert.strictEqual(T.barBeats(ts), num * unit.beats, 'battuta in semiminime: ' + ts);
      const plan = T.barPlan(ts);
      assert.strictEqual(plan.length, info.pulses, ts);
      assert.strictEqual(plan[0].strength, 'forte', 'il primo battito è sempre forte ' + ts);
      assert.strictEqual(plan.reduce((s, b) => s + b.length, 0), T.barBeats(ts), 'i battiti riempiono la battuta ' + ts);
      let t = 0;
      plan.forEach((b, i) => {
        assert.strictEqual(b.n, i + 1);
        assert.strictEqual(b.start, t, ts);
        t += b.length;
        assert.strictEqual(b.subs.reduce((s, x) => s + x.length, 0), b.length, 'suddivisioni = battito ' + ts);
        assert.strictEqual(b.subs[0].label, String(i + 1));
        assert.strictEqual(b.subs[0].start, b.start);
        assert.ok(['forte', 'medio', 'debole'].includes(b.strength));
      });
      assert.strictEqual(plan.reduce((s, b) => s + b.subs.length, 0), info.subdivisions, ts);
      assert.strictEqual(info.type, den === 8 ? 'composto' : 'semplice');
    });
    assert.strictEqual(T.timeSigInfo('6/8').pulses, 2);
    assert.strictEqual(T.timeSigInfo('4/4').pulses, 4);
    assert.strictEqual(T.barPlan('4/4')[2].strength, 'medio', 'in 4/4 il terzo battito è semiforte');
    assert.strictEqual(T.barPlan('6/8')[0].subs.length, 3, 'in 6/8 ogni battito si divide in tre');
    assert.strictEqual(T.barPlan('3/4')[0].subs.length, 2, 'in 3/4 in due');
    assert.throws(() => T.timeSigInfo('5/4'));
    assert.strictEqual(T.barSeconds('4/4', 60), 4);
    assert.strictEqual(T.barSeconds('2/4', 120), 1);
    assert.strictEqual(T.barSeconds('6/8', 90), 2);
    T.TIME_SIGNATURES.forEach((ts) => [40, 77, 160].forEach((bpm) => assert.ok(Math.abs(T.barSeconds(ts, bpm) - T.barBeats(ts) * 60 / bpm) < 1e-9)));
    // indicazioni di movimento: intervalli contigui, nessuno scoperto tra 40 e 200
    const TM = T.TEMPO_MARKS;
    TM.slice(1).forEach((m, i) => assert.strictEqual(m.lo, TM[i].hi + 1, 'contigui ' + m.id));
    assert.strictEqual(TM[0].lo, 40);
    for (let bpm = 40; bpm <= 200; bpm++) {
      const m = T.tempoMark(bpm);
      assert.ok(m.lo <= bpm && bpm <= m.hi, 'bpm ' + bpm);
      assert.strictEqual(TM.filter((x) => x.lo <= bpm && bpm <= x.hi).length, 1);
    }
    assert.strictEqual(T.tempoMark(10).id, TM[0].id, 'sotto il minimo: la più lenta');
    assert.strictEqual(T.tempoMark(500).id, TM[TM.length - 1].id, 'sopra il massimo: la più veloce');
    // dinamiche: dal più piano al più forte, nome coerente con la sigla
    const D = T.DYNAMICS;
    assert.strictEqual(new Set(D.map((d) => d.id)).size, D.length);
    D.slice(1).forEach((d, i) => assert.ok(d.level > D[i].level, 'in ordine di intensità ' + d.id));
    D.forEach((d) => {
      assert.ok(/^[pmf]+$/.test(d.id), d.id);
      assert.strictEqual(d.nameIt.startsWith('mezzo'), d.id[0] === 'm', d.id);
      assert.strictEqual(/fort/.test(d.nameIt), d.id.includes('f'), d.id);
      assert.strictEqual(/pian/.test(d.nameIt), d.id.includes('p'), d.id);
    });
  }
}
// ===== Teoria: fine =====

// --- file in spartiti/ e voci di SPARTITI (index.html): battute complete, tempo coerente con la voce, una voce per rigo, categorie popolate
{
  const fs = require('fs'), path = require('path');
  // Gli stessi criteri servono all'import di uno spartito nella pagina (T.checkMusicXml); per i file in spartiti/ si chiede in più la barra finale.
  function xmlProblems(xml) {
    const r = T.checkMusicXml(xml), out = r.problems.slice();
    if (!out.length && !r.info.finalBar) out.push('manca la barra finale light-heavy sull\'ultima battuta');
    return out;
  }
  const readXml = (xml) => T.checkMusicXml(xml).info;

  // il controllo stesso: battute lunghe o corte, più voci su un rigo, barra finale mancante
  const mk = (bars, extra = '') => `<score-partwise><part id="P1">${bars.map((b, i) => `<measure number="${i + 1}">${i ? '' : '<attributes><divisions>2</divisions><time><beats>3</beats><beat-type>4</beat-type></time></attributes>'}${b}${i === bars.length - 1 ? extra : ''}</measure>`).join('')}</part></score-partwise>`;
  const nt = (d, v = 1, chord = false) => `<note>${chord ? '<chord/>' : ''}<pitch><step>C</step><octave>4</octave></pitch><duration>${d}</duration><voice>${v}</voice></note>`;
  const fin = '<barline location="right"><bar-style>light-heavy</bar-style></barline>';
  assert.deepStrictEqual(xmlProblems(mk([nt(2) + nt(2) + nt(2), nt(6, 1) + nt(6, 1, true)], fin)), []);
  assert.match(xmlProblems(mk([nt(2) + nt(2) + nt(2), nt(2) + nt(2)], fin)).join(), /battuta 2.*dura 2 invece di 3 quarti/);
  assert.deepStrictEqual(xmlProblems(mk([nt(6) + '<backup><duration>6</duration></backup>' + nt(6, 2)], fin)), [], 'due voci complete');
  assert.match(xmlProblems(mk([nt(6)])).join(), /barra finale/);

  const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
  const src = html.match(/const SPARTITI = (\[[\s\S]*?\n\]);/);
  assert.ok(src, 'SPARTITI non trovato in index.html');
  const spartiti = new Function('return ' + src[1])();
  assert.strictEqual(new Set(spartiti.map((s) => s.name)).size, spartiti.length, 'nomi di spartiti doppi');
  T.groupByCategory(spartiti);

  // ogni categoria ha almeno 3 spartiti (esclusa «Miei»: si riempie con gli spartiti importati, che non sono nella repo)
  T.SCORE_CATEGORIES.filter((c) => c !== 'Miei').forEach((c) => assert.ok(spartiti.filter((s) => s.category === c).length >= 3, `categoria ${c}: meno di 3 spartiti`));

  const used = new Set();
  spartiti.filter((s) => s.xml).forEach((s) => {
    assert.ok(s.xml.startsWith('spartiti/') && s.xml.endsWith('.musicxml'), `${s.name}: percorso ${s.xml}`);
    assert.ok(!used.has(s.xml), `${s.name}: file già usato da un altro spartito`);
    used.add(s.xml);
    const xml = fs.readFileSync(path.join(__dirname, s.xml), 'utf8'), r = readXml(xml);
    assert.deepStrictEqual(xmlProblems(xml), [], `${s.name} (${s.xml})`);
    assert.strictEqual(s.timeSig, `${r.beats}/${r.beatType}`, `${s.name}: tempo in chiave diverso dal file`);
    const bpb = r.beatsPerBar;
    assert.ok(Number.isInteger(bpb) && bpb >= 1 && bpb <= 16, `${s.name}: battuta di ${bpb} quarti, la pagina vuole un numero intero di battiti`);
    assert.strictEqual(s.beatsPerBar, bpb, `${s.name}: beatsPerBar diverso dal file`);
    assert.ok(Number.isInteger(s.bpm) && s.bpm >= 20 && s.bpm <= 240, `${s.name}: bpm ${s.bpm}`);
  });
  // nessun file in spartiti/ senza voce in SPARTITI
  fs.readdirSync(path.join(__dirname, 'spartiti')).filter((f) => f.endsWith('.musicxml')).forEach((f) => assert.ok(used.has('spartiti/' + f), `spartiti/${f} non è in SPARTITI`));
}

// --- loop su un intervallo di battute: fine intervallo (toBeat, esclusivo), giri, riavvio
{
  const bars = [0, 2, 4, 6], total = 8; // le battute di SRC; targets a 0 1 1.5 | 2 2.5 3 3.5 | 4 5 | 6 6.5 7
  // intervallo: normalizzato in interi tra 1 e il numero di battute, con da <= a (un trascinamento all'indietro si inverte); «a» mancante = fino in fondo
  assert.deepStrictEqual(T.normalizeRange(2, 3, 4), { from: 2, to: 3 });
  assert.deepStrictEqual(T.normalizeRange(3, 2, 4), { from: 2, to: 3 }, 'trascinamento all\'indietro');
  assert.deepStrictEqual(T.normalizeRange(0, 99, 4), { from: 1, to: 4 }, 'fuori misura');
  assert.deepStrictEqual(T.normalizeRange(2.7, 3.2, 4), { from: 2, to: 3 }, 'decimali per difetto');
  assert.deepStrictEqual(T.normalizeRange(NaN, NaN, 4), { from: 1, to: 4 }, 'campi vuoti: tutto');
  assert.deepStrictEqual(T.normalizeRange(3, undefined, 4), { from: 3, to: 4 }, 'senza fine: fino in fondo');
  assert.deepStrictEqual(T.normalizeRange(2, 2, 4), { from: 2, to: 2 }, 'una sola battuta');
  assert.deepStrictEqual(T.normalizeRange(2, 3, 0), { from: 1, to: 1 }, 'nessuna battuta');
  // fine dell'intervallo in battiti: l'inizio della battuta dopo l'ultima scelta, o la fine del brano
  assert.strictEqual(T.endBeatOfBar(bars, total, 1), bars[1]);
  assert.strictEqual(T.endBeatOfBar(bars, total, 3), bars[3]);
  assert.strictEqual(T.endBeatOfBar(bars, total, 4), total, 'ultima battuta = fine del brano');
  assert.strictEqual(T.endBeatOfBar(bars, total, 99), total);
  assert.strictEqual(T.endBeatOfBar(bars, total, NaN), total);
  assert.strictEqual(T.endBeatOfBar([], total, 1), total);

  const from = T.beatOfBar(bars, 2), to = T.endBeatOfBar(bars, total, 3); // battute 2-3: battiti 2 .. 6
  const inRange = (t) => t.beat >= from && t.beat < to;
  const idxIn = targets.map((t, i) => (inRange(t) ? i : -1)).filter((i) => i >= 0);
  assert.deepStrictEqual(idxIn.map((i) => targets[i].beat), [2, 2.5, 3, 3.5, 4, 5]);
  const lastIn = idxIn[idxIn.length - 1];

  // aspetta: le note oltre la fine non sono pending (non si chiedono e non contano), come quelle prima dell'inizio
  {
    const w = new T.WaitSession(targets, { fromBeat: from, toBeat: to });
    assert.deepStrictEqual(w.results.map((r) => r.status), targets.map((t) => (inRange(t) ? 'pending' : 'skipped')));
    assert.strictEqual(w.toBeat, to);
    assert.strictEqual(w.index, idxIn[0]);
    idxIn.slice(0, -1).forEach((i) => { assert.strictEqual(w.press(targets[i].midi).type, 'ok'); assert.strictEqual(w.finished, false); });
    assert.strictEqual(w.press(targets[lastIn].midi).type, 'ok');
    assert.ok(w.finished, 'finito all\'ultima nota dell\'intervallo, senza chiedere quelle dopo');
    assert.strictEqual(w.press(targets[lastIn + 1].midi).type, 'extra', 'la nota oltre la fine non è attesa');
    const s = T.summary(w);
    assert.deepStrictEqual([s.total, s.ok, s.skipped, s.pending], [idxIn.length, idxIn.length, targets.length - idxIn.length, 0]);
    assert.deepStrictEqual(T.grade(s, 'wait'), { percent: 100, stars: 3 });
    // senza toBeat nulla cambia (tutto il resto del brano si chiede)
    assert.strictEqual(new T.WaitSession(targets, { fromBeat: from }).results.filter((r) => r.status === 'pending').length, targets.filter((t) => t.beat >= from).length);
    // la guida sulla tastiera non propone note oltre la fine
    const w2 = new T.WaitSession(targets, { fromBeat: from, toBeat: to });
    idxIn.slice(0, -1).forEach((i) => w2.press(targets[i].midi));
    assert.deepStrictEqual(T.keyGuide(w2.targets, w2.results, null, 0), { now: [targets[lastIn].midi], next: [] });
  }

  // a tempo: la nota oltre la fine non diventa mai «mancata» e l'intervallo finisce con la sua ultima nota
  {
    const ts = new T.TimedSession(targets, { bpm: 60, startMs: 10000, tolMs: 100, fromBeat: from, toBeat: to });
    assert.strictEqual(ts.goMs, 10000 + from * 1000);
    assert.strictEqual(ts.tick(10000 + 60000), true, 'molto dopo: le note dell\'intervallo non suonate sono mancate');
    assert.deepStrictEqual(ts.results.map((r) => r.status), targets.map((t) => (inRange(t) ? 'missed' : 'skipped')));
    assert.ok(ts.finished);
    const t2 = new T.TimedSession(targets, { bpm: 60, startMs: 10000, tolMs: 100, fromBeat: from, toBeat: to });
    idxIn.forEach((i) => assert.strictEqual(t2.press(targets[i].midi, t2.timeOf(i) + 20).type, 'ok'));
    t2.tick(t2.timeOf(lastIn) + 1000); // l'ultima nota va tenuta (HOLD_MIN_BEATS = 1)
    assert.ok(t2.finished, 'finita con l\'ultima nota dell\'intervallo');
    t2.tick(t2.timeOf(lastIn) + 5000);
    assert.strictEqual(t2.results.filter((r) => r.status === 'missed').length, 0, 'nessuna nota oltre la fine «mancata»');
    const s = T.summary(t2);
    assert.deepStrictEqual([s.total, s.ok, s.missed], [idxIn.length, idxIn.length, 0]);
    assert.deepStrictEqual(T.grade(s, 'timed'), { percent: 100, stars: 3 });
  }

  // l'ultima nota dell'intervallo scade a metà della sua durata, non a metà strada dalla nota che c'è dopo l'intervallo
  {
    const tg = T.buildTargets(T.parseExercise('c4/q d4/q | e4/q r/h | g4/q a4/q')); // e4 al battito 2, poi una pausa di 2 battiti, g4 al battito 5
    const e = tg.findIndex((t) => t.beat === 2);
    assert.ok(tg[e + 1].beat - tg[e].beat > tg[e].beats);
    const cut = new T.TimedSession(tg, { bpm: 60, startMs: 0, tolMs: 100, toBeat: 3 }), whole = new T.TimedSession(tg, { bpm: 60, startMs: 0, tolMs: 100 });
    assert.strictEqual(cut._expireMs(e), Math.max(100, 0.5 * tg[e].beats * 1000));
    assert.strictEqual(whole._expireMs(e), Math.max(100, 0.5 * (tg[e + 1].beat - tg[e].beat) * 1000), 'senza toBeat come prima');
    cut.tick(cut.timeOf(e) + cut._expireMs(e) + 1);
    assert.strictEqual(cut.results[e].status, 'missed');
    assert.strictEqual(cut.results[e + 1].status, 'skipped');
  }

  // fine del giro: expireAll segna mancate le note ancora in attesa (e chiude le tenute) senza toccare le altre
  {
    const ts = new T.TimedSession(targets, { bpm: 60, startMs: 0, tolMs: 100, fromBeat: from, toBeat: to });
    ts.press(targets[idxIn[0]].midi, ts.timeOf(idxIn[0]));
    assert.strictEqual(ts.expireAll(), true);
    assert.deepStrictEqual(ts.results.map((r) => r.status), targets.map((t, i) => (!inRange(t) ? 'skipped' : i === idxIn[0] ? 'ok' : 'missed')));
    assert.ok(ts.finished);
    assert.strictEqual(ts.expireAll(), false, 'già chiuso: nessun cambiamento');
  }

  // tenuta dell'ultima nota: l'ultimo bersaglio dell'intervallo è una minima, il giro non finisce finché non è tenuta
  {
    const hold = T.buildTargets(T.parseExercise('c4/q d4/q | e4/h | f4/h g4/h')); // c 0, d 1, e 2 (2 battiti), f 4, g 6
    const mk = () => new T.TimedSession(hold, { bpm: 60, startMs: 0, tolMs: 100, fromBeat: 0, toBeat: 4 });
    const ts = mk();
    assert.deepStrictEqual(ts.results.map((r) => r.status), ['pending', 'pending', 'pending', 'skipped', 'skipped']);
    ts.press(hold[0].midi, 0); ts.press(hold[1].midi, 1000); ts.press(hold[2].midi, 2000);
    assert.strictEqual(ts.finished, false, 'la minima va ancora tenuta');
    assert.strictEqual(ts.release(hold[2].midi, 2200).type, 'short', 'lasciata presto: rilasciata troppo presto');
    assert.ok(ts.finished);
    const ts2 = mk();
    ts2.press(hold[0].midi, 0); ts2.press(hold[1].midi, 1000); ts2.press(hold[2].midi, 2000);
    ts2.tick(2000 + T.HOLD_FRACTION * 2000 + 1);
    assert.ok(ts2.finished);
    assert.strictEqual(ts2.results[2].status, 'ok');
    // se il giro scade con la nota ancora tenuta, expireAll chiude anche la tenuta (non resta in sospeso)
    const ts3 = mk();
    ts3.press(hold[0].midi, 0); ts3.press(hold[1].midi, 1000); ts3.press(hold[2].midi, 2000);
    ts3.expireAll();
    assert.ok(ts3.finished);
  }

  // riavvio del giro: una nuova sessione sullo stesso intervallo riparte da zero (colori e punteggio azzerati)
  {
    const mk = () => new T.WaitSession(targets, { fromBeat: from, toBeat: to });
    const a = mk();
    a.press(60); // nota sbagliata nel giro
    idxIn.forEach((i) => a.press(targets[i].midi));
    assert.ok(a.finished && T.summary(a).wrong === 1);
    const b = mk();
    assert.ok(!b.finished);
    assert.strictEqual(T.summary(b).wrong, 0);
    assert.strictEqual(b.results.filter((r) => r.status === 'pending').length, idxIn.length);
    assert.ok(b.results.every((r) => r.wrong.length === 0 && r.offsetMs === null));
  }

  // il gesto di ripartenza dalla pianola (primo e ultimo tasto) è indipendente dall'intervallo: i due tasti non arrivano alla sessione e una nuova sessione riparte da zero
  {
    const k = T.restartKeys(49), g = new T.RestartGesture(k);
    assert.strictEqual(g.press(k.low, 0), 'first');
    assert.strictEqual(g.press(k.high, 100), 'done');
    assert.strictEqual(T.restartAvailable(targets, 49), true);
    const w = new T.WaitSession(targets, { fromBeat: from, toBeat: to });
    w.press(targets[idxIn[0]].midi);
    const again = new T.WaitSession(targets, { fromBeat: from, toBeat: to }); // quello che fa start() dopo il gesto
    assert.strictEqual(again.index, idxIn[0]);
    assert.strictEqual(T.summary(again).ok, 0);
  }

  // partenza con la prima nota: quella dell'intervallo; nessuna nota nell'intervallo = non parte
  {
    assert.strictEqual(T.startsOn(null, targets, targets[idxIn[0]].midi, from, to), true);
    assert.deepStrictEqual(T.firstGroup(targets, from, to).map((t) => t.beat), [2]);
    assert.deepStrictEqual(T.firstGroup(targets, 7, 7), [], 'intervallo vuoto');
    assert.deepStrictEqual(T.firstGroup(targets, 5.5, 6), [], 'nessuna nota tra 5,5 e 6');
    assert.strictEqual(T.startsOn(null, targets, targets[0].midi, 5.5, 6), false);
    assert.deepStrictEqual(T.firstGroup(targets, from).map((t) => t.beat), [2], 'senza fine come prima');
    // a prova finita (il giro è chiuso) la prima nota riparte
    const w = new T.WaitSession(targets, { fromBeat: from, toBeat: to });
    idxIn.forEach((i) => w.press(targets[i].midi));
    assert.strictEqual(T.startsOn(w, targets, targets[idxIn[0]].midi, from, to), true);
  }
}

// --- giri a tempo: i giri si susseguono sull'orologio, con una conta all'inizio e un respiro (gapBeats, 0 = senza pausa) tra un giro e l'altro
{
  const p = { firstMs: 5000, beatMs: 500, countBeats: 4, gapBeats: 1, fromBeat: 2, toBeat: 6 }; // 4 battiti per giro
  const L = p.toBeat - p.fromBeat;
  // giro 0: la conta (4 battiti) poi «Via!» a goMs; il giro dura L battiti; il giro n+1 parte dopo L + gap battiti dal precedente
  const t0 = T.lapTiming(0, p), t1 = T.lapTiming(1, p), t2 = T.lapTiming(2, p);
  assert.strictEqual(t0.goMs, p.firstMs + p.countBeats * p.beatMs);
  assert.strictEqual(t0.startMs, t0.goMs - p.fromBeat * p.beatMs, 'startMs = istante del battito 0, come nella sessione');
  assert.strictEqual(t0.endMs, t0.goMs + L * p.beatMs);
  assert.strictEqual(t0.cueFirstMs, p.firstMs); assert.strictEqual(t0.cueBeats, p.countBeats);
  assert.strictEqual(t1.goMs, t0.endMs + p.gapBeats * p.beatMs);
  assert.strictEqual(t2.goMs - t1.goMs, (L + p.gapBeats) * p.beatMs, 'passo costante tra i giri');
  assert.strictEqual(t1.cueBeats, p.gapBeats); assert.strictEqual(t1.cueFirstMs, t0.endMs, 'il respiro comincia appena finito l\'intervallo');
  assert.strictEqual(t1.cueFirstMs + t1.cueBeats * p.beatMs, t1.goMs);
  // senza respiro il giro dopo parte esattamente alla fine del precedente e non c'è conta
  const q = { ...p, gapBeats: 0 }, u0 = T.lapTiming(0, q), u1 = T.lapTiming(1, q);
  assert.strictEqual(u1.goMs, u0.endMs); assert.strictEqual(u1.cueBeats, 0);
  // la sessione di un giro, costruita con startMs del giro, ha goMs uguale a quello del giro
  const targetsL = T.buildTargets(T.parseExercise('c4/q d4/q | e4/q f4/q | g4/q a4/q | b4/q c5/q'));
  [0, 1, 5].forEach((n) => {
    const t = T.lapTiming(n, p), ts = new T.TimedSession(targetsL, { bpm: 120, startMs: t.startMs, tolMs: 100, fromBeat: p.fromBeat, toBeat: p.toBeat });
    assert.strictEqual(ts.goMs, t.goMs);
    assert.strictEqual(ts.timeOf(targetsL.findIndex((x) => x.beat === p.fromBeat)), t.goMs, 'la prima nota del giro è attesa al «Via!»');
  });
  // quale giro è in corso: fino alla fine dell'intervallo il giro n, poi (respiro compreso) il giro n+1
  assert.strictEqual(T.lapAt(0, p), 0, 'prima della conta: giro 0');
  assert.strictEqual(T.lapAt(t0.goMs, p), 0);
  assert.strictEqual(T.lapAt(t0.endMs - 1, p), 0);
  assert.strictEqual(T.lapAt(t0.endMs, p), 1, 'allo scadere dell\'intervallo comincia il respiro del giro 1');
  assert.strictEqual(T.lapAt(t1.goMs - 1, p), 1);
  assert.strictEqual(T.lapAt(t1.endMs - 1, p), 1);
  assert.strictEqual(T.lapAt(t1.endMs, p), 2);
  assert.strictEqual(T.lapAt(t2.goMs, p), 2);
  for (let n = 0; n < 6; n++) {
    const t = T.lapTiming(n, p), e = T.lapTiming(n, q);
    assert.strictEqual(T.lapAt(t.goMs + 1, p), n);
    assert.strictEqual(T.lapAt(t.endMs - 1, p), n);
    assert.strictEqual(T.lapAt(e.goMs + 1, q), n);
    assert.strictEqual(T.lapAt(e.endMs - 1, q), n);
  }
  // click del metronomo e della conta per giro: k = battiti dal primo click, tipo e accento (primo battito della battuta)
  const bpb = 2, c0 = T.lapClicks(0, p, bpb), c1 = T.lapClicks(1, p, bpb);
  assert.deepStrictEqual(c0.filter((c) => c.kind === 'cue').map((c) => c.k), [0, 1, 2, 3]);
  assert.deepStrictEqual(c0.filter((c) => c.kind === 'via').map((c) => c.k), [4], '«Via!» alla partenza');
  const clicks0 = c0.filter((c) => c.kind === 'click');
  assert.deepStrictEqual(clicks0.map((c) => c.k), [4, 5, 6, 7], 'un click per battito dell\'intervallo, dal «Via!»');
  assert.deepStrictEqual(clicks0.map((c) => c.accent), [2, 3, 4, 5].map((b) => b % bpb === 0), 'accento sul primo battito della battuta');
  assert.deepStrictEqual(c1.filter((c) => c.kind === 'cue').map((c) => c.k), [8], 'respiro di 1 battito');
  assert.deepStrictEqual(c1.filter((c) => c.kind === 'via').map((c) => c.k), [9]);
  assert.deepStrictEqual(c1.filter((c) => c.kind === 'click').map((c) => c.k), [9, 10, 11, 12]);
  // ogni segnale cade sull'istante del suo battito: coerenza con lapTiming
  assert.strictEqual(p.firstMs + c1.find((c) => c.kind === 'via').k * p.beatMs, t1.goMs);
  assert.strictEqual(p.firstMs + c1.find((c) => c.kind === 'cue').k * p.beatMs, t1.cueFirstMs);
  assert.deepStrictEqual(T.lapClicks(1, q, bpb).filter((c) => c.kind !== 'click'), [], 'senza respiro nessun segnale tra i giri');
  assert.deepStrictEqual(T.lapClicks(1, q, bpb).map((c) => c.k), [8, 9, 10, 11], 'il giro 1 senza respiro inizia dove finisce il giro 0');
  // la conta del giro 0 è quella di countInCue
  c0.filter((c) => c.kind !== 'click').forEach((c) => assert.deepStrictEqual({ freq: c.freq, dur: c.dur }, T.countInCue(c.k, p.countBeats)));

  // punteggi dei giri
  assert.deepStrictEqual(T.loopSummary([]), { laps: 0, best: null, last: null, mean: null });
  assert.deepStrictEqual(T.loopSummary([80]), { laps: 1, best: 80, last: 80, mean: 80 });
  const ps = [70, 100, 85];
  assert.deepStrictEqual(T.loopSummary(ps), { laps: 3, best: Math.max(...ps), last: 85, mean: Math.round(ps.reduce((a, b) => a + b, 0) / ps.length) });
}

// --- impostazioni dell'intervallo, di «Ripeti» e della modalità informazioni
{
  const ok = { fromBar: 2, toBar: 5, loop: true, loopGap: 2, info: true };
  assert.deepStrictEqual(T.sanitizeSettings(JSON.stringify(ok)), ok, 'round-trip');
  assert.deepStrictEqual(T.sanitizeSettings(JSON.stringify({ fromBar: 3 })), { fromBar: 3 }, 'solo l\'inizio');
  [[1, true], [999, true], [0, false], [1000, false], [2.5, false], ['3', false], [-1, false], [null, false]].forEach(([v, keep]) => {
    assert.strictEqual('fromBar' in T.sanitizeSettings(JSON.stringify({ fromBar: v })), keep, 'fromBar ' + v);
    assert.strictEqual('toBar' in T.sanitizeSettings(JSON.stringify({ toBar: v })), keep, 'toBar ' + v);
  });
  [[0, true], [4, true], [-1, false], [5, false], [1.5, false], ['1', false]].forEach(([v, keep]) => assert.strictEqual('loopGap' in T.sanitizeSettings(JSON.stringify({ loopGap: v })), keep, 'loopGap ' + v));
  assert.strictEqual('toBar' in T.sanitizeSettings(JSON.stringify({ fromBar: 5, toBar: 3 })), false, 'fine prima dell\'inizio: scartata');
  assert.strictEqual(T.sanitizeSettings(JSON.stringify({ fromBar: 5, toBar: 3 })).fromBar, 5);
  assert.strictEqual(T.sanitizeSettings(JSON.stringify({ toBar: 3 })).toBar, 3, 'senza inizio la fine si tiene');
  ['loop', 'info'].forEach((k) => {
    assert.strictEqual(T.sanitizeSettings(JSON.stringify({ [k]: false }))[k], false);
    assert.strictEqual(k in T.sanitizeSettings(JSON.stringify({ [k]: 'sì' })), false);
    assert.strictEqual(k in T.sanitizeSettings(JSON.stringify({ [k]: 1 })), false);
  });
}

// --- «Più informazioni» sullo spartito: durata, posizione, intervalli, tonalità, grado, accordi, battute, simboli
{
  const stripOct = (n) => n.replace(/-?\d+$/, '');
  const SYL = { Do: 0, Re: 2, Mi: 4, Fa: 5, Sol: 7, La: 9, Si: 11 };
  const mod12 = (x) => ((x % 12) + 12) % 12;
  const pcOfName = (n) => mod12(SYL[n.replace(/[♯♭]/, '')] + (n.includes('♯') ? 1 : n.includes('♭') ? -1 : 0)); // il nome di una tonalità in classe di altezza (0-11), indipendente da NAMES_IT
  const tonicOfMajor = (f) => { let pc = 0; for (let i = 0; i < Math.abs(f); i++) pc = mod12(pc + (f > 0 ? 7 : 5)); return pc; }; // giro delle quinte: un diesis = quinta su, un bemolle = quarta su

  // durata: figura e punti dai battiti
  T.DURATIONS.forEach((d) => {
    assert.deepStrictEqual([T.durationName(d.beats).figure, T.durationName(d.beats).dots, T.durationName(d.beats).text], [d.nameIt, 0, d.nameIt]);
    const p = T.durationName(d.beats * 1.5), pp = T.durationName(d.beats * 1.75);
    assert.deepStrictEqual([p.figure, p.dots, p.text], [d.nameIt, 1, d.nameIt + ' puntata']);
    assert.deepStrictEqual([pp.figure, pp.dots, pp.text], [d.nameIt, 2, d.nameIt + ' con doppio punto']);
  });
  assert.strictEqual(T.durationName(1 / 3).figure, null, 'terzine e altro: nessuna figura inventata');
  assert.ok(/battit/.test(T.durationName(1 / 3).text));
  assert.strictEqual(T.durationName(5).figure, null, '5 battiti = semibreve legata a una semiminima: nessuna figura sola');
  Object.entries({ 1: '1 battito', 2: '2 battiti', 4: '4 battiti', 0.5: '½ battito', 0.25: '¼ di battito', 0.75: '¾ di battito', 1.5: '1½ battiti', 2.5: '2½ battiti' }).forEach(([b, txt]) => assert.strictEqual(T.beatsText(Number(b)), txt));
  assert.strictEqual(T.beatsText(1 / 3), '0,33 battiti');

  // posizione: battuta (da 1) e battito nella battuta (da 1, anche frazionario)
  {
    const bars = [0, 2, 4, 7], at = (b) => T.beatPosition(b, bars);
    assert.deepStrictEqual([at(0).bar, at(0).beat], [1, 1]);
    assert.deepStrictEqual([at(1.5).bar, at(1.5).beat], [1, 2.5]);
    assert.deepStrictEqual([at(2).bar, at(2).beat], [2, 1]);
    assert.deepStrictEqual([at(6.5).bar, at(6.5).beat], [3, 3.5]);
    assert.deepStrictEqual([at(7).bar, at(7).beat], [4, 1]);
    assert.strictEqual(at(6.5).text, 'battuta 3, battito 3½');
    assert.strictEqual(at(0).text, 'battuta 1, battito 1');
  }

  // intervalli: il numero della parola è la distanza in note della scala (seconda, terza...), la qualità segue i semitoni
  {
    const ORD = ['unisono', 'seconda', 'seconda', 'terza', 'terza', 'quarta', 'quarta', 'quinta', 'sesta', 'sesta', 'settima', 'settima', 'ottava'];
    const QUAL = { minore: [1, 3, 8, 10], maggiore: [2, 4, 9, 11], giusta: [5, 7, 12], aumentata: [6] };
    for (let s = 0; s <= 12; s++) {
      const i = T.intervalInfo(s);
      assert.ok(i.name.startsWith(ORD[s]), `${s}: ${i.name}`);
      const q = Object.keys(QUAL).find((k) => QUAL[k].includes(s));
      if (q) assert.ok(i.name.includes(q), `${s}: ${i.name}`);
      assert.strictEqual(i.semitones, s);
      assert.strictEqual(T.intervalInfo(-s).semitones, s);
      assert.strictEqual(T.intervalInfo(-s).name, i.name, 'verso diverso, stesso nome');
      assert.strictEqual(i.direction, s === 0 ? 'unisono' : 'ascendente');
      assert.strictEqual(T.intervalInfo(-s).direction, s === 0 ? 'unisono' : 'discendente');
    }
    assert.ok(T.intervalInfo(6).name.includes('tritono'));
    assert.strictEqual(T.intervalInfo(12).octaves, 0);
    const c = T.intervalInfo(16);
    assert.deepStrictEqual([c.octaves, c.semitones], [1, 16]);
    assert.strictEqual(c.name, T.intervalInfo(4).name + " più un'ottava");
    assert.strictEqual(T.intervalInfo(24).name, '2 ottave');
    assert.strictEqual(T.intervalInfo(36 + 7).name, T.intervalInfo(7).name + ' più 3 ottave');
    assert.ok(/3 semitoni/.test(T.intervalInfo(3).text) && /1 semitono(?!i)/.test(T.intervalInfo(1).text), 'singolare e plurale');
  }

  // tonalità dall'armatura (quinte): tonica, alterazioni nell'ordine giusto, relativa minore
  for (let f = -7; f <= 7; f++) {
    const k = T.scoreKeyInfo(f, 'major'), m = T.scoreKeyInfo(f, 'minor');
    assert.strictEqual(pcOfName(k.tonic), tonicOfMajor(f), 'maggiore con armatura ' + f);
    assert.strictEqual(k.tonicPc, tonicOfMajor(f));
    assert.strictEqual(pcOfName(m.tonic), mod12(tonicOfMajor(f) + 9), 'relativa minore con armatura ' + f);
    assert.deepStrictEqual([k.name, m.name], [k.tonic + ' maggiore', m.tonic + ' minore']);
    assert.strictEqual(k.accidentals.length, Math.abs(f));
    assert.strictEqual(k.kind, f > 0 ? 'diesis' : f < 0 ? 'bemolli' : null);
    // la scala maggiore usa ogni lettera una volta, da quella della tonica: una lettera è alterata nell'armatura se la sua nota nella scala è un semitono sopra (diesis) o sotto (bemolle) quella naturale
    const LET = Object.keys(SYL), t0 = LET.indexOf(k.tonic.replace(/[♯♭]/, '')), sharps = [], flats = [];
    [0, 2, 4, 5, 7, 9, 11].forEach((o, i) => {
      const syl = LET[(t0 + i) % 7], d = mod12(mod12(tonicOfMajor(f) + o) - SYL[syl]);
      assert.ok([0, 1, 11].includes(d), `${syl} con armatura ${f}`);
      if (d === 1) sharps.push(syl); else if (d === 11) flats.push(syl);
    });
    assert.deepStrictEqual([...(f > 0 ? sharps : flats)].sort(), k.accidentals.slice().sort(), 'alterazioni con armatura ' + f);
    assert.strictEqual((f > 0 ? flats : sharps).length, 0, 'solo diesis o solo bemolli');
  }
  assert.strictEqual(T.scoreKeyInfo(8, 'major'), null);
  assert.strictEqual(T.scoreKeyInfo(1.5, 'major'), null);
  assert.strictEqual(T.scoreKeyInfo(undefined, 'major'), null);
  assert.strictEqual(T.scoreKeyInfo(0).mode, 'major', 'senza modo: maggiore');
  assert.strictEqual(T.scoreKeyInfo(0, 'none').mode, 'major');

  // grado nella tonalità: maggiore e minore (naturale), in qualunque ottava; fuori scala = nota alterata
  {
    const MAJ = [0, 2, 4, 5, 7, 9, 11], MIN = [0, 2, 3, 5, 7, 8, 10], ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'];
    for (let f = -7; f <= 7; f++) {
      [['major', MAJ, tonicOfMajor(f)], ['minor', MIN, mod12(tonicOfMajor(f) + 9)]].forEach(([mode, offs, tonic]) => {
        for (let pc = 0; pc < 12; pc++) {
          [36, 60, 84].forEach((base) => {
            const g = T.scaleDegree(base + pc, f, mode), i = offs.indexOf(mod12(pc - tonic));
            if (i >= 0) assert.deepStrictEqual([g.degree, g.roman, g.inKey], [i + 1, ROMAN[i], true], `${mode} ${f} pc ${pc}`);
            else assert.deepStrictEqual([g.degree, g.inKey], [null, false], `${mode} ${f} pc ${pc} alterata`);
            assert.ok(g.text.includes(T.scoreKeyInfo(f, mode).name));
          });
        }
      });
    }
    assert.ok(/tonica/.test(T.scaleDegree(60, 0, 'major').text) && /dominante/.test(T.scaleDegree(67, 0, 'major').text) && /sensibile/.test(T.scaleDegree(71, 0, 'major').text));
    assert.strictEqual(T.scaleDegree(60, undefined, 'major'), null, 'senza armatura nota non si inventa un grado');
  }

  // nota: nome, ottava (C4 = Do centrale), durata, posizione, mano, dito, intervallo dalla precedente, grado e tasto
  {
    const bars = [0, 2, 4], ctx = { prev: { midi: 64 }, fifths: 0, mode: 'major', beatsPerBar: 2, barStarts: bars, keys: 49, finger: '3', clef: 'G' };
    const t = { midi: 67, midis: [67], beat: 3.5, beats: 0.5, part: 'melody', staff: 1 };
    const n = T.noteInfo(t, ctx);
    assert.deepStrictEqual([n.name, n.nameIt, n.letter, n.syllable, n.octave, n.midi], [T.noteName(67), T.noteNameIt(67), 'G', 'Sol', Math.floor(67 / 12) - 1, 67]);
    assert.strictEqual(n.octave, 4);
    assert.strictEqual(n.duration.figure, 'croma');
    assert.deepStrictEqual([n.position.bar, n.position.beat], [2, 2.5]);
    assert.strictEqual(n.hand, 'destra');
    assert.strictEqual(n.finger, '3');
    assert.deepStrictEqual([n.interval.semitones, n.interval.direction, n.interval.name], [3, 'ascendente', T.intervalInfo(3).name]);
    assert.deepStrictEqual([n.degree.degree, n.degree.roman], [5, 'V']);
    assert.deepStrictEqual(n.keyPos, T.keyPosition(67, 49));
    assert.strictEqual(n.black, false);
    assert.ok(n.title.includes(n.name) && n.title.includes(n.nameIt));
    const rows = Object.fromEntries(n.rows);
    ['Nota', 'Durata', 'Posizione', 'Mano', 'Dito', 'Dalla nota precedente', 'Nella tonalità', 'Tasto'].forEach((l) => assert.ok(typeof rows[l] === 'string' && rows[l], 'riga ' + l));
    assert.ok(rows.Nota.includes('MIDI 67') && rows.Nota.includes('ottava 4'));
    assert.ok(rows.Posizione.includes(n.position.text));
    assert.ok(rows.Tasto.includes(`n. ${n.keyPos.index}`));
    // nota nera, senza precedente, dito, armatura; tasto fuori dalla tastiera
    const b = T.noteInfo({ midi: 61, midis: [61], beat: 0, beats: 1, part: 'bass', staff: 2 }, { prev: null, beatsPerBar: 2, barStarts: bars, keys: 25 });
    assert.deepStrictEqual([b.black, b.accidental, b.hand, b.interval, b.degree, b.finger, b.keyPos], [true, 'b', 'sinistra', null, null, null, T.keyPosition(61, 25)]); // senza armatura: tabella di Do maggiore (Reb)
    const br = Object.fromEntries(b.rows);
    assert.ok(/nero/.test(br.Tasto) && !/fuori/.test(br.Tasto), 'C#4 su 25 tasti (da C3) c\'è ed è nero');
    assert.ok(!('Dito' in br) && !('Nella tonalità' in br), 'senza dito e senza armatura le righe non ci sono');
    assert.ok(/prima nota/.test(br['Dalla nota precedente']));
    const far = Object.fromEntries(T.noteInfo({ midi: 36, midis: [36], beat: 0, beats: 1, part: 'bass', staff: 2 }, { beatsPerBar: 2, barStarts: bars, keys: 25 }).rows);
    assert.ok(/fuori/.test(far.Tasto), 'C2 non c\'è su 25 tasti (da C3)');
    assert.ok(/nero/.test(T.noteInfo({ midi: 61, midis: [61], beat: 0, beats: 1, part: 'melody', staff: 1 }, { beatsPerBar: 2, barStarts: bars, keys: 49 }).rows.find((r) => r[0] === 'Tasto')[1]));
    // articolazioni e dinamica, se ci sono
    const a = T.noteInfo(t, { ...ctx, articulations: ['staccato', 'boh'], dynamic: 'mf' });
    assert.deepStrictEqual(a.articulations.map((x) => x.id), ['staccato'], 'quelle sconosciute si scartano');
    assert.strictEqual(a.dynamic.id, 'mf');
    assert.ok(Object.fromEntries(a.rows).Articolazione && Object.fromEntries(a.rows).Dinamica);
    assert.strictEqual(T.noteInfo(t, ctx).dynamic, null);
  }

  // accordi: riconoscimento con rivolti
  {
    const rotate = (ms, k) => { let r = ms.slice(); for (let i = 0; i < k; i++) r = [...r.slice(1), r[0] + 12]; return r; };
    const ROLE = { 0: 'fondamentale', 3: 'terza minore', 4: 'terza maggiore', 7: 'quinta giusta', 10: 'settima minore', 11: 'settima maggiore' };
    T.CHORD_TYPES.forEach((type) => {
      for (let pc = 0; pc < 12; pc++) {
        const ms = T.chordMidis(48 + pc, type.id), a = T.chordAnalysis(ms);
        assert.deepStrictEqual([a.type, a.root, a.inversion, a.symbol], [type.id, pc, 0, T.chordSymbol(ms)], `${type.id} ${pc}`);
        assert.strictEqual(a.typeIt, type.nameIt);
        assert.deepStrictEqual(a.notes.map((n) => n.midi), ms);
        if (type.intervals.every((i) => i in ROLE)) assert.deepStrictEqual(a.notes.map((n) => n.role), type.intervals.map((i) => ROLE[i]));
      }
    });
    // rivolti (tipi senza ambiguità: sus2/sus4 si scambiano tra loro, aug è simmetrico, il primo rivolto di m7 si legge come accordo di 6: regole in chordAnalyze)
    ['maj', 'min', 'dim', '7', 'maj7'].forEach((id) => {
      for (let pc = 0; pc < 12; pc++) {
        const ms = T.chordMidis(48 + pc, id);
        for (let k = 1; k < ms.length; k++) {
          const r = rotate(ms, k), a = T.chordAnalysis(r);
          assert.deepStrictEqual([a.type, a.root, a.inversion], [id, pc, k], `${id} ${pc} rivolto ${k}`);
          assert.strictEqual(a.symbol, T.chordSymbol(ms), 'la sigla è quella dello stato fondamentale');
          assert.strictEqual(a.slash, `${a.symbol}/${refBassName(refRootNames[pc], id, k)}`);
          assert.strictEqual(T.chordSymbol(r), a.slash, 'chordSymbol dà la sigla con il basso slash (regole di chordAnalyze)');
        }
      }
    });
    // ruoli dei tipi aggiunti con gli Accordi: nomi dei gradi come in CHORD_TYPES[].degrees
    const roles = (id) => T.chordAnalysis(T.chordMidis(48, id)).notes.map((n) => n.role);
    assert.deepStrictEqual(roles('dim7'), ['fondamentale', 'terza minore', 'quinta diminuita', 'settima diminuita']);
    assert.deepStrictEqual(roles('add9'), ['fondamentale', 'terza maggiore', 'quinta giusta', 'nona']);
    assert.deepStrictEqual(roles('6'), ['fondamentale', 'terza maggiore', 'quinta giusta', 'sesta']);
    assert.ok(T.CHORD_TYPES.every((c) => T.chordAnalysis(T.chordMidis(48, c.id)).notes.every((n) => typeof n.role === 'string')), 'nessun ruolo mancante');
    assert.strictEqual(T.chordAnalysis([48, 52, 55]).inversionText, 'stato fondamentale');
    assert.strictEqual(T.chordAnalysis(rotate([48, 52, 55], 1)).inversionText, 'primo rivolto');
    assert.strictEqual(T.chordAnalysis(rotate([48, 52, 55], 2)).inversionText, 'secondo rivolto');
    assert.strictEqual(T.chordAnalysis(rotate([48, 52, 55, 58], 3)).inversionText, 'terzo rivolto');
    assert.strictEqual(T.chordAnalysis([48, 52, 55, 60]).symbol, 'C', 'raddoppio: stessa sigla');
    assert.strictEqual(T.chordAnalysis([48, 55]), null, 'due note non sono un accordo');
    assert.strictEqual(T.chordAnalysis([48, 50, 52]), null, 'cluster non riconosciuto');
    assert.strictEqual(T.chordAnalysis([60]), null);
    // dettaglio dell'accordo del basso
    const bars = [0, 2, 4], ctx = { fifths: 0, mode: 'major', beatsPerBar: 2, barStarts: bars, keys: 49 };
    const d = T.chordDetail({ midis: [48, 52, 55], beat: 2, beats: 2, part: 'bass', staff: 2, chord: true }, ctx);
    assert.strictEqual(d.symbol, 'C');
    assert.ok(d.title.includes('C') && d.title.includes('Do maggiore'));
    const rows = Object.fromEntries(d.rows);
    assert.ok(rows.Note.includes('C3') && rows.Note.includes('E3') && rows.Note.includes('G3') && rows.Note.includes('Do3'));
    assert.ok(rows.Tipo.includes('maggiore') && rows.Tipo.includes('stato fondamentale'));
    assert.ok(rows.Posizione.includes('battuta 2') && rows.Durata.includes('minima') && rows.Mano.includes('sinistra'));
    assert.ok(rows['Nella tonalità'].includes('I') && rows['Nella tonalità'].includes('tonica'));
    assert.deepStrictEqual(d.keys.map((k) => k.midi), [48, 52, 55]);
    const u = T.chordDetail({ midis: [60, 62, 64], beat: 0, beats: 1, part: 'bass', staff: 2, chord: true }, ctx);
    assert.strictEqual(u.symbol, null);
    assert.ok(/non riconosciuto|nessuna sigla/.test(Object.fromEntries(u.rows).Tipo));
  }

  // battuta: numero, battiti, note per mano, intervallo tra la più grave e la più acuta
  {
    const bars = [0, 2, 4, 6], tg = targets;
    const b2 = T.barInfo(tg, bars, 8, 2, { beatsPerBar: 2 });
    assert.deepStrictEqual([b2.bar, b2.startBeat, b2.endBeat, b2.beats, b2.count], [2, 2, 4, 2, 4]);
    assert.deepStrictEqual(b2.parts.map((p) => [p.part, p.names]), [['melody', ['G4', 'G4', 'E4', 'C4']]]);
    assert.deepStrictEqual([b2.low.name, b2.high.name], ['C4', 'G4']);
    assert.deepStrictEqual(b2.range, T.intervalInfo(67 - 60));
    const rows = Object.fromEntries(b2.rows);
    assert.ok(rows.Battiti.includes('2 battiti') && rows.Note.includes('G4') && rows['Estensione'].includes('C4') && rows['Estensione'].includes('G4'));
    // melodia e basso con accordo
    const two = T.buildTargets(T.parseExercise('g4/q e4/q | c4/h'), T.parseExercise('c3+e3+g3/h | c3+e3+g3/h'));
    const c1 = T.barInfo(two, [0, 2], 4, 1, { beatsPerBar: 2 });
    assert.deepStrictEqual(c1.parts.map((p) => [p.part, p.names]), [['bass', ['C3+E3+G3']], ['melody', ['G4', 'E4']]]);
    assert.deepStrictEqual([c1.low.midi, c1.high.midi], [48, 67]);
    assert.deepStrictEqual(c1.range, T.intervalInfo(67 - 48));
    assert.strictEqual(c1.chords, 1);
    // battuta senza note da suonare
    const rest = T.barInfo(T.buildTargets(T.parseExercise('c4/h | r/h')), [0, 2], 4, 2, { beatsPerBar: 2 });
    assert.deepStrictEqual([rest.count, rest.low, rest.high, rest.range], [0, null, null, null]);
    assert.ok(Object.fromEntries(rest.rows).Note.includes('pausa'));
    // ultima battuta: finisce a totalBeats
    assert.strictEqual(T.barInfo(tg, bars, 8, 4, { beatsPerBar: 2 }).endBeat, 8);
  }

  // chiave, armatura, tempo
  {
    const g = T.symbolInfo('clef', { clef: 'G' }), f = T.symbolInfo('clef', { clef: 'F' });
    assert.ok(/violino/.test(g.title) && g.text.includes(T.noteName(67)) && /destra/.test(g.text), 'chiave di violino: la riga del Sol sopra il Do centrale (G4)');
    assert.ok(/basso/.test(f.title) && f.text.includes(T.noteName(53)) && /sinistra/.test(f.text), 'chiave di basso: la riga del Fa sotto il Do centrale (F3)');
    assert.strictEqual(T.symbolInfo('clef', { clef: 'X' }), null);
    const k0 = T.symbolInfo('key', { fifths: 0 }), k2 = T.symbolInfo('key', { fifths: 2 }), k3 = T.symbolInfo('key', { fifths: -3 });
    assert.ok(/nessun/.test(k0.text) && k0.text.includes('Do maggiore') && k0.text.includes('La minore'));
    assert.ok(k2.title.includes('2') && /diesis/.test(k2.title) && k2.text.includes(T.scoreKeyInfo(2).accidentals.join(', ')) && k2.text.includes('Re maggiore'));
    assert.ok(/bemolli/.test(k3.title) && k3.text.includes(T.scoreKeyInfo(-3).accidentals.join(', ')) && k3.text.includes('Mi♭ maggiore'));
    assert.strictEqual(T.symbolInfo('key', { fifths: 9 }), null);
    const t24 = T.symbolInfo('time', { timeSig: '2/4' }), t68 = T.symbolInfo('time', { timeSig: '6/8' });
    assert.ok(t24.title.includes('2/4') && t24.text.includes('2 battiti') && t24.text.includes('semiminima'));
    assert.ok(t68.text.includes('6') && t68.text.includes('croma'));
    assert.strictEqual(T.symbolInfo('time', { timeSig: 'boh' }), null);
    assert.strictEqual(T.symbolInfo('boh', {}), null);
  }

  // dinamiche e articolazioni (se il file le contiene): nome italiano e spiegazione; sconosciute = null
  {
    ['pp', 'p', 'mp', 'mf', 'f', 'ff'].forEach((id) => { const d = T.dynamicInfo(id); assert.strictEqual(d.id, id); assert.ok(d.name && d.text); });
    assert.strictEqual(T.dynamicInfo('MF').id, 'mf', 'maiuscole');
    const order = ['pp', 'p', 'mp', 'mf', 'f', 'ff'].map((id) => T.dynamicInfo(id).level);
    assert.deepStrictEqual(order, order.slice().sort((a, b) => a - b), 'dal più piano al più forte');
    assert.strictEqual(T.dynamicInfo('zz'), null);
    ['staccato', 'tenuto', 'accent', 'strongaccent', 'staccatissimo'].forEach((id) => { const a = T.articulationInfo(id); assert.strictEqual(a.id, id); assert.ok(a.name && a.text); });
    assert.strictEqual(T.articulationInfo('Staccato').id, 'staccato');
    assert.strictEqual(T.articulationInfo('boh'), null);
    // dinamica in vigore a un battito: l'ultima scritta all'inizio di quel battito o prima (la lista può essere in qualunque ordine); nessuna prima = null
    const list = [{ at: 4, id: 'p' }, { at: 0, id: 'mf' }, { at: 8, id: 'ff' }];
    assert.strictEqual(T.dynamicAt(list, 0), 'mf');
    assert.strictEqual(T.dynamicAt(list, 3.99), 'mf');
    assert.strictEqual(T.dynamicAt(list, 4), 'p', 'a inizio battuta vale quella nuova');
    assert.strictEqual(T.dynamicAt(list, 100), 'ff');
    assert.strictEqual(T.dynamicAt([{ at: 2, id: 'p' }], 1), null, 'prima della prima dinamica nessuna');
    assert.strictEqual(T.dynamicAt([], 5), null);
    assert.strictEqual(T.dynamicAt(undefined, 5), null);
  }
}

// --- bemolli dove servono: nomi delle note con preferenza, per tonalità e per accordo (decisione dell'utente del 2026-12-05)
{
  const NAT_PCS = [0, 2, 4, 5, 7, 9, 11];
  // noteName / noteNameIt: senza preferenza restano con i diesis; 'b' dà i bemolli (solo il secondo argomento esattamente 'b': .map passa l'indice)
  assert.strictEqual(T.noteName(61, 'b'), 'Db4');
  assert.strictEqual(T.noteNameIt(61, 'b'), 'Reb4');
  assert.strictEqual(T.noteName(70, 'b'), 'Bb4');
  assert.strictEqual(T.noteNameIt(70, 'b'), 'Sib4');
  assert.deepStrictEqual([61, 63].map(T.noteName), ['C#4', 'D#4'], 'l\'indice di map non è una preferenza');
  assert.deepStrictEqual([61, 63].map(T.noteNameIt), ['Do#4', 'Re#4']);
  assert.strictEqual(T.noteName(61, '#'), 'C#4');
  for (let m = 21; m <= 108; m++) {
    assert.strictEqual(T.parseSpelled(T.noteName(m, 'b')).midi, m, 'bemolle ' + m);
    if (NAT_PCS.includes(m % 12)) assert.strictEqual(T.noteName(m, 'b'), T.noteName(m), 'tasto bianco ' + m);
    else assert.ok(/^[A-G]b\d$/.test(T.noteName(m, 'b')) && /^[A-G]#\d$/.test(T.noteName(m)), 'tasto nero ' + m);
    assert.strictEqual(T.noteNameIt(m, 'b'), T.syllableOf(T.noteName(m, 'b').replace(/\d+$/, '')) + (Math.floor(m / 12) - 1), 'sillabe ' + m);
  }
  // doppio nome sui tasti neri: C#/Db4 (l'ottava una volta sola)
  assert.strictEqual(T.noteNameBoth(61), 'C#/Db4');
  assert.strictEqual(T.noteNameBoth(70), 'A#/Bb4');
  assert.strictEqual(T.noteNameBoth(60), 'C4');
  assert.strictEqual(T.noteNameItBoth(61), 'Do#/Reb4');
  assert.strictEqual(T.noteNameItBoth(67), 'Sol4');
  for (let m = 21; m <= 108; m++) {
    const b = T.noteNameBoth(m), parts = b.replace(/\d+$/, '').split('/');
    assert.strictEqual(parts.length, NAT_PCS.includes(m % 12) ? 1 : 2, b);
    assert.deepStrictEqual(parts, NAT_PCS.includes(m % 12) ? [T.noteName(m).replace(/\d+$/, '')] : [T.noteName(m).replace(/\d+$/, ''), T.noteName(m, 'b').replace(/\d+$/, '')]);
  }
  assert.strictEqual(T.labelOf([61, 64], true), 'C#/Db4+E4');
  assert.strictEqual(T.labelOf([61, 64]), 'C#4+E4', 'senza il secondo argomento: come prima');

  // nome convenzionale della tonica degli accordi: Fa# e non Sol♭ (scelta documentata in docs/claude/accordi.md)
  assert.deepStrictEqual(T.CHORD_ROOTS, ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B']);

  // keyNames(quinte, modo): i dodici nomi (senza ottava) per classe di nota nel contesto di una tonalità
  // le note della scala hanno l'ortografia della scala (una lettera per grado); le altre: tasto bianco = naturale, tasto nero = diesis con armatura a diesis, bemolle con armatura a bemolli
  for (let f = -7; f <= 7; f++) ['major', 'minor'].forEach((mode) => {
    const names = T.keyNames(f, mode), ki = T.keyInfo(f), scale = (mode === 'minor' ? ki.minorScale : ki.majorScale).notes.map((n) => n.name), tag = `${f} ${mode}`;
    assert.strictEqual(names.length, 12, tag);
    names.forEach((n, pc) => assert.strictEqual(T.parseSpelled(n).pc, pc, `${tag} pc ${pc}: ${n}`));
    scale.forEach((n) => assert.strictEqual(names[T.parseSpelled(n).pc], n, `${tag} scala ${n}`));
    const inScale = new Set(scale.map((n) => T.parseSpelled(n).pc));
    for (let pc = 0; pc < 12; pc++) {
      if (inScale.has(pc)) continue;
      if (NAT_PCS.includes(pc)) assert.strictEqual(names[pc].length, 1, `${tag} tasto bianco fuori scala ${pc}`);
      else if (f > 0) assert.ok(/^[A-G]#$/.test(names[pc]), `${tag} diesis ${pc}: ${names[pc]}`);
      else if (f < 0) assert.ok(/^[A-G]b$/.test(names[pc]), `${tag} bemolle ${pc}: ${names[pc]}`);
    }
  });
  assert.deepStrictEqual(T.keyNames(-3, 'major'), ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B']);
  assert.deepStrictEqual(T.keyNames(4, 'major'), ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']);
  assert.strictEqual(T.keyNames(6, 'major')[5], 'E#', 'Fa# maggiore: il Fa naturale è un Mi#');
  assert.strictEqual(T.keyNames(-7, 'major')[11], 'Cb', 'Do♭ maggiore: il Si è un Do♭');
  assert.deepStrictEqual(T.keyNames(-1, 'minor').slice(0, 5), ['C', 'Db', 'D', 'Eb', 'E'], 'Re minore: Reb e Mib sono bemolli');
  // senza armatura: Do maggiore come i nomi delle toniche (Reb Mib Fa# Lab Sib), La minore con le sensibili alzate (Do# Re# Fa# Sol#, Sib)
  assert.deepStrictEqual(T.keyNames(0, 'major'), T.CHORD_ROOTS);
  assert.deepStrictEqual(T.keyNames(0, 'minor'), ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'Bb', 'B']);
  // armatura sconosciuta o modo assente: come Do maggiore
  assert.deepStrictEqual(T.keyNames(undefined), T.CHORD_ROOTS);
  assert.deepStrictEqual(T.keyNames(null, 'minor'), T.CHORD_ROOTS);
  assert.deepStrictEqual(T.keyNames(9, 'major'), T.CHORD_ROOTS);
  assert.deepStrictEqual(T.keyNames(2, 'none'), T.keyNames(2, 'major'));

  // noteNameIn / noteNameItIn: nome con ottava nel contesto della tonalità
  assert.strictEqual(T.noteNameIn(63, -3, 'major'), 'Eb4');
  assert.strictEqual(T.noteNameItIn(63, -3, 'major'), 'Mib4');
  assert.strictEqual(T.noteNameIn(61, 2, 'major'), 'C#4');
  assert.strictEqual(T.noteNameIn(59, -7, 'major'), 'Cb4', 'Do♭4 è il tasto 59');
  assert.strictEqual(T.noteNameIn(60, 7, 'major'), 'B#3', 'Si#3 è il tasto 60');
  assert.strictEqual(T.noteNameIn(65, 6, 'major'), 'E#4');
  assert.strictEqual(T.noteNameIn(61), 'Db4', 'senza armatura: come Do maggiore');
  assert.strictEqual(T.noteNameIn(66, 1, 'major'), 'F#4');
  assert.strictEqual(T.noteNameIn(70, 1, 'major'), 'A#4', 'fuori dalla scala di Sol: con diesis in armatura, diesis');
  assert.strictEqual(T.noteNameIn(66, -2, 'major'), 'Gb4', 'con bemolli in armatura, bemolli');
  for (let f = -7; f <= 7; f++) ['major', 'minor'].forEach((mode) => {
    for (let m = 21; m <= 108; m++) {
      const n = T.noteNameIn(m, f, mode);
      assert.strictEqual(T.parseSpelled(n).midi, m, `${f} ${mode} ${m}: ${n}`);
      assert.strictEqual(T.noteNameItIn(m, f, mode), T.syllableOf(n.replace(/\d+$/, '')) + T.parseSpelled(n).octave);
    }
  });

  // chordRootName(classe di nota, tonalità opzionale)
  assert.strictEqual(T.chordRootName(3), 'Eb');
  assert.strictEqual(T.chordRootName(6), 'F#');
  for (let pc = 0; pc < 12; pc++) assert.strictEqual(T.chordRootName(pc), refRootNames[pc]);
  assert.strictEqual(T.chordRootName(6, { fifths: -6, mode: 'major' }), 'Gb', 'Sol♭ maggiore: la tonica è Solb');
  assert.strictEqual(T.chordRootName(3, { fifths: 5, mode: 'major' }), 'D#', 'Si maggiore: Re# (sensibile di Mi), non Mib');
  for (let f = -7; f <= 7; f++) for (let pc = 0; pc < 12; pc++) assert.strictEqual(T.chordRootName(pc, { fifths: f, mode: 'major' }), T.keyNames(f, 'major')[pc]);

  // spellChord(midis, nomeTonica, tipo): ogni nota con la lettera del suo grado (una lettera per grado)
  assert.deepStrictEqual(T.spellChord([48, 51, 55], 'C', 'min').map((n) => n.pitch), ['C3', 'Eb3', 'G3']);
  assert.deepStrictEqual(T.spellChord([48, 51, 54], 'C', 'dim').map((n) => n.pitch), ['C3', 'Eb3', 'Gb3']);
  assert.deepStrictEqual(T.spellChord([48, 52, 55, 58], 'C', '7').map((n) => n.pitch), ['C3', 'E3', 'G3', 'Bb3']);
  assert.deepStrictEqual(T.spellChord([51, 55, 58], 'Eb', 'maj').map((n) => n.pitch), ['Eb3', 'G3', 'Bb3']);
  assert.deepStrictEqual(T.spellChord([48, 51, 54, 57], 'C', 'dim7').map((n) => n.pitch), ['C3', 'Eb3', 'Gb3', 'Bbb3'], 'settima diminuita: Sibb');
  assert.deepStrictEqual(T.spellChord([54, 58, 62], 'F#', 'aug').map((n) => n.pitch), ['F#3', 'A#3', 'C##4'], 'quinta aumentata di Fa#: Do doppio diesis');
  assert.deepStrictEqual(T.spellChord([46, 50, 53, 57], 'Bb', 'maj7').map((n) => n.name), ['Bb', 'D', 'F', 'A']);
  assert.deepStrictEqual(T.spellChord([51, 55, 60], 'C', 'min').map((n) => n.pitch), ['Eb3', 'G3', 'C4'], 'rivolto: stesso nome di ogni nota, qualunque ordine');
  assert.deepStrictEqual(T.spellChord([48, 51, 55], 'C', 'min').map((n) => n.nameIt), ['Do', 'Mib', 'Sol']);
  assert.deepStrictEqual(T.spellChord([48, 51, 55], 'C', 'min').map((n) => n.midi), [48, 51, 55]);
  assert.strictEqual(T.spellChord([48, 49, 50], 'C', 'maj'), null, 'note che non sono dell\'accordo');
  assert.strictEqual(T.spellChord([48, 52, 55], 'C', 'xyz'), null);
  T.CHORD_TYPES.forEach((c) => refRootNames.forEach((root, pc) => {
    for (let inv = 0; inv <= T.maxInversion(c.id); inv++) {
      const ms = T.chordMidis(48 + pc, c.id, inv), sp = T.spellChord(ms, root, c.id), names = refChordNames(root, c.id), tag = `${c.id} ${root} rivolto ${inv}`;
      const order = c.intervals.map((v, k) => ({ v: v + (k < inv ? 12 : 0), n: names[k] })).sort((x, y) => x.v - y.v).map((x) => x.n);
      assert.deepStrictEqual(sp.map((n) => n.name), order, tag);
      assert.deepStrictEqual(sp.map((n) => n.midi), ms, tag);
      assert.deepStrictEqual(sp.map((n) => T.parseSpelled(n.pitch).midi), ms, 'i tasti sono quelli giusti ' + tag);
      assert.ok(sp.every((n) => Math.abs(n.acc) <= 2), 'al più un doppio segno ' + tag);
      assert.strictEqual(new Set(sp.map((n) => n.letter)).size, ms.length, 'ogni lettera una sola volta ' + tag);
    }
  }));

  // chordAnalyze / chordSymbol: tonica e basso slash con il nome convenzionale (Ebdim7, C/Eb, Bbmaj7)
  assert.strictEqual(T.chordSymbol([51, 54, 57, 60]), 'Ebdim7');
  assert.strictEqual(T.chordSymbol([51, 55, 60]), 'Cm/Eb');
  assert.strictEqual(T.chordSymbol([46, 50, 53, 57]), 'Bbmaj7');
  assert.strictEqual(T.chordSymbol([51, 55, 58]), 'Eb');
  assert.strictEqual(T.chordSymbol([55, 58, 63]), 'Eb/G', 'Sol Sib Mib = Mib in primo rivolto');
  assert.strictEqual(T.chordSymbol([49, 53, 56], { fifths: 4, mode: 'major' }), 'C#', 'Mi maggiore: Do# è nella scala');
  assert.strictEqual(T.chordSymbol([54, 58, 61]), 'F#');
  assert.strictEqual(T.chordSymbol([54, 58, 61], { fifths: -6, mode: 'major' }), 'Gb');
  assert.strictEqual(T.chordSymbol([54, 58, 61], { fifths: 6, mode: 'major' }), 'F#');
  assert.strictEqual(T.chordSymbol([58, 62, 65, 69], { fifths: -2, mode: 'major' }), 'Bbmaj7');
  const a = T.chordAnalyze([51, 55, 60]);
  assert.deepStrictEqual([a.symbol, a.rootName, a.bassName, a.pc, a.bass, a.inversion], ['Cm/Eb', 'C', 'Eb', 0, 3, 1]);
  const a0 = T.chordAnalyze([48, 52, 55]);
  assert.deepStrictEqual([a0.rootName, a0.bassName], ['C', 'C']);
  // basso con più di un'alterazione (Cdim7/Sibb): si scrive con il nome convenzionale della nota (Cdim7/La)
  assert.strictEqual(T.chordInfo(0, 'dim7', 48, 3).symbol, 'Cdim7/A');
  assert.strictEqual(T.chordInfo(0, 'dim7', 48, 3).readAs, 'Adim7');
  assert.strictEqual(T.chordInfo(0, 'dim7', 48, 3).notes[0], 'Bbb', 'ma la nota scritta resta Sibb');
  assert.strictEqual(T.chordInfo(0, 'dim7', 48, 2).symbol, 'Cdim7/Gb');
  assert.strictEqual(T.chordInfo(1, 'm7b5', 60, 1).symbol, 'Dbm7b5/E', 'Fa♭ è il Mi: il basso si scrive come la nota più comune');
  assert.strictEqual(T.chordInfo(1, 'm7b5', 60, 1).notes[0], 'Fb', 'la nota scritta resta Fa♭ (la terza minore di Reb)');
  assert.strictEqual(T.chordInfo(8, 'maj7', 60, 3).symbol, 'Abmaj7/G');
  assert.strictEqual(T.chordInfo(10, 'min', 60, 1).symbol, 'Bbm/Db');
  assert.deepStrictEqual(T.chordInfo(3, 'maj'), { symbol: 'Eb', rootName: 'Eb', nameIt: 'Mib maggiore', midis: [63, 67, 70], notes: ['Eb', 'G', 'Bb'], notesIt: ['Mib', 'Sol', 'Sib'], pitches: ['Eb4', 'G4', 'Bb4'], inversion: 0, inversionIt: 'stato fondamentale', readAs: null });
  assert.deepStrictEqual(T.chordInfo(0, 'min', 48).notes, ['C', 'Eb', 'G']);
  assert.deepStrictEqual(T.chordInfo(0, 'dim', 48).notes, ['C', 'Eb', 'Gb']);
  assert.deepStrictEqual(T.chordInfo(0, '7', 48).notes, ['C', 'E', 'G', 'Bb']);
  assert.deepStrictEqual(T.chordInfo(0, 'dim7', 48).notes, ['C', 'Eb', 'Gb', 'Bbb']);
  assert.deepStrictEqual(T.chordInfo(0, 'dim7', 48, 1).pitches, ['Eb3', 'Gb3', 'Bbb3', 'C4']);
  assert.deepStrictEqual(T.chordInfo(6, 'aug').notes, ['F#', 'A#', 'C##']);
  assert.deepStrictEqual(T.chordInfo(10, 'maj7').notes, ['Bb', 'D', 'F', 'A']);
  assert.strictEqual(T.chordInfo(10, 'maj7').symbol, 'Bbmaj7');
  assert.strictEqual(T.chordInfo(8, 'maj').notesIt.join(' '), 'Lab Do Mib');

  // chordAnalysis: nomi come nella sezione Accordi (tonica convenzionale, note con una lettera per grado); con la tonalità, la tonica segue la scala
  const ca = T.chordAnalysis([51, 54, 57, 60]);
  assert.deepStrictEqual([ca.symbol, ca.rootName, ca.rootIt, ca.slash], ['Ebdim7', 'Eb', 'Mib', 'Ebdim7']);
  assert.deepStrictEqual(ca.notes.map((n) => n.name), ['Eb3', 'Gb3', 'Bbb3', 'Dbb4']);
  assert.deepStrictEqual(ca.notes.map((n) => n.nameIt), ['Mib3', 'Solb3', 'Sibb3', 'Rebb4']);
  const cb = T.chordAnalysis([66, 70, 73], { fifths: -6, mode: 'major' });
  assert.deepStrictEqual([cb.rootName, cb.symbol].concat(cb.notes.map((n) => n.name)), ['Gb', 'Gb', 'Gb4', 'Bb4', 'Db5']);
  assert.strictEqual(T.chordAnalysis([66, 70, 73]).rootName, 'F#');
  assert.strictEqual(T.chordAnalysis([55, 58, 63]).slash, 'Eb/G');

  // chordDetail: righe con i nomi dell'accordo; accordo non riconosciuto con i nomi della tonalità
  const cd = T.chordDetail({ midis: [51, 54, 57, 60], beat: 0, beats: 2, part: 'bass', staff: 2, chord: true }, { fifths: -3, mode: 'major', beatsPerBar: 2, barStarts: [0, 2], keys: 49 });
  assert.strictEqual(cd.symbol, 'Ebdim7');
  assert.ok(cd.title.includes('Ebdim7') && cd.title.includes('Mib'), cd.title);
  const cdr = Object.fromEntries(cd.rows);
  assert.ok(cdr.Note.includes('Bbb3') && cdr.Note.includes('Dbb4') && cdr.Note.includes('Mib3'), cdr.Note);
  assert.ok(cdr.Composizione.includes('Dbb4 settima diminuita'), cdr.Composizione);
  assert.ok(cdr['Nella tonalità'].includes('Mib') && cdr['Nella tonalità'].includes('tonica'), cdr['Nella tonalità']);
  const un = T.chordDetail({ midis: [60, 63, 64], beat: 0, beats: 1, part: 'bass', staff: 2, chord: true }, { fifths: -3, mode: 'major', beatsPerBar: 2, barStarts: [0, 2] });
  assert.strictEqual(un.symbol, null);
  assert.ok(Object.fromEntries(un.rows).Note.includes('Eb4'), 'senza sigla: nomi della tonalità (bemolli)');
  assert.ok(un.title.includes('Eb4'), un.title);
  const sh = T.chordDetail({ midis: [60, 63, 64], beat: 0, beats: 1, part: 'bass', staff: 2, chord: true }, { fifths: 2, mode: 'major', beatsPerBar: 2, barStarts: [0, 2] });
  assert.ok(Object.fromEntries(sh.rows).Note.includes('D#4'), 'armatura con diesis: diesis');
  // la sigla e le note del pannello coincidono con la sezione Accordi (stesso chordInfo)
  T.CHORD_TYPES.forEach((c) => refRootNames.forEach((root, pc) => {
    const info = T.chordInfo(pc, c.id, 48, 0), d = T.chordAnalysis(info.midis);
    assert.strictEqual(d.slash, info.symbol, `sigla ${c.id} ${root}`);
    assert.deepStrictEqual(d.notes.map((n) => n.name.replace(/-?\d+$/, '')), info.notes, `note ${c.id} ${root}`);
    assert.deepStrictEqual(d.notes.map((n) => n.name), info.pitches, `note con ottava ${c.id} ${root}`);
  }));

  // noteInfo: i nomi seguono la tonalità del brano
  const nt = { midi: 63, midis: [63], beat: 0, beats: 1, part: 'melody', staff: 1 }, nctx = { fifths: -3, mode: 'major', beatsPerBar: 2, barStarts: [0, 2], keys: 49 };
  const nf = T.noteInfo(nt, { ...nctx, prev: { midi: 58 } });
  assert.deepStrictEqual([nf.name, nf.nameIt, nf.letter, nf.accidental, nf.syllable, nf.black, nf.title], ['Eb4', 'Mib4', 'E', 'b', 'Mi', true, 'Eb4 · Mib4']);
  const nfr = Object.fromEntries(nf.rows);
  assert.ok(nfr.Nota.includes('Mib4 (Eb4)') && nfr.Nota.includes('bemolle') && !nfr.Nota.includes('(diesis)'), nfr.Nota);
  assert.ok(nfr.Nota.includes('D#4') && nfr.Nota.includes('Re#4'), 'stesso tasto: l\'altro nome ' + nfr.Nota);
  assert.strictEqual(nf.interval.from, 'Bb3', 'la nota precedente con il nome della tonalità');
  assert.ok(nfr['Dalla nota precedente'].includes('Bb3'), nfr['Dalla nota precedente']);
  assert.deepStrictEqual([nf.degree.degree, nf.degree.roman], [1, 'I']);
  const ns = T.noteInfo({ ...nt, midi: 61, midis: [61] }, { ...nctx, fifths: 2 });
  assert.deepStrictEqual([ns.name, ns.nameIt, ns.accidental, ns.syllable], ['C#4', 'Do#4', '#', 'Do']);
  assert.ok(Object.fromEntries(ns.rows).Nota.includes('diesis') && Object.fromEntries(ns.rows).Nota.includes('Db4'));
  const nw = T.noteInfo({ ...nt, midi: 67, midis: [67] }, nctx);
  assert.deepStrictEqual([nw.name, nw.accidental, nw.black], ['G4', '', false]);
  assert.ok(!/ con |stesso tasto/.test(Object.fromEntries(nw.rows).Nota), 'nota naturale: nessun segno');
  const ne = T.noteInfo({ ...nt, midi: 65, midis: [65] }, { ...nctx, fifths: 6 });
  assert.deepStrictEqual([ne.name, ne.accidental, ne.black], ['E#4', '#', false], 'in Fa# maggiore il Fa naturale si scrive Mi#');
  assert.ok(Object.fromEntries(ne.rows).Nota.includes('F4'), 'stesso tasto di Fa');
  assert.strictEqual(T.noteInfo({ ...nt, midi: 61, midis: [61] }, { beatsPerBar: 2, barStarts: [0, 2] }).name, 'Db4', 'senza armatura: come Do maggiore');
  // barInfo con le note della tonalità
  const bt = [{ midi: 63, midis: [63], beat: 0, beats: 1, part: 'melody', staff: 1 }, { midi: 70, midis: [70], beat: 1, beats: 1, part: 'melody', staff: 1 }];
  const bi = T.barInfo(bt, [0, 2], 2, 1, { fifths: -3, mode: 'major', beatsPerBar: 2 });
  assert.deepStrictEqual(bi.parts[0].names, ['Eb4', 'Bb4']);
  assert.deepStrictEqual([bi.low.name, bi.high.name], ['Eb4', 'Bb4']);
  assert.deepStrictEqual(T.barInfo(bt, [0, 2], 2, 1, { beatsPerBar: 2 }).parts[0].names, ['Eb4', 'Bb4'], 'senza armatura: Mib e Sib come Do maggiore');
  assert.deepStrictEqual(T.barInfo(bt, [0, 2], 2, 1, { fifths: 2, mode: 'major', beatsPerBar: 2 }).parts[0].names, ['D#4', 'A#4'], 'armatura con diesis: diesis');
}

// --- scheda «Guida»: si salva e si ripristina come Pratica e Teoria
{
  assert.strictEqual(T.sanitizeSettings(JSON.stringify({ tab: 'guida' })).tab, 'guida');
  assert.deepStrictEqual(T.sanitizeSettings(JSON.stringify({ tab: 'GUIDA' })), {}, 'solo i nomi esatti delle tre schede');
}

// --- «Tutto il brano»: l'intervallo è l'intero spartito solo da battuta 1 all'ultima
{
  assert.strictEqual(T.isFullRange(1, 8, 8), true);
  assert.strictEqual(T.isFullRange(2, 8, 8), false, 'parte dopo la prima');
  assert.strictEqual(T.isFullRange(1, 7, 8), false, 'finisce prima dell\'ultima');
  assert.strictEqual(T.isFullRange(8, 8, 8), false, 'una battuta sola');
  assert.strictEqual(T.isFullRange(1, 1, 1), true, 'brano di una battuta');
  assert.strictEqual(T.isFullRange(1, 99, 8), true, 'fine oltre l\'ultima: si legge come l\'ultima');
}

// --- interruttore «Selezione»: si spegne (intero brano) e si riaccende ritrovando le stesse battute
{
  const off = T.toggleRange({ from: 3, to: 5, saved: null }, 8);
  assert.deepStrictEqual(off, { from: 1, to: 8, saved: { from: 3, to: 5 } }, 'spegnere: intero brano, la selezione si ricorda');
  assert.deepStrictEqual(T.toggleRange(off, 8), { from: 3, to: 5, saved: null }, 'riaccendere: stesse battute');
  assert.deepStrictEqual(T.toggleRange({ from: 1, to: 8, saved: null }, 8), { from: 1, to: 8, saved: null }, 'niente da riaccendere: nessun cambio');
  assert.deepStrictEqual(T.toggleRange({ from: 8, to: 8, saved: null }, 8), { from: 1, to: 8, saved: { from: 8, to: 8 } }, 'anche una battuta sola');
  assert.deepStrictEqual(T.toggleRange({ from: 1, to: 7, saved: null }, 8), { from: 1, to: 8, saved: { from: 1, to: 7 } }, 'finisce prima dell\'ultima: è una selezione');
}

// --- «Ascolta»: note da suonare al posto dell'utente (legature unite, mano, intervallo, calendario sui battiti)
{
  // halfTone di OSMD = MIDI - 12; time e length in frazioni di semibreve
  const n = (halfTone, length, staff, extra) => ({ halfTone, length, staff, ...extra });
  const steps = [
    { time: 0, notes: [n(48, 0.5, 1), n(36, 0.5, 2)] },
    { time: 0.5, notes: [n(48, 0.25, 1, { tiedFrom: true }), n(40, 0.25, 2)] },
    { time: 0.75, notes: [n(50, 0.25, 1), n(40, 0.25, 2, { tiedFrom: true })] },
  ];
  const pb = T.playbackNotes(steps);
  assert.deepStrictEqual(pb.map((x) => [x.midi, x.beat, x.beats, x.part]), [[48, 0, 2, 'bass'], [60, 0, 3, 'melody'], [52, 2, 2, 'bass'], [62, 3, 1, 'melody']], 'legature unite, ordine per battito, a pari battito prima il basso');
  const tiedUp = T.playbackNotes([
    { time: 0, notes: [n(48, 0.25, 1)] },
    { time: 0.25, notes: [n(48, 0.25, 1, { tiedFrom: true })] },
    { time: 0.5, notes: [n(48, 0.25, 1, { tiedFrom: true })] },
    { time: 0.75, notes: [n(48, 0.25, 1)] },
  ]);
  assert.deepStrictEqual(tiedUp.map((x) => [x.midi, x.beat, x.beats]), [[60, 0, 3], [60, 3, 1]], 'catena di legature = una nota lunga, poi una nuova');
  // stessa altezza su un altro rigo non si unisce
  const other = T.playbackNotes([{ time: 0, notes: [n(48, 0.25, 1), n(48, 0.25, 2)] }, { time: 0.25, notes: [n(48, 0.25, 1, { tiedFrom: true })] }]);
  assert.deepStrictEqual(other.map((x) => [x.part, x.beats]).sort(), [['bass', 1], ['melody', 2]], 'la legatura prosegue sul proprio rigo');
  // legatura senza nota precedente (inizio spartito errato): suona comunque
  assert.deepStrictEqual(T.playbackNotes([{ time: 0, notes: [n(48, 0.25, 1, { tiedFrom: true })] }]).map((x) => [x.midi, x.beats]), [[60, 1]], 'legatura orfana = nota normale');
  assert.throws(() => T.playbackNotes([{ time: 0, notes: [n(NaN, 0.25, 1)] }]), /altezza/, 'altezza non valida');
  assert.throws(() => T.playbackNotes([{ time: 0, notes: [n(48, 0, 1)] }]), /durata/, 'durata non valida');
  assert.deepStrictEqual(T.playbackNotes([{ time: 0, notes: [{ rest: true, length: 0.25, staff: 1 }] }]), [], 'solo pause: nessuna nota');

  // dai bersagli (spartiti VexFlow): ogni nota di ogni accordo
  const fromT = T.playbackFromTargets(T.buildTargets(T.parseExercise('c4/q e4/8 g4/8 | c4/h'), T.parseExercise('c3/h | e3/h')));
  assert.deepStrictEqual(fromT.map((x) => [x.midi, x.beat, x.beats, x.part]), [[48, 0, 2, 'bass'], [60, 0, 1, 'melody'], [64, 1, 0.5, 'melody'], [67, 1.5, 0.5, 'melody'], [52, 2, 2, 'bass'], [60, 2, 2, 'melody']], 'bersagli -> note');
  const chordT = T.playbackFromTargets(T.targetsOf(T.parseExercise('c4+e4+g4/q')));
  assert.deepStrictEqual(chordT.map((x) => x.midi), [60, 64, 67], 'accordo = tre note insieme');

  // mano: tutto, destra, sinistra
  assert.strictEqual(T.playbackPick(pb, 'all').length, pb.length);
  assert.ok(T.playbackPick(pb, 'right').every((x) => x.part === 'melody') && T.playbackPick(pb, 'right').length === 2, 'mano destra');
  assert.ok(T.playbackPick(pb, 'left').every((x) => x.part === 'bass') && T.playbackPick(pb, 'left').length === 2, 'mano sinistra');
  assert.deepStrictEqual(T.playbackPick(pb, 'none'), [], 'niente');
  assert.throws(() => T.playbackPick(pb, 'boh'), /mano/, 'valore sconosciuto');

  // calendario: k = battiti dopo l'origine; solo le note che iniziano dentro [from, to), durata tagliata al confine
  const notes = [{ midi: 60, beat: 0, beats: 2, part: 'melody' }, { midi: 62, beat: 1, beats: 3, part: 'melody' }, { midi: 64, beat: 3.5, beats: 2, part: 'melody' }, { midi: 65, beat: 4, beats: 1, part: 'melody' }];
  assert.deepStrictEqual(T.playbackSchedule(notes, 1, 4, 10), [{ midi: 62, k: 10, beats: 3, part: 'melody' }, { midi: 64, k: 12.5, beats: 0.5, part: 'melody' }], 'intervallo [1,4): la nota che comincia prima non suona, quella lunga tagliata a 4');
  assert.deepStrictEqual(T.playbackSchedule(notes, 0, 100, 0).map((x) => x.k), [0, 1, 3.5, 4], 'tutto il brano');
  assert.deepStrictEqual(T.playbackSchedule([], 0, 4, 0), [], 'vuoto');
  // durata in secondi: legato al battito, mai oltre il confine; una nota breve non scende sotto il minimo udibile
  assert.strictEqual(T.noteSeconds(1, 60), 1 * T.NOTE_HOLD, 'a 60 BPM un battito dura 1 s, con il respiro tra una nota e l\'altra');
  assert.strictEqual(T.noteSeconds(2, 120), 2 * 0.5 * T.NOTE_HOLD, 'a 120 BPM');
  assert.ok(T.NOTE_HOLD > 0.8 && T.NOTE_HOLD <= 1, 'respiro tra note ripetute');
  assert.ok(T.noteSeconds(0.0001, 60) >= T.NOTE_MIN_SEC, 'durata minima');
  // cosa suona in un dato battito: tasti (note, senza doppioni, in ordine) e indici dei bersagli (per colorare le note sullo spartito)
  assert.deepStrictEqual(T.playbackAt(pb, 0), [48, 60], 'al battito 0');
  assert.deepStrictEqual(T.playbackAt(pb, 1.5), [48, 60], 'a metà');
  assert.deepStrictEqual(T.playbackAt(pb, 2), [52, 60], 'il basso cambia a 2, la legata continua (do4 dura fino a 3)');
  assert.deepStrictEqual(T.playbackAt(pb, 3), [52, 62], 'a 3 finisce la nota legata e parte re4; il basso dura fino a 4');
  assert.deepStrictEqual(T.playbackAt(pb, 4), [], 'a 4 è finito tutto (fine esclusa)');
  assert.deepStrictEqual(T.playbackAt(pb, -1), [], 'prima dell\'inizio niente');
  const tg2 = T.buildTargets(T.parseExercise('c4/q r/q e4/h'), null);
  assert.deepStrictEqual([0, 0.99, 1, 1.5, 2, 3.99, 4].map((b) => T.playingTargets(tg2, b)), [[0], [0], [], [], [1], [1], []], 'bersagli che suonano (la pausa non ne ha)');
  // le durate tornano: la somma dei battiti suonati è quella di tutte le note scritte (legate comprese)
  assert.strictEqual(pb.reduce((t, x) => t + x.beats, 0), steps.flatMap((st) => st.notes).reduce((t, x) => t + x.length * 4, 0), 'durata totale');
}

// --- pianoforte a campioni: per ogni nota il campione più vicino (uno ogni 3 semitoni da A0 = 21 a C8 = 108) e la trasposizione
{
  const files = new Set(), names = [];
  for (let m = 21; m <= 108; m++) {
    const sm = T.pianoSample(m);
    files.add(sm.file);
    assert.ok(Math.abs(sm.midi - m) <= 1, `nota ${m}: campione a più di un semitono (${sm.midi})`);
    assert.ok(Math.abs(sm.rate - 2 ** ((m - sm.midi) / 12)) < 1e-12, 'trasposizione = semitoni di scarto');
    assert.strictEqual((sm.midi - 21) % 3, 0, 'i campioni sono ogni 3 semitoni da A0');
    if (m === sm.midi) names.push(sm.file);
  }
  assert.strictEqual(files.size, 30, '30 campioni in tutto');
  assert.deepStrictEqual(names.slice(0, 5), ['A0', 'C1', 'Ds1', 'Fs1', 'A1'], 'nomi come nei file');
  assert.deepStrictEqual([T.pianoSample(60).file, T.pianoSample(60).rate], ['C4', 1], 'do centrale = C4 senza trasposizione');
  assert.strictEqual(T.pianoSample(61).file, 'C4', 'do# usa C4 un semitono su');
  assert.strictEqual(T.pianoSample(62).file, 'Ds4', 're usa re#4 un semitono giù');
  assert.strictEqual(T.pianoSample(108).file, 'C8'); assert.strictEqual(T.pianoSample(21).file, 'A0');
  // fuori dall'estensione del pianoforte: si usa il campione dell'estremo (nota trasposta di più), senza errori
  assert.strictEqual(T.pianoSample(15).file, 'A0'); assert.ok(T.pianoSample(15).rate < 1);
  assert.strictEqual(T.pianoSample(120).file, 'C8'); assert.ok(T.pianoSample(120).rate > 1);
  assert.throws(() => T.pianoSample(NaN), /nota/, 'nota non valida');
  // il guadagno cala con le note che partono insieme (accordi) senza mai superare il massimo
  assert.strictEqual(T.noteGain(1), T.NOTE_GAIN_MAX);
  assert.ok(T.noteGain(3) < T.noteGain(1) && T.noteGain(9) < T.noteGain(3), 'più note insieme, meno volume ciascuna');
  assert.ok(T.noteGain(9) * 9 < T.noteGain(1) * 9, 'la somma cresce meno che linearmente');
  assert.ok(T.noteGain(0) > 0 && T.noteGain(0) <= T.NOTE_GAIN_MAX, 'zero note: valore sicuro');
}

// Cursore: l'ascissa di un passo è quella della prima nota vera, non di una pausa (la pausa di battuta intera è centrata nella battuta: gli altri passi starebbero «prima» e il cursore tornerebbe indietro)
{
  assert.strictEqual(T.anchorNote([{ rest: true }, { rest: false }]), 1, 'la pausa si salta');
  assert.strictEqual(T.anchorNote([{ rest: false }, { rest: false }]), 0, 'la prima nota vera');
  assert.strictEqual(T.anchorNote([{ rest: true }, { rest: true }]), 0, 'solo pause: la prima');
  assert.strictEqual(T.anchorNote([]), -1, 'nessuna figura');
}

// --- importa spartito: controllo di un MusicXML (stessi criteri dei file in spartiti/), DOCTYPE, nomi, BPM, zip .mxl
{
  const zlib = require('zlib');
  const bar = (n, body) => `<measure number="${n}">${body}</measure>`;
  const attrs = (extra = '') => `<attributes><divisions>2</divisions><key><fifths>0</fifths></key><time><beats>3</beats><beat-type>4</beat-type></time>${extra}</attributes>`;
  const note = (d, o = {}) => `<note>${o.chord ? '<chord/>' : ''}${o.grace ? '<grace/>' : ''}${o.rest ? '<rest/>' : `<pitch><step>${o.step || 'C'}</step>${o.alter ? `<alter>${o.alter}</alter>` : ''}<octave>${o.oct || 4}</octave></pitch>`}${o.grace ? '' : `<duration>${d}</duration>`}${o.voice ? `<voice>${o.voice}</voice>` : ''}${o.staff ? `<staff>${o.staff}</staff>` : ''}</note>`;
  const full = (n, pre = '') => bar(n, pre + note(2) + note(2) + note(2));
  const doc = (parts, head = '') => `<?xml version="1.0" encoding="UTF-8"?><score-partwise version="3.1">${head}${parts}</score-partwise>`;
  const part = (id, bars) => `<part id="${id}">${bars}</part>`;
  const fin = '<barline location="right"><bar-style>light-heavy</bar-style></barline>';
  const back = '<backup><duration>6</duration></backup>';
  const title = '<movement-title>Mia &amp; tua</movement-title>';
  const good = doc(part('P1', full(1, attrs()) + full(2) + bar(3, note(2) + note(2) + note(2) + fin)), title + '<part-list><score-part id="P1"/></part-list>');
  const probs = (x) => T.checkMusicXml(x).problems.join(' | ');
  const one = (body) => doc(part('P1', body));

  // un file buono: nessun problema e i dati per il riepilogo
  const r = T.checkMusicXml(good);
  assert.deepStrictEqual(r.problems, []);
  assert.deepStrictEqual({ ...r.info }, { title: 'Mia & tua', bars: 3, beats: 3, beatType: 4, beatsPerBar: 3, staves: 1, notes: 9, tempo: null, finalBar: true });
  assert.strictEqual(T.checkMusicXml(good.replace('<part id', '<direction><sound tempo="72.4"/></direction><part id')).info.tempo, 72, 'tempo di <sound tempo>, arrotondato');
  assert.strictEqual(T.checkMusicXml(good.replace(title, '<work><work-title>Sonatina</work-title></work>')).info.title, 'Sonatina');
  assert.strictEqual(T.checkMusicXml(good.replace(title, '')).info.title, null);
  assert.strictEqual(T.checkMusicXml(good.replace(title, '<movement-title>A &#233; &lt;b&gt;</movement-title>')).info.title, 'A é <b>', 'entità XML nel titolo');
  assert.deepStrictEqual(T.checkMusicXml(good.replace('<part-list>', '<!-- <part id="X"> <repeat/> --><part-list>')).problems, [], 'i commenti non contano');

  // non è MusicXML o non è del tipo supportato
  assert.match(probs('<html></html>'), /MusicXML/);
  assert.match(probs(''), /MusicXML/);
  assert.match(probs('<score-timewise><part id="P1"/></score-timewise>'), /score-timewise/);
  assert.match(probs(doc('')), /nessuna battuta/);
  // battute incomplete (anche l'anacrusi) e numerazione
  assert.match(probs(one(full(1, attrs()) + bar(2, note(2) + note(2)))), /battuta 2.*dura 2 invece di 3 quarti/);
  assert.match(probs(one(bar(1, attrs() + note(2)))), /battuta 1.*dura 1 invece di 3 quarti.*anacrusi/);
  assert.match(probs(one(bar(0, attrs() + note(6)))), /battuta 1: numero «0»/);
  assert.match(probs(one(bar('X1', attrs() + note(6)))), /battuta 1: numero «X1»/);
  assert.match(probs(one(bar(1, attrs()))), /vuota/);
  // più strumenti, più righi, più voci
  assert.match(probs(doc(part('P1', bar(1, attrs() + note(6))) + part('P2', bar(1, attrs() + note(6))))), /più strumenti \(2 parti\)/);
  assert.match(probs(one(bar(1, attrs('<staves>3</staves>') + note(6, { staff: 1 }) + back + note(6, { staff: 2 }) + back + note(6, { staff: 3 })))), /più di due righi/);
  assert.deepStrictEqual(T.checkMusicXml(one(bar(1, attrs('<staves>2</staves>') + note(6, { staff: 1 }) + back + note(6, { staff: 2 }) + fin))).problems, [], 'due righi, una voce ciascuno');
  assert.strictEqual(T.checkMusicXml(one(bar(1, attrs('<staves>2</staves>') + note(6, { staff: 1 }) + back + note(6, { staff: 2 })))).info.staves, 2);
  // più voci sullo stesso rigo: vanno bene se ognuna riempie la battuta
  assert.deepStrictEqual(T.checkMusicXml(one(bar(1, attrs() + note(6, { voice: 1 }) + back + note(2, { voice: 2, step: 'E' }) + note(4, { voice: 2, step: 'G' })))).problems, [], 'due voci complete sullo stesso rigo');
  assert.strictEqual(T.checkMusicXml(one(bar(1, attrs() + note(6, { voice: 1 }) + back + note(2, { voice: 2 }) + note(4, { voice: 2 })))).info.notes, 3, 'le note di tutte le voci contano');
  assert.match(probs(one(bar(1, attrs() + note(6, { voice: 1 }) + back + note(2, { voice: 2 })))), /battuta 1 \(rigo 1\): dura 1 invece di 3 quarti/, 'una voce incompleta resta un problema');
  // tempo: cambia durante il brano, non intero, non riconosciuto, mancante
  assert.match(probs(one(full(1, attrs()) + bar(2, '<attributes><time><beats>4</beats><beat-type>4</beat-type></time></attributes>' + note(8)))), /tempo in chiave cambia/);
  assert.match(probs(one(bar(1, attrs().replace('<beats>3</beats><beat-type>4', '<beats>5</beats><beat-type>8') + note(5)))), /battuta di 2\.5 quarti/);
  assert.match(probs(one(bar(1, attrs().replace('<beats>3</beats>', '<beats>3+2</beats>') + note(6)))), /tempo in chiave non riconosciuto/);
  assert.match(probs(one(bar(1, note(6)))), /manca il tempo in chiave/);
  assert.match(probs(one(bar(1, '<attributes><time><beats>3</beats><beat-type>4</beat-type></time></attributes>' + note(6)))), /divisions/);
  // il 6/8 si conta in quarti (3 per battuta), come Greensleeves
  assert.strictEqual(T.checkMusicXml(one(bar(1, attrs().replace('<beats>3</beats><beat-type>4', '<beats>6</beats><beat-type>8') + note(6)))).info.beatsPerBar, 3);
  // divisions può cambiare tra battute senza rendere incomplete le battute
  assert.deepStrictEqual(T.checkMusicXml(one(full(1, attrs()) + bar(2, '<attributes><divisions>4</divisions></attributes>' + note(4) + note(4) + note(4)))).problems, []);
  // elementi non supportati
  // le note di abbellimento (acciaccature, appoggiature) non si suonano: si ignorano, non allungano la battuta e non contano come note
  assert.deepStrictEqual(T.checkMusicXml(one(bar(1, attrs() + note(0, { grace: true }) + note(6)))).problems, [], 'abbellimento ignorato');
  assert.strictEqual(T.checkMusicXml(one(bar(1, attrs() + note(0, { grace: true }) + note(6)))).info.notes, 1);
  assert.deepStrictEqual(T.checkMusicXml(one(bar(1, attrs() + note(0, { grace: true, oct: 9 }) + note(6)))).problems, [], 'anche fuori estensione: non si suona');
  assert.match(probs(one(bar(1, attrs() + note(6) + '<barline location="right"><repeat direction="backward"/></barline>'))), /ritornell/i);
  assert.match(probs(one(bar(1, attrs() + '<note><unpitched><display-step>E</display-step><display-octave>4</display-octave></unpitched><duration>6</duration></note>'))), /senza altezza/);
  assert.match(probs(one(bar(1, attrs() + note(6, { oct: 9 })))), /battuta 1: nota fuori dal pianoforte/);
  assert.match(probs(one(bar(1, attrs() + note(2, { rest: true }) + note(4, { rest: true })))), /nessuna nota da suonare/);
  // un accordo non allunga la battuta; l'alterazione decimale è accettata
  assert.deepStrictEqual(T.checkMusicXml(one(bar(1, attrs() + note(6) + note(6, { chord: true, step: 'E', alter: '1.0' })))).problems, []);
  assert.deepStrictEqual(T.checkMusicXml(one(bar(1, attrs().replace('<divisions>2', '<divisions>6') + note(6) + note(4) + note(4) + note(4)))).problems, [], 'terzina di crome (durate in divisioni)');

  // anacrusi: padPickup riempie con pause la prima battuta incompleta (e l'ultima, se la completa), così il resto della pagina vede battute intere
  {
    const pickDoc = (first, last) => one(bar(0, attrs() + first) + full(1) + bar(2, last));
    const pk = T.padPickup(pickDoc(note(2), note(2) + note(2)));
    assert.strictEqual(pk.pickup, 1, 'la battuta iniziale dura 1 quarto');
    assert.deepStrictEqual(T.checkMusicXml(pk.xml).problems, [], 'dopo il riempimento il file è valido');
    assert.strictEqual(T.checkMusicXml(pk.xml).info.bars, 3);
    assert.strictEqual(T.checkMusicXml(pk.xml).info.notes, 1 + 3 + 2, 'le note sono le stesse, solo pause in più');
    const m = [...pk.xml.matchAll(/<measure\b[^>]*>([\s\S]*?)<\/measure>/g)];
    assert.deepStrictEqual([...pk.xml.matchAll(/<measure\s[^>]*number="([^"]*)"/g)].map((x) => x[1]), ['1', '2', '3'], 'battute rinumerate da 1');
    assert.ok(!/implicit/.test(pk.xml), 'niente più battuta implicita');
    assert.match(m[0][1], /<attributes>[\s\S]*<\/attributes><note><rest\/><duration>4<\/duration>[\s\S]*?<\/note><note>[\s\S]*<duration>2<\/duration>/, 'pausa iniziale di 2 quarti (4 divisioni) prima della nota');
    assert.match(m[2][1], /<duration>2<\/duration>[\s\S]*<\/note><note><rest\/><duration>2<\/duration>[^]*<\/note>$/, 'pausa finale di 1 quarto (2 divisioni)');
    // la durata totale è la somma di prima e ultima battuta: se non completano una battuta il file resta com'è (e il controllo lo dice)
    const odd = T.padPickup(pickDoc(note(2), note(2)));
    assert.strictEqual(odd.pickup, 1);
    assert.match(T.checkMusicXml(odd.xml).problems.join(), /battuta 3.*dura 1 invece di 3 quarti/);
    // senza anacrusi nulla cambia: stesso testo, pickup 0
    assert.deepStrictEqual(T.padPickup(good), { xml: good, pickup: 0 });
    assert.deepStrictEqual(T.padPickup('non xml'), { xml: 'non xml', pickup: 0 });
    // l'ultima battuta incompleta senza anacrusi resta un problema (non si riempie)
    const nopick = one(full(1, attrs()) + bar(2, note(2) + note(2)));
    assert.deepStrictEqual(T.padPickup(nopick), { xml: nopick, pickup: 0 });
    // due righi: ogni rigo prende la sua pausa e il backup si allunga
    const two = one(bar(0, attrs('<staves>2</staves>') + note(2, { staff: 1 }) + '<backup><duration>2</duration></backup>' + note(2, { staff: 2, oct: 3 })) + bar(1, note(6, { staff: 1 }) + back + note(6, { staff: 2, oct: 3 })) + bar(2, note(4, { staff: 1 }) + '<backup><duration>4</duration></backup>' + note(4, { staff: 2, oct: 3 })));
    const pk2 = T.padPickup(two);
    assert.strictEqual(pk2.pickup, 1);
    assert.deepStrictEqual(T.checkMusicXml(pk2.xml).problems, [], 'due righi riempiti');
    assert.strictEqual((pk2.xml.match(/<rest\/>/g) || []).length, 4, 'una pausa iniziale e una finale per rigo');
    assert.match(pk2.xml, /<backup><duration>6<\/duration><\/backup>[\s\S]*<backup><duration>6<\/duration><\/backup>/, 'i backup della prima e dell\'ultima battuta valgono la battuta intera');
    // note a battuta intera nella prima battuta non sono anacrusi; battuta 1 corta ma voci di lunghezza diversa: non si tocca
    const uneven = one(bar(1, attrs('<staves>2</staves>') + note(2, { staff: 1 }) + '<backup><duration>2</duration></backup>' + note(4, { staff: 2 })) + full(2));
    assert.strictEqual(T.padPickup(uneven).pickup, 0, 'righi di lunghezza diversa: non è un\'anacrusi, resta l\'errore');
    // gli accordi della prima battuta non allungano e la pausa va prima del primo accordo
    const chordPick = T.padPickup(pickDoc(note(2) + note(2, { chord: true, step: 'E' }), note(2) + note(2)));
    assert.deepStrictEqual(T.checkMusicXml(chordPick.xml).problems, []);
  }

  // DOCTYPE: quello standard di MuseScore si toglie, ogni altra dichiarazione si rifiuta
  const pub = '<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 3.1 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">';
  assert.deepStrictEqual(T.stripDoctype('<?xml version="1.0"?>\n' + pub + '\n<score-partwise/>'), { xml: '<?xml version="1.0"?>\n\n<score-partwise/>', problem: null });
  assert.strictEqual(T.stripDoctype('<?xml version="1.0"?><!DOCTYPE score-partwise SYSTEM "x.dtd"><score-partwise/>').problem, null);
  assert.deepStrictEqual(T.stripDoctype('<score-partwise/>'), { xml: '<score-partwise/>', problem: null });
  assert.match(T.stripDoctype('<!DOCTYPE a [<!ENTITY x "y">]><score-partwise>&x;</score-partwise>').problem, /DOCTYPE|ENTITY/);
  assert.match(T.stripDoctype('<!DOCTYPE a [ ]><score-partwise/>').problem, /DOCTYPE|ENTITY/);
  assert.match(T.stripDoctype('<score-partwise><!ENTITY x "y"></score-partwise>').problem, /ENTITY/);
  assert.match(T.stripDoctype(pub + '<!-- <!DOCTYPE x> --><score-partwise/>').problem, /DOCTYPE/, 'un secondo DOCTYPE, anche in un commento: il server lo rifiuterebbe');
  assert.match(T.stripDoctype('<!doctype a [<!entity x "y">]><score-partwise/>').problem, /DOCTYPE|ENTITY/, 'minuscole');

  // nomi
  assert.strictEqual(T.cleanScoreName('  Mia \t canzone\n 2 \u0000 '), 'Mia canzone 2');
  assert.strictEqual(T.cleanScoreName(null), '');
  assert.strictEqual(T.scoreNameProblem('Mia canzone', ['Altro']), null);
  assert.match(T.scoreNameProblem('   ', []), /nome/i);
  assert.match(T.scoreNameProblem('...', []), /lettera o un numero/);
  assert.match(T.scoreNameProblem('x'.repeat(81), []), /80 caratteri/);
  assert.strictEqual(T.scoreNameProblem('x'.repeat(80), []), null);
  assert.match(T.scoreNameProblem('scala di c', ['Scala di C']), /Esiste già.*«scala di c»/, 'doppio senza distinguere le maiuscole');
  assert.match(T.scoreNameProblem('Scala  di   C', ['Scala di C']), /Esiste già/, 'spazi in più ignorati');
  assert.strictEqual(T.suggestScoreName('Il mio brano', 'x.musicxml'), 'Il mio brano');
  assert.strictEqual(T.suggestScoreName(null, 'mia_canzone-2.MusicXML'), 'mia canzone 2');
  assert.strictEqual(T.suggestScoreName('', 'brano.xml'), 'brano');
  assert.strictEqual(T.suggestScoreName(null, 'brano.mxl'), 'brano');
  assert.strictEqual(T.suggestScoreName(null, '.xml'), 'Spartito importato');
  assert.strictEqual(T.suggestScoreName('x'.repeat(200), 'a.xml').length, 80);
  assert.strictEqual(T.uniqueScoreName('Brano', ['Altro']), 'Brano');
  assert.strictEqual(T.uniqueScoreName('Brano', ['brano', 'Brano (2)']), 'Brano (3)');
  // BPM
  assert.strictEqual(T.cleanScoreBpm(72), 72);
  assert.strictEqual(T.cleanScoreBpm('90'), 90);
  assert.strictEqual(T.cleanScoreBpm(72.6), 73);
  assert.strictEqual(T.cleanScoreBpm(10), T.SCORE_BPM_MIN, 'troppo lento: al minimo');
  assert.strictEqual(T.cleanScoreBpm(500), T.SCORE_BPM_MAX, 'troppo veloce: al massimo');
  assert.strictEqual(T.cleanScoreBpm(null), 80, 'senza dato: 80');
  assert.strictEqual(T.cleanScoreBpm('abc', 60), 60);
  assert.strictEqual(T.cleanScoreBpm(NaN), 80);
  assert.deepStrictEqual([T.SCORE_BPM_MIN, T.SCORE_BPM_MAX], [40, 160], 'come min e max del campo BPM');

  // zip (.mxl): elenco dei file e scelta di quello da leggere
  const crc = (buf) => { const t = []; let c, x = 0xffffffff; for (let n = 0; n < 256; n++) { c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } for (const b of buf) x = t[(x ^ b) & 255] ^ (x >>> 8); return (x ^ 0xffffffff) >>> 0; };
  function makeZip(files, opts = {}) {
    const chunks = [], cd = [];
    let off = 0;
    files.forEach(({ name, data, store }) => {
      const raw = Buffer.from(data), comp = store ? raw : zlib.deflateRawSync(raw), nm = Buffer.from(name), method = store ? 0 : 8, xl = opts.extra || 0;
      const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(opts.flags || 0, 6); lh.writeUInt16LE(method, 8); lh.writeUInt32LE(crc(raw), 14); lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(raw.length, 22); lh.writeUInt16LE(nm.length, 26); lh.writeUInt16LE(xl, 28);
      const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(opts.flags || 0, 8); ch.writeUInt16LE(method, 10); ch.writeUInt32LE(crc(raw), 16); ch.writeUInt32LE(comp.length, 20); ch.writeUInt32LE(raw.length, 24); ch.writeUInt16LE(nm.length, 28); ch.writeUInt32LE(off, 42);
      cd.push(Buffer.concat([ch, nm]));
      chunks.push(lh, nm, Buffer.alloc(xl), comp);
      off += 30 + nm.length + xl + comp.length;
    });
    const cdBuf = Buffer.concat(cd), eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(files.length, 8); eocd.writeUInt16LE(files.length, 10); eocd.writeUInt32LE(cdBuf.length, 12); eocd.writeUInt32LE(off, 16);
    return new Uint8Array(Buffer.concat([...chunks, cdBuf, eocd]));
  }
  const container = '<?xml version="1.0"?><container><rootfiles><rootfile full-path="score/brano.xml" media-type="application/vnd.recordare.musicxml+xml"/></rootfiles></container>';
  const zip = makeZip([{ name: 'mimetype', data: 'application/vnd.recordare.musicxml', store: true }, { name: 'META-INF/container.xml', data: container }, { name: 'score/brano.xml', data: good }]);
  const ents = T.zipEntries(zip);
  assert.deepStrictEqual(ents.map((e) => [e.name, e.method]), [['mimetype', 0], ['META-INF/container.xml', 8], ['score/brano.xml', 8]]);
  const bytesOf = (e) => { const sl = Buffer.from(zip.subarray(e.dataStart, e.dataStart + e.compressedSize)); return e.method === 0 ? sl : zlib.inflateRawSync(sl); };
  ents.forEach((e) => assert.strictEqual(bytesOf(e).length, e.size, e.name));
  assert.strictEqual(bytesOf(ents[2]).toString(), good, 'il contenuto torna');
  assert.strictEqual(T.zipEntries(makeZip([{ name: 'a.xml', data: 'x', store: true }], { extra: 7 }))[0].dataStart, 30 + 5 + 7, 'campo extra del local header');
  assert.strictEqual(T.mxlRootPath(container), 'score/brano.xml');
  assert.strictEqual(T.mxlRootPath('<container><rootfiles><rootfile media-type="x" full-path=\'a b/c.xml\'/></rootfiles></container>'), 'a b/c.xml');
  assert.strictEqual(T.mxlRootPath('<container/>'), null);
  assert.strictEqual(T.mxlFallback(ents), 'score/brano.xml', 'senza container: il primo .xml fuori da META-INF');
  assert.strictEqual(T.mxlFallback([{ name: 'META-INF/container.xml' }, { name: 'x.png' }]), null);
  assert.strictEqual(T.mxlFallback([{ name: 'a.musicxml' }, { name: 'b.xml' }]), 'a.musicxml');
  assert.throws(() => T.zipEntries(new Uint8Array([1, 2, 3])), /zip/i);
  assert.throws(() => T.zipEntries(new Uint8Array(0)), /zip/i);
  assert.throws(() => T.zipEntries(makeZip([{ name: 'a.xml', data: 'x' }], { flags: 1 })), /cifrat/);
  assert.throws(() => T.zipEntries(zip.slice(0, zip.length - 30)), /zip/i, 'troncato');
}

// --- scorrimento della pagina che segue lo spartito: quanti px scorrere per centrare un rigo (top/bottom in coordinate della finestra)
{
  const H = 800;
  assert.strictEqual(T.centerScrollDelta(500, 700, H), 200, 'rigo sotto il centro: si scende della distanza dei centri');
  assert.strictEqual(T.centerScrollDelta(100, 300, H), -200, 'rigo sopra il centro: si sale');
  assert.strictEqual(T.centerScrollDelta(300, 500, H), 0, 'già al centro');
  assert.strictEqual(T.centerScrollDelta(1500, 1700, H), 1200, 'rigo fuori vista in basso');
  assert.strictEqual(T.centerScrollDelta(-900, -700, H), -1200, 'rigo fuori vista in alto');
  assert.strictEqual(T.centerScrollDelta(0, 1000, H, 10), -10, 'rigo più alto della finestra: si allinea il bordo alto, con il margine');
  assert.strictEqual(T.centerScrollDelta(250, 1250, H, 10), 240);
  assert.strictEqual(T.centerScrollDelta(NaN, 10, H), 0, 'misure non valide: niente scorrimento');
  assert.strictEqual(T.centerScrollDelta(100, 200, 0), 0, 'finestra senza altezza');
  // calcolato: dopo lo scorrimento il centro del rigo coincide con il centro della finestra
  for (const [t, b] of [[40, 190], [620, 800], [-300, -120], [1000, 1180]]) {
    assert.strictEqual((t + b) / 2 - T.centerScrollDelta(t, b, H), H / 2);
  }
}

console.log('tutti i test passati');
