// Test di trainer/teoria.js (parte di trainer.js). Esegui tutto con: node test.js
const assert = require('assert');
const T = require('../trainer.js');
const { refChordNames, refRootNames } = require('./ausili.js');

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
