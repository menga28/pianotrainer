// Test di trainer/riproduzione.js (parte di trainer.js). Esegui tutto con: node test.js
const assert = require('assert');
const T = require('../trainer.js');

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
  // guida sulla tastiera in «Ascolta»: ora e dopo (primo attacco successivo); due note uguali di seguito hanno uno stacco, così il secondo tasto si vede ripartire
  {
    const gn = [{ midi: 60, beat: 0, beats: 1, part: 'melody' }, { midi: 60, beat: 1, beats: 1, part: 'melody' }, { midi: 64, beat: 2, beats: 2, part: 'melody' }, { midi: 67, beat: 2, beats: 1, part: 'bass' }];
    assert.deepStrictEqual(T.playbackGuide(gn, -1), { now: [], next: [60] }, 'prima dell\'inizio: il primo tasto è «dopo»');
    assert.deepStrictEqual(T.playbackGuide(gn, 0), { now: [60], next: [60] }, 'la stessa nota due volte: «ora» e «dopo» coincidono');
    const gap = T.GUIDE_GAP_MAX;
    assert.ok(gap > 0 && gap <= 0.3, 'stacco tra note uguali: breve ma visibile');
    assert.deepStrictEqual(T.playbackGuide(gn, 1 - gap / 2), { now: [], next: [60] }, 'nello stacco il tasto si spegne e il successivo (uguale) è «dopo»');
    assert.deepStrictEqual(T.playbackGuide(gn, 1 - gap - 0.01).now, [60], 'prima dello stacco è ancora «ora»');
    assert.deepStrictEqual(T.playbackGuide(gn, 1), { now: [60], next: [64, 67] }, 'secondo attacco: dopo = accordo/melodia insieme');
    assert.deepStrictEqual(T.playbackGuide(gn, 2), { now: [64, 67], next: [] });
    assert.deepStrictEqual(T.playbackGuide(gn, 3.9).now, [64], 'senza ripetizione non c\'è stacco: la nota dura fino alla fine');
    assert.deepStrictEqual(T.playbackGuide(gn, 4), { now: [], next: [] }, 'finito');
    assert.deepStrictEqual(T.playbackGuide([], 0), { now: [], next: [] }, 'vuoto');
  }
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
