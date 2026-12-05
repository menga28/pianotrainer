// Test di trainer/tastiera.js (parte di trainer.js). Esegui tutto con: node test.js
const assert = require('assert');
const T = require('../trainer.js');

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
