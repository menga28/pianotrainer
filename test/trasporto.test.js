// Test di trainer/trasporto.js (parte di trainer.js). Esegui tutto con: node test.js
const assert = require('assert');
const T = require('../trainer.js');
const { SRC, targets, mk } = require('./ausili.js');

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

// --- Ripasso: dai punti deboli ai tratti da ripetere (con la nota prima: il cambio conta)
{
  const bars = [0, 2, 4, 6, 8, 10, 12, 14]; // 2/4, 8 battute
  const I = [55, 59, 62], V7 = [54, 60, 62];
  // una nota delle statistiche: ok = giri recenti senza errori; counts dei tipi di errore
  const n = (beat, midis, o = {}) => ({ key: `${beat}|${midis.join('+')}`, beat, midis, runs: o.runs ?? 5, recentRate: o.recent ?? 0, weightedRate: o.rate ?? 0, counts: { ok: 0, early: 0, late: 0, short: 0, missed: 0, ...(o.counts || {}) }, wrong: o.wrong ?? 0, confusions: o.conf || [] });
  const plain = [n(0, I), n(0, [67]), n(2, I), n(4, I), n(6, V7), n(7, [67]), n(8, I), n(10, I), n(12, V7), n(14, I)];
  const withBad = (changes) => plain.map((x) => (changes[x.key] ? { ...x, ...n(x.beat, x.midis, changes[x.key]) } : x));
  assert.deepStrictEqual(T.REVIEW, { MAX_DRILLS: 4, MAX_BARS: 4, NEED_GOOD: 3, MAX_LAPS: 10, MIN_RUNS: 3, MIN_RATE: 0.3, PASS_PERCENT: 80 });
  assert.deepStrictEqual(T.reviewPlan([], bars), [], 'niente dati');
  assert.deepStrictEqual(T.reviewPlan(plain, bars), [], 'nessun punto debole');
  // la scelta guarda tutto lo storico con più peso al recente (weightedRate), non solo le ultime prove: una nota sbagliata per mesi ma giusta nelle ultime 5 prove resta un punto debole, una sola serie recente no
  assert.strictEqual(T.reviewPlan(withBad({ '6|54+60+62': { rate: 0.6, recent: 0, runs: 300, counts: { missed: 150 } } }), bars).length, 1);
  assert.deepStrictEqual(T.reviewPlan(withBad({ '6|54+60+62': { rate: 0.1, recent: 1, runs: 300, counts: { missed: 5 } } }), bars), []);
  // sotto soglia: poche prove o pochi errori non bastano
  assert.deepStrictEqual(T.reviewPlan(withBad({ '6|54+60+62': { rate: 0.9, runs: 2, counts: { missed: 2 } } }), bars), []);
  assert.deepStrictEqual(T.reviewPlan(withBad({ '6|54+60+62': { rate: 0.2, runs: 5, counts: { missed: 1 } } }), bars), []);
  {
    // l'accordo V7 della battuta 4 mancato spesso: si ripete dal battuto prima (battuta 3), perché dipende dal cambio
    const p = T.reviewPlan(withBad({ '6|54+60+62': { rate: 0.8, counts: { missed: 4, ok: 1 } } }), bars);
    assert.strictEqual(p.length, 1);
    assert.deepStrictEqual([p[0].fromBar, p[0].toBar, p[0].kind], [3, 4, 'missed']);
    assert.deepStrictEqual(p[0].spots.map((s) => [s.key, s.kind, s.rate, s.runs, s.prevMidis]), [['6|54+60+62', 'missed', 0.8, 5, I]]);
    assert.ok(p[0].severity > 0);
  }
  {
    // la nota prima è quella di tutti i righi: l'insieme di ciò che si suona sul battito precedente (7 = la melodia sola)
    const p = T.reviewPlan(withBad({ '8|55+59+62': { rate: 0.6, counts: { early: 3 } } }), bars);
    assert.deepStrictEqual([p[0].fromBar, p[0].toBar, p[0].kind], [4, 5, 'early']); // il battito prima (7) è nella battuta 4
    assert.deepStrictEqual(p[0].spots[0].prevMidis, [67]);
  }
  {
    // la prima nota del brano: non c'è niente prima
    const p = T.reviewPlan(withBad({ '0|55+59+62': { rate: 0.5, counts: { late: 3 } } }), bars);
    assert.deepStrictEqual([p[0].fromBar, p[0].toBar, p[0].spots[0].prevMidis], [1, 1, null]);
  }
  {
    // due punti vicini diventano un solo tratto (7 e 8 si toccano), che resta entro MAX_BARS battute
    const p = T.reviewPlan(withBad({ '6|54+60+62': { rate: 0.8, counts: { missed: 4 } }, '8|55+59+62': { rate: 0.6, counts: { early: 3 } } }), bars);
    assert.strictEqual(p.length, 1);
    assert.deepStrictEqual([p[0].fromBar, p[0].toBar, p[0].spots.length], [3, 5, 2]);
    assert.strictEqual(p[0].kind, 'missed', 'vince il tipo del punto più grave');
    // punti lontani: due tratti, il più grave per primo
    const q = T.reviewPlan(withBad({ '4|55+59+62': { rate: 0.5, counts: { late: 3 } }, '12|54+60+62': { rate: 0.9, counts: { missed: 5 } } }), bars);
    assert.deepStrictEqual(q.map((d) => [d.fromBar, d.toBar, d.kind]), [[6, 7, 'missed'], [2, 3, 'late']]);
  }
  {
    // una catena di punti vicini non supera MAX_BARS: oltre si apre un altro tratto
    const many = withBad({ '2|55+59+62': { rate: 0.5, counts: { early: 3 } }, '4|55+59+62': { rate: 0.5, counts: { early: 3 } }, '6|54+60+62': { rate: 0.5, counts: { early: 3 } }, '8|55+59+62': { rate: 0.5, counts: { early: 3 } }, '10|55+59+62': { rate: 0.5, counts: { early: 3 } } });
    const p = T.reviewPlan(many, bars);
    p.forEach((d) => assert.ok(d.toBar - d.fromBar + 1 <= T.REVIEW.MAX_BARS, `tratto ${d.fromBar}-${d.toBar}`));
    assert.strictEqual(p.flatMap((d) => d.spots).length, 5, 'nessun punto perso');
  }
  {
    // il tipo di errore: il più frequente tra le note; con i tasti sbagliati dice quale nota hai suonato di solito
    const p = T.reviewPlan(withBad({ '6|54+60+62': { rate: 0.7, wrong: 6, counts: { missed: 1 }, conf: [{ midi: 55, count: 4 }, { midi: 59, count: 2 }] } }), bars);
    assert.deepStrictEqual([p[0].kind, p[0].spots[0].swap], ['wrong', 55]);
    const e = T.reviewPlan(withBad({ '6|54+60+62': { rate: 0.7, counts: { early: 4, short: 1 } } }), bars);
    assert.strictEqual(e[0].kind, 'early');
  }
  {
    // al massimo MAX_DRILLS tratti, i più gravi (punti lontani tra loro: nessuna unione)
    const nb = [];
    for (let k = 0; k < 8; k++) nb.push(n(k * 8, I, { rate: 0.4 + k * 0.05, counts: { early: 3 } }));
    const p = T.reviewPlan(nb, Array.from({ length: 32 }, (_, k) => k * 2));
    assert.strictEqual(p.length, T.REVIEW.MAX_DRILLS);
    assert.deepStrictEqual(p.map((d) => d.severity), p.map((d) => d.severity).slice().sort((a, b) => b - a));
    assert.deepStrictEqual(p.map((d) => d.spots[0].beat), [56, 48, 40, 32]);
    // il battito prima è troppo lontano (oltre la battuta precedente): niente cambio da ripassare, solo la battuta
    assert.deepStrictEqual([p[0].fromBar, p[0].toBar, p[0].spots[0].prevMidis], [29, 29, null]);
  }

  // un giro è buono se i punti deboli del tratto sono tutti giusti e il punteggio basta
  {
    const drill = { spots: [{ key: '6|54+60+62', beat: 6, midis: V7 }, { key: '8|55+59+62', beat: 8, midis: I }] };
    const lap = (...st) => [{ beat: 4, midis: I, status: 'ok', wrong: [] }, { beat: 6, midis: V7, status: st[0], wrong: [] }, { beat: 8, midis: I, status: st[1], wrong: [] }];
    assert.strictEqual(T.reviewLapOk(drill, lap('ok', 'ok'), 100), true);
    assert.strictEqual(T.reviewLapOk(drill, lap('ok', 'ok'), 79), false, 'punteggio sotto la soglia');
    assert.strictEqual(T.reviewLapOk(drill, lap('ok', 'ok'), 80), true);
    assert.strictEqual(T.reviewLapOk(drill, lap('early', 'ok'), 100), false);
    assert.strictEqual(T.reviewLapOk(drill, lap('ok', 'missed'), 100), false);
    const wrong = lap('ok', 'ok'); wrong[1].wrong = [55];
    assert.strictEqual(T.reviewLapOk(drill, wrong, 100), false, 'un tasto sbagliato');
    assert.strictEqual(T.reviewLapOk(drill, [{ beat: 6, midis: V7, status: 'ok', wrong: [] }], 100), true, 'conta solo ciò che è stato giudicato');
    assert.strictEqual(T.reviewLapOk(drill, [{ beat: 4, midis: I, status: 'ok', wrong: [] }], 100), false, 'nessun punto debole giudicato');
    assert.strictEqual(T.reviewLapOk(drill, lap('pending', 'ok'), 100), true, 'in attesa = non giudicato');
  }
  // avanzamento: NEED_GOOD giri buoni di fila, oppure MAX_LAPS giri e si va avanti
  {
    let s = { streak: 0, laps: 0 };
    const go = (ok) => (s = T.reviewStep(s, ok));
    assert.deepStrictEqual([go(true).action, go(true).action, go(false).action], ['continue', 'continue', 'continue']);
    assert.strictEqual(s.streak, 0, 'un giro cattivo azzera la serie');
    assert.deepStrictEqual([go(true).action, go(true).action, go(true).action], ['continue', 'continue', 'passed']);
    assert.strictEqual(s.laps, 6);
    let g = { streak: 0, laps: 0 }, last;
    for (let k = 0; k < T.REVIEW.MAX_LAPS; k++) { g = T.reviewStep(g, k % 2 === 0); last = g.action; }
    assert.strictEqual(last, 'giveup');
    assert.strictEqual(g.laps, T.REVIEW.MAX_LAPS);
  }
}

