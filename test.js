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
  assert.deepStrictEqual(T.SCORE_CATEGORIES, ['Esercizi', 'Principiante', 'Intermedio', 'Avanzato']);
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

// --- nomi di accordi e di gruppi di note
{
  assert.strictEqual(T.chordSymbol([48, 52, 55]), 'C');
  assert.strictEqual(T.chordSymbol([55, 48, 52]), 'C'); // l'ordine non conta
  assert.strictEqual(T.chordSymbol([57, 60, 64]), 'Am');
  assert.strictEqual(T.chordSymbol([65, 69, 72]), 'F');
  assert.strictEqual(T.chordSymbol([49, 53, 56]), 'C#'); // come noteName: diesis
  for (let root = 36; root < 60; root++) {
    const name = T.noteName(root).replace(/\d+$/, '');
    assert.strictEqual(T.chordSymbol([root, root + 4, root + 7]), name, 'maggiore ' + root);
    assert.strictEqual(T.chordSymbol([root, root + 3, root + 7]), name + 'm', 'minore ' + root);
  }
  assert.strictEqual(T.chordSymbol([48, 52]), null); // non è una triade
  assert.strictEqual(T.chordSymbol([48, 53, 57]), null); // primo rivolto: non lo riconosco, meglio nessun nome che uno sbagliato
  assert.strictEqual(T.chordSymbol([60]), null);
  // tutti i tipi di accordo, in stato fondamentale, su ogni tonica: la sigla si ricava dal catalogo CHORD_TYPES
  assert.ok(T.CHORD_TYPES.length >= 9);
  assert.strictEqual(new Set(T.CHORD_TYPES.map((c) => c.id)).size, T.CHORD_TYPES.length, 'id unici');
  assert.strictEqual(new Set(T.CHORD_TYPES.map((c) => c.intervals.join())).size, T.CHORD_TYPES.length, 'intervalli unici: la sigla non è ambigua');
  T.CHORD_TYPES.forEach((c) => {
    assert.strictEqual(c.intervals[0], 0, c.id);
    assert.ok(c.intervals.every((v, i, a) => i === 0 || v > a[i - 1]), 'intervalli crescenti ' + c.id);
    for (let root = 36; root < 60; root++) {
      const midis = T.chordMidis(root, c.id);
      assert.deepStrictEqual(midis, c.intervals.map((v) => root + v), c.id + ' ' + root);
      assert.strictEqual(T.chordSymbol(midis), T.noteName(root).replace(/\d+$/, '') + c.suffix, c.id + ' ' + root);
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
  assert.strictEqual(T.chordSymbol([48, 52, 55, 60]), null); // raddoppio all'ottava: non lo riconosco
  assert.strictEqual(T.chordSymbol([48, 49, 50]), null);
  assert.strictEqual(T.chordMidis(48, 'xyz'), null);
  // chordInfo(classe di altezza della tonica 0-11, tipo): nomi in lettere e sillabe (come noteName/noteNameIt senza ottava) e note intorno al Do centrale
  assert.deepStrictEqual(T.chordInfo(0, 'maj'), { symbol: 'C', nameIt: 'Do maggiore', midis: [60, 64, 67], notes: ['C', 'E', 'G'], notesIt: ['Do', 'Mi', 'Sol'] });
  // terzo argomento: MIDI del Do da cui parte la tonica (default 60); 48 = ottava del basso, come l'accordo C3 E3 G3 di «Mouse in the House»
  assert.deepStrictEqual(T.chordInfo(0, 'maj', 48).midis, [48, 52, 55]);
  assert.deepStrictEqual(T.chordInfo(9, 'min', 48).midis, T.chordInfo(9, 'min').midis.map((m) => m - 12));
  assert.strictEqual(T.chordInfo(0, 'maj', 48).symbol, 'C');
  assert.deepStrictEqual(T.chordInfo(0, 'maj', 48).notes, ['C', 'E', 'G']);
  assert.strictEqual(T.chordSymbol(T.chordInfo(0, 'maj', 48).midis), 'C');
  assert.strictEqual(T.chordInfo(9, 'min').symbol, 'Am');
  assert.strictEqual(T.chordInfo(9, 'min').nameIt, 'La minore');
  assert.strictEqual(T.chordInfo(1, 'maj').nameIt, 'Do# maggiore');
  T.CHORD_TYPES.forEach((c) => { for (let pc = 0; pc < 12; pc++) {
    const i = T.chordInfo(pc, c.id);
    assert.deepStrictEqual(i.midis, c.intervals.map((v) => 60 + pc + v));
    assert.deepStrictEqual(i.notes, i.midis.map((m) => T.noteName(m).replace(/\d+$/, '')));
    assert.deepStrictEqual(i.notesIt, i.midis.map((m) => T.noteNameIt(m).replace(/\d+$/, '')));
    assert.ok(i.nameIt.startsWith(T.noteNameIt(60 + pc).replace(/\d+$/, '') + ' '));
  } });
  assert.strictEqual(T.labelOf([48, 52, 55]), 'C3+E3+G3');
  assert.strictEqual(T.labelOf([67]), 'G4');
  assert.strictEqual(T.labelOf([]), '');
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
  assert.deepStrictEqual(T.sanitizeSettings('42'), {});
  // ogni campo non valido si scarta, gli altri restano
  const bad = { exercise: '', mode: 'boh', bpm: 999, tol: 'cento', calib: null, metro: 'si', sound: 1, guide: true, keys: 50, tab: 'altro', open: 'x', extra: 1 };
  assert.deepStrictEqual(T.sanitizeSettings(JSON.stringify(bad)), { guide: true });
  // limiti: dentro si tiene, fuori si scarta (bpm 40-160, tolleranza 30-250)
  T.KEYBOARD_SIZES.forEach((n) => assert.strictEqual(T.sanitizeSettings(JSON.stringify({ keys: n })).keys, n));
  [[40, true], [160, true], [39, false], [161, false]].forEach(([v, keep]) => assert.strictEqual('bpm' in T.sanitizeSettings(JSON.stringify({ bpm: v })), keep, 'bpm ' + v));
  [[30, true], [250, true], [29, false], [251, false]].forEach(([v, keep]) => assert.strictEqual('tol' in T.sanitizeSettings(JSON.stringify({ tol: v })), keep, 'tol ' + v));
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
  assert.strictEqual(T.HOLD_MIN_BEATS, 2);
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
    // la semiminima non ha obbligo di tenuta (sotto HOLD_MIN_BEATS)
    const s = mk3();
    chord(s);
    assert.strictEqual(s.press(G4, 14000).type, 'ok');
    assert.strictEqual(s.release(G4, 14010), null);
    assert.strictEqual(s.results[1].status, 'ok');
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
    const k = T.keyInfo(f, 'major'), m = T.keyInfo(f, 'minor');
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
  assert.strictEqual(T.keyInfo(8, 'major'), null);
  assert.strictEqual(T.keyInfo(1.5, 'major'), null);
  assert.strictEqual(T.keyInfo(undefined, 'major'), null);
  assert.strictEqual(T.keyInfo(0).mode, 'major', 'senza modo: maggiore');
  assert.strictEqual(T.keyInfo(0, 'none').mode, 'major');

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
            assert.ok(g.text.includes(T.keyInfo(f, mode).name));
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
    assert.deepStrictEqual([b.black, b.accidental, b.hand, b.interval, b.degree, b.finger, b.keyPos], [true, '#', 'sinistra', null, null, null, T.keyPosition(61, 25)]);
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
    // rivolti (tipi senza ambiguità: sus2/sus4 si scambiano tra loro, aug è simmetrico)
    ['maj', 'min', 'dim', '7', 'maj7', 'm7'].forEach((id) => {
      for (let pc = 0; pc < 12; pc++) {
        const ms = T.chordMidis(48 + pc, id);
        for (let k = 1; k < ms.length; k++) {
          const r = rotate(ms, k), a = T.chordAnalysis(r);
          assert.deepStrictEqual([a.type, a.root, a.inversion], [id, pc, k], `${id} ${pc} rivolto ${k}`);
          assert.strictEqual(a.symbol, T.chordSymbol(ms), 'la sigla è quella dello stato fondamentale');
          assert.strictEqual(a.slash, `${a.symbol}/${T.noteName(r[0]).replace(/-?\d+$/, '')}`);
          assert.strictEqual(T.chordSymbol(r), null, 'chordSymbol resta prudente: nessuna sigla per i rivolti');
        }
      }
    });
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
    assert.ok(k2.title.includes('2') && /diesis/.test(k2.title) && k2.text.includes(T.keyInfo(2).accidentals.join(', ')) && k2.text.includes('Re maggiore'));
    assert.ok(/bemolli/.test(k3.title) && k3.text.includes(T.keyInfo(-3).accidentals.join(', ')) && k3.text.includes('Mi♭ maggiore'));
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

console.log('tutti i test passati');
