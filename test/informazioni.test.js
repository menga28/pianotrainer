// Test di trainer/informazioni.js (parte di trainer.js). Esegui tutto con: node test.js
const assert = require('assert');
const T = require('../trainer.js');
const { targets, at, refBassName, refRootNames } = require('./ausili.js');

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