// --- una prova salvata rimostrata sullo spartito: T.replayResults (esiti per bersaglio) e T.runRange (battute della prova)
{
  const tg = (beat, ...midis) => ({ beat, midis, hand: midis[0] < 60 ? 'left' : 'right' });
  const targets = [tg(0, 60), tg(1, 62), tg(2, 64), tg(3, 65, 69), tg(4, 67)];
  const notes = [
    { i: 1, beat: 1, midis: [62], status: 'late', offsetMs: 120, wrong: [] },
    { i: 2, beat: 2, midis: [64], status: 'ok', offsetMs: 3, wrong: [66] },
    { i: 3, beat: 3, midis: [65, 69], status: 'missed', offsetMs: null, wrong: [] },
  ];
  const res = T.replayResults(targets, notes);
  assert.strictEqual(res.length, targets.length);
  assert.deepStrictEqual(res.map((r) => r.status), ['skipped', 'late', 'ok', 'missed', 'skipped'], 'le note non presenti nella prova restano fuori');
  assert.strictEqual(res[1].offsetMs, 120);
  assert.deepStrictEqual(res[2].wrong, [66]);
  assert.notStrictEqual(res[2].wrong, notes[1].wrong, 'copia: la prova salvata non si tocca');
  // stesso battito ma altre altezze: non è la stessa nota
  assert.strictEqual(T.replayResults([tg(1, 63)], notes)[0].status, 'skipped');
  // nessuna nota pending: la prova è finita, anche dopo un giro con note mancate
  assert.ok(!res.some((r) => r.status === 'pending'));

  // battute (da 1) della prova: dalla battuta di fromBeat a quella dell'ultima nota; barStarts = battito di inizio di ogni battuta
  const bars = [0, 2, 4, 6, 8];
  assert.deepStrictEqual(T.runRange({ fromBeat: 2, notes }, bars), { from: 2, to: 2 });
  assert.deepStrictEqual(T.runRange({ fromBeat: 0, notes: [{ ...notes[0] }, { ...notes[0], beat: 5 }] }, bars), { from: 1, to: 3 });
  assert.deepStrictEqual(T.runRange({ fromBeat: 4, notes: [] }, bars), { from: 3, to: 3 }, 'senza note: la sola battuta di partenza');
  assert.deepStrictEqual(T.runRange({ fromBeat: 0, notes: [{ ...notes[0], beat: 99 }] }, bars), { from: 1, to: 5 }, 'oltre la fine: l\'ultima battuta');
}
