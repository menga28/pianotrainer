// Test di trainer/accordi.js (parte di trainer.js). Esegui tutto con: node test.js
const assert = require('assert');
const T = require('../trainer.js');
const { refChordNames, refBassName, refRootNames } = require('./ausili.js');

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
