// Test di trainer/note.js (parte di trainer.js). Esegui tutto con: node test.js
const assert = require('assert');
const T = require('../trainer.js');
const { measures, targets } = require('./ausili.js');

// --- nomi e parsing

// --- nome del tasto con le due nomenclature (registro eventi): anglosassone = italiana
assert.strictEqual(T.keyLabel(62), 'D4 = Re4');
assert.strictEqual(T.keyLabel(60), 'C4 = Do4');
assert.strictEqual(T.keyLabel(54), 'F#/Gb3 = Fa#/Solb3', 'tasto nero: entrambe le grafie in entrambe le lingue');
assert.strictEqual(T.keyLabel(21), 'A0 = La0');

// --- messaggio MIDI grezzo spiegato (registro eventi)
assert.strictEqual(T.midiMessageText([0x80, 0x3e, 0x40]), 'nota spenta D4 = Re4 (62), velocità 64, canale 1');
assert.strictEqual(T.midiMessageText([0x90, 0x36, 0x7f]), 'nota accesa F#/Gb3 = Fa#/Solb3 (54), velocità 127, canale 1');
assert.strictEqual(T.midiMessageText([0x93, 0x3c, 0x00]), 'nota spenta C4 = Do4 (60), velocità 0, canale 4', 'note-on con velocità 0 = nota spenta');
assert.strictEqual(T.midiMessageText([0xa0, 0x3c, 0x20]), 'pressione sul tasto C4 = Do4 (60), valore 32, canale 1');
assert.strictEqual(T.midiMessageText([0xb0, 0x40, 0x7f]), 'controllo 64 = 127, canale 1');
assert.strictEqual(T.midiMessageText([0xc2, 0x05]), 'cambio programma 5, canale 3');
assert.strictEqual(T.midiMessageText([0xe0, 0x00, 0x40]), 'pitch bend 8192, canale 1');
assert.strictEqual(T.midiMessageText([0xf8]), '', 'messaggio che non descrivo: stringa vuota');
assert.strictEqual(T.midiMessageText([]), '');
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

assert.strictEqual(measures.length, 4);
assert.strictEqual(targets.length, 12);
assert.deepStrictEqual(targets.map((t) => t.beat), [0, 1, 1.5, 2, 2.5, 3, 3.5, 4, 5, 6, 6.5, 7]);
assert.strictEqual(T.targetsOf(T.parseExercise('c4/q r/q | d4/h')).length, 2);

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
