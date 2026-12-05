// Logica pura di Pianotrainer: nessun accesso a DOM, MIDI o audio, così si prova con node.
(function (root) {
  'use strict';

  const NAMES_IT = ['Do', 'Do#', 'Re', 'Re#', 'Mi', 'Fa', 'Fa#', 'Sol', 'Sol#', 'La', 'La#', 'Si'];
  const NAMES_EN = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const NAMES_IT_FLAT = ['Do', 'Reb', 'Re', 'Mib', 'Mi', 'Fa', 'Solb', 'Sol', 'Lab', 'La', 'Sib', 'Si'];
  const NAMES_EN_FLAT = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
  const STEP = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
  // Durate delle note, dalla più lunga: id = quello dei token ("c4/h"), beats in semiminime (un battito in 4/4); ognuna è la metà della precedente.
  const DURATIONS = [
    { id: 'w', nameIt: 'semibreve', nameEn: 'whole note', restIt: 'pausa di semibreve', beats: 4 },
    { id: 'h', nameIt: 'minima', nameEn: 'half note', restIt: 'pausa di minima', beats: 2 },
    { id: 'q', nameIt: 'semiminima', nameEn: 'quarter note', restIt: 'pausa di semiminima', beats: 1 },
    { id: '8', nameIt: 'croma', nameEn: 'eighth note', restIt: 'pausa di croma', beats: 0.5 },
    { id: '16', nameIt: 'semicroma', nameEn: 'sixteenth note', restIt: 'pausa di semicroma', beats: 0.25 },
  ];
  const BEATS = Object.fromEntries(DURATIONS.map((d) => [d.id, d.beats]));

  // Senza preferenza i tasti neri hanno il diesis (C#4); con pref === 'b' il bemolle (Db4). Solo l'argomento esattamente 'b' conta: `midis.map(noteName)` passa l'indice come secondo argomento.
  // Senza contesto di tonalità non si sa quale dei due nomi sia giusto: i chiamanti che hanno la tonalità o l'accordo usano noteNameIn / spellChord (in fondo, blocco Teoria).
  function noteName(midi, pref) {
    return (pref === 'b' ? NAMES_EN_FLAT : NAMES_EN)[midi % 12] + (Math.floor(midi / 12) - 1);
  }

  function noteNameIt(midi, pref) {
    return (pref === 'b' ? NAMES_IT_FLAT : NAMES_IT)[midi % 12] + (Math.floor(midi / 12) - 1);
  }

  // Tasto nero con entrambi i nomi, l'ottava una volta sola: "C#/Db4"; tasto bianco: il suo nome ("C4").
  function noteNameBoth(midi) {
    const a = noteName(midi), b = noteName(midi, 'b');
    return a === b ? a : a.replace(/-?\d+$/, '') + '/' + b;
  }

  function noteNameItBoth(midi) {
    const a = noteNameIt(midi), b = noteNameIt(midi, 'b');
    return a === b ? a : a.replace(/-?\d+$/, '') + '/' + b;
  }

  // Token: "g4/q", "f#4/8", "bb3/h", "c4/q." (puntata), "r/q" (pausa).
  // Accordo: più note unite da +, "c3+e3+g3/h"; vengono ordinate dalla più grave e midi/key/acc sono quelli della più grave.
  function parsePitch(p, tok) {
    const m = /^([a-g])(#|b)?(\d)$/.exec(p);
    if (!m) throw new Error('nota non valida: ' + tok);
    const acc = m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0;
    return { midi: 12 * (Number(m[3]) + 1) + STEP[m[1]] + acc, key: m[1] + (m[2] || '') + '/' + m[3], acc: m[2] || '' };
  }

  function parseToken(tok) {
    const [p, d] = tok.split('/');
    if (!d) throw new Error('durata mancante: ' + tok);
    const dotted = d.endsWith('.');
    const dur = dotted ? d.slice(0, -1) : d;
    if (!(dur in BEATS)) throw new Error('durata sconosciuta: ' + tok);
    const beats = BEATS[dur] * (dotted ? 1.5 : 1);
    if (p === 'r') return { rest: true, chord: false, midi: null, midis: [], key: 'b/4', keys: ['b/4'], accs: [], dur, dotted, beats };
    const notes = p.split('+').map((x) => parsePitch(x, tok)).sort((a, b) => a.midi - b.midi);
    if (new Set(notes.map((n) => n.midi)).size !== notes.length) throw new Error('note doppie nell\'accordo: ' + tok);
    return {
      rest: false, chord: notes.length > 1, midi: notes[0].midi, midis: notes.map((n) => n.midi),
      key: notes[0].key, keys: notes.map((n) => n.key), acc: notes[0].acc, accs: notes.map((n) => n.acc), dur, dotted, beats,
    };
  }

  // "g4/q e4/8 c4/8 | g4/q c4/q" -> [[ev, ev, ev], [ev, ev]] con ev.beat = battito di inizio.
  function parseExercise(src) {
    let beat = 0;
    return src
      .split('|')
      .map((m) => m.trim().split(/\s+/).filter(Boolean))
      .filter((m) => m.length)
      .map((m) =>
        m.map((tok) => {
          const ev = parseToken(tok);
          ev.beat = beat;
          beat += ev.beats;
          return ev;
        })
      );
  }

  // Le note da suonare (le pause no), nell'ordine.
  function targetsOf(measures) {
    return measures.flat().filter((ev) => !ev.rest);
  }

  // Melodia (mano destra) e basso (mano sinistra, accordi) in un'unica lista di bersagli, ordinata per battito;
  // a parità di battito prima il basso. Ogni bersaglio è l'evento stesso con part = 'melody' | 'bass'. bass può mancare.
  function buildTargets(treble, bass) {
    const beatsOf = (m) => m.reduce((s, ev) => s + ev.beats, 0);
    if (bass) {
      if (bass.length !== treble.length) throw new Error(`Il basso ha ${bass.length} battute, la melodia ${treble.length}: devono essere uguali`);
      treble.forEach((m, i) => {
        if (beatsOf(m) !== beatsOf(bass[i])) throw new Error(`battuta ${i + 1}: la melodia dura ${beatsOf(m)} battiti, il basso ${beatsOf(bass[i])}`);
      });
    }
    const tag = (ms, part) => targetsOf(ms).map((ev) => { ev.part = part; return ev; });
    return [...tag(bass || [], 'bass'), ...tag(treble, 'melody')]
      .map((t, i) => ({ t, i }))
      .sort((a, b) => a.t.beat - b.t.beat || a.i - b.i)
      .map((x) => x.t);
  }

  // Bersagli dalle note lette da OSMD. steps = [{ time, notes: [{ halfTone, length, staff, rest?, tiedFrom? }] }]: un passo del cursore
  // per istante, time e length in frazioni di semibreve, halfTone di OSMD (= MIDI - 12), staff 1 = mano destra, 2 e oltre = sinistra.
  // Stessa forma di buildTargets (midi, midis, chord, beat, beats, part) più staff e step (indice del passo, per ritrovare le note disegnate), con il battito in semiminime. Le note dello stesso rigo allo
  // stesso istante sono un accordo (se hanno durate diverse conta la più breve); pause e note legate alla precedente non sono bersagli.
  function targetsFromSteps(steps) {
    const r6 = (x) => Math.round(x * 1e6) / 1e6;
    const out = [];
    steps.forEach((step, si) => {
      if (!Number.isFinite(step.time)) throw new Error('passo senza istante valido');
      const byStaff = new Map();
      step.notes.forEach((n) => {
        if (!Number.isFinite(n.length) || n.length <= 0) throw new Error('nota senza durata valida all\'istante ' + step.time);
        if (n.rest || n.tiedFrom) return;
        if (!Number.isFinite(n.halfTone)) throw new Error('nota senza altezza valida all\'istante ' + step.time);
        if (!byStaff.has(n.staff)) byStaff.set(n.staff, []);
        byStaff.get(n.staff).push(n);
      });
      byStaff.forEach((ns, staff) => {
        const midis = ns.map((n) => n.halfTone + 12).sort((a, b) => a - b);
        out.push({
          rest: false, chord: midis.length > 1, midi: midis[0], midis,
          beat: r6(step.time * 4), beats: r6(Math.min(...ns.map((n) => n.length)) * 4),
          part: staff >= 2 ? 'bass' : 'melody', staff, step: si,
        });
      });
    });
    return out
      .map((t, i) => ({ t, i }))
      .sort((a, b) => a.t.beat - b.t.beat || (b.t.part === 'bass') - (a.t.part === 'bass') || a.i - b.i)
      .map((x) => x.t);
  }

  // «Ascolta»: le note che il sito suona. Da un elenco di passi (come targetsFromSteps) a [{ midi, beat, beats, part, staff }] ordinate per battito (a pari battito prima il basso): una nota per altezza, con le note legate unite
  // alla precedente (stessa altezza e rigo, che finisce dove inizia la legata) in un'unica nota lunga; una legatura senza nota precedente suona come nota normale. A differenza dei bersagli tiene tutte le note, anche quelle di durate diverse in un accordo.
  function playbackNotes(steps) {
    const r6 = (x) => Math.round(x * 1e6) / 1e6, out = [], open = new Map();
    steps.forEach((step) => {
      if (!Number.isFinite(step.time)) throw new Error('passo senza istante valido');
      step.notes.forEach((n) => {
        if (!Number.isFinite(n.length) || n.length <= 0) throw new Error('nota senza durata valida all\'istante ' + step.time);
        if (n.rest) return;
        if (!Number.isFinite(n.halfTone)) throw new Error('nota senza altezza valida all\'istante ' + step.time);
        const key = n.halfTone + '|' + n.staff, beat = r6(step.time * 4), beats = r6(n.length * 4), prev = open.get(key);
        if (n.tiedFrom && prev && Math.abs(prev.beat + prev.beats - beat) < 1e-6) { prev.beats = r6(prev.beats + beats); return; }
        const note = { midi: n.halfTone + 12, beat, beats, part: n.staff >= 2 ? 'bass' : 'melody', staff: n.staff };
        out.push(note); open.set(key, note);
      });
    });
    return sortPlayback(out);
  }
  function sortPlayback(list) {
    return list.map((x, i) => ({ x, i })).sort((a, b) => a.x.beat - b.x.beat || (b.x.part === 'bass') - (a.x.part === 'bass') || a.i - b.i).map((v) => v.x);
  }
  // Lo stesso per gli spartiti disegnati con VexFlow (nessun passo, solo i bersagli): ogni nota di ogni bersaglio, con la durata del bersaglio.
  function playbackFromTargets(tg) {
    return sortPlayback(tg.flatMap((t) => t.midis.map((midi) => ({ midi, beat: t.beat, beats: t.beats, part: t.part === 'bass' ? 'bass' : 'melody' }))));
  }
  // Quali note suonare: 'all' tutte, 'right' la mano destra (melodia), 'left' la sinistra (basso), 'none' niente.
  function playbackPick(notes, hands) {
    if (hands === 'all') return notes.slice();
    if (hands === 'none') return [];
    if (hands === 'right' || hands === 'left') return notes.filter((x) => (x.part === 'bass') === (hands === 'left'));
    throw new Error('mano da suonare sconosciuta: ' + hands);
  }
  // Calendario sull'asse dei battiti del metronomo: le note che iniziano in [fromBeat, toBeat) con k = battiti dopo l'origine (k0 = battito del metronomo in cui cade fromBeat), durata tagliata al confine.
  // Una nota che comincia prima di fromBeat non suona (si riparte da una battuta: niente code di note precedenti).
  function playbackSchedule(notes, fromBeat, toBeat, k0) {
    return notes
      .filter((x) => x.beat >= fromBeat - 1e-9 && x.beat < toBeat - 1e-9)
      .map((x) => ({ midi: x.midi, k: k0 + (x.beat - fromBeat), beats: Math.min(x.beats, toBeat - x.beat), part: x.part }));
  }
  // Pianoforte a campioni (vendor/piano, Salamander Grand Piano, CC BY 3.0): un file ogni 3 semitoni da A0 (21) a C8 (108), nominati come nel set originale (A0, C1, Ds1, Fs1, A1, ...).
  // Per una nota si usa il campione più vicino (al massimo un semitono di scarto) trasposto con playbackRate = 2^(semitoni/12); fuori dall'estensione del pianoforte si usa il campione dell'estremo.
  const PIANO_PC = { 0: 'C', 3: 'Ds', 6: 'Fs', 9: 'A' };
  function pianoSample(midi) {
    if (!Number.isFinite(midi)) throw new Error('nota non valida per il pianoforte: ' + midi);
    const sm = 21 + 3 * Math.min(29, Math.max(0, Math.round((midi - 21) / 3)));
    return { midi: sm, file: PIANO_PC[sm % 12] + (Math.floor(sm / 12) - 1), rate: 2 ** ((midi - sm) / 12) };
  }
  // Volume di ciascuna di `n` note che partono insieme: cala con la radice del numero, così un accordo a nove note non satura.
  const NOTE_GAIN_MAX = 1.4;
  const noteGain = (n) => NOTE_GAIN_MAX / Math.sqrt(Math.max(1, n));

  // Cosa suona al battito `beat` (inizio incluso, fine esclusa): i tasti (note senza doppioni, dalla più grave) e gli indici dei bersagli (per colorare le note disegnate).
  const inSpan = (x, beat) => beat >= x.beat - 1e-9 && beat < x.beat + x.beats - 1e-9;
  const playbackAt = (notes, beat) => [...new Set(notes.filter((x) => inSpan(x, beat)).map((x) => x.midi))].sort((a, b) => a - b);
  const playingTargets = (tg, beat) => tg.map((t, i) => (inSpan(t, beat) ? i : -1)).filter((i) => i >= 0);
  // Secondi di suono di una nota di `beats` battiti a `bpm`: un poco meno della durata scritta (NOTE_HOLD), così due note uguali di seguito si distinguono; mai sotto NOTE_MIN_SEC.
  const NOTE_HOLD = 0.92, NOTE_MIN_SEC = 0.08;
  const noteSeconds = (beats, bpm) => Math.max(NOTE_MIN_SEC, ((beats * 60) / bpm) * NOTE_HOLD);

  // Tipi di accordo riconosciuti, in stato fondamentale: intervalli in semitoni dalla tonica (la nota più grave, anche oltre l'ottava per la nona), suffisso della sigla,
  // formula in gradi (degrees, in ordine: deve dare gli stessi semitoni di intervals) e nota di colore (come suona). L'ORDINE conta: è la priorità del riconoscimento dei rivolti ambigui (vedi chordAnalyze).
  const CHORD_TYPES = [
    { id: 'maj', suffix: '', nameIt: 'maggiore', intervals: [0, 4, 7], degrees: '1 3 5', color: 'Stabile e luminoso: è l\'accordo «di casa», allegro e risolto.' },
    { id: 'min', suffix: 'm', nameIt: 'minore', intervals: [0, 3, 7], degrees: '1 b3 5', color: 'Stabile ma più scuro e malinconico: la terza più bassa cambia il carattere.' },
    { id: 'dim', suffix: 'dim', nameIt: 'diminuito', intervals: [0, 3, 6], degrees: '1 b3 b5', color: 'Teso e instabile, vuole risolvere: due terze minori impilate.' },
    { id: 'aug', suffix: 'aug', nameIt: 'aumentato', intervals: [0, 4, 8], degrees: '1 3 #5', color: 'Sospeso e sognante, senza una direzione: due terze maggiori impilate. Si scrive anche C+.' },
    { id: 'sus2', suffix: 'sus2', nameIt: 'sospeso 2', intervals: [0, 2, 7], degrees: '1 2 5', color: 'Aperto e leggero: la seconda prende il posto della terza, quindi non è né maggiore né minore.' },
    { id: 'sus4', suffix: 'sus4', nameIt: 'sospeso 4', intervals: [0, 5, 7], degrees: '1 4 5', color: 'In attesa: la quarta spinge a tornare sulla terza (sus = sospeso).' },
    { id: '7', suffix: '7', nameIt: 'di settima (dominante)', intervals: [0, 4, 7, 10], degrees: '1 3 5 b7', color: 'Tensione che chiede di risolvere: è l\'accordo del blues e del rock\'n\'roll.' },
    { id: 'maj7', suffix: 'maj7', nameIt: 'settima maggiore', intervals: [0, 4, 7, 11], degrees: '1 3 5 7', color: 'Morbido, elegante e un po\' jazz: stabile, con la settima che brilla sopra.' },
    { id: 'm7', suffix: 'm7', nameIt: 'minore con settima', intervals: [0, 3, 7, 10], degrees: '1 b3 5 b7', color: 'Minore dolce e rilassato, più morbido del semplice minore.' },
    { id: 'm7b5', suffix: 'm7b5', nameIt: 'semidiminuito', intervals: [0, 3, 6, 10], degrees: '1 b3 b5 b7', color: 'Cupo e inquieto, ma meno del diminuito: nel jazz porta verso un accordo minore (si scrive anche ø).' },
    { id: 'dim7', suffix: 'dim7', nameIt: 'diminuito di settima', intervals: [0, 3, 6, 9], degrees: '1 b3 b5 bb7', color: 'Il più teso: quattro note a distanza di terza minore, come in un film del terrore. Simmetrico: ogni rivolto è un altro dim7.' },
    { id: '6', suffix: '6', nameIt: 'maggiore con sesta', intervals: [0, 4, 7, 9], degrees: '1 3 5 6', color: 'Maggiore caldo e rilassato, di chiusura: la sesta aggiunge dolcezza senza tensione.' },
    { id: 'm6', suffix: 'm6', nameIt: 'minore con sesta', intervals: [0, 3, 7, 9], degrees: '1 b3 5 6', color: 'Minore con una luce dentro: un po\' misterioso, da colonna sonora.' },
    { id: '7sus4', suffix: '7sus4', nameIt: 'sospeso 4 con settima', intervals: [0, 5, 7, 10], degrees: '1 4 5 b7', color: 'Come il 7, ma senza la terza: aperto e fluttuante, con la tensione della settima.' },
    { id: 'add9', suffix: 'add9', nameIt: 'maggiore con nona aggiunta', intervals: [0, 4, 7, 14], degrees: '1 3 5 9', color: 'Brillante e moderno, tipico del pop: la nona (la seconda un\'ottava sopra) colora la triade senza la settima.' },
    { id: '9', suffix: '9', nameIt: 'di nona (dominante)', intervals: [0, 4, 7, 10, 14], degrees: '1 3 5 b7 9', color: 'Un 7 più ricco e grasso: groove di funk, soul e blues.' },
    { id: '6/9', suffix: '6/9', nameIt: 'sesta e nona', intervals: [0, 4, 7, 9, 14], degrees: '1 3 5 6 9', color: 'Maggiore pieno e disteso, senza tensione: finale tipico del jazz.' },
  ];

  const INVERSIONS_IT = ['stato fondamentale', 'primo rivolto', 'secondo rivolto', 'terzo rivolto'];
  const typeOf = (id) => CHORD_TYPES.find((c) => c.id === id);

  // Il rivolto più alto che si propone per un tipo: una nota in meno dell'accordo, al massimo 3; la nona (oltre l'ottava) non va mai al basso,
  // quindi add9 arriva al 2° rivolto; null se il tipo non esiste.
  function maxInversion(id) {
    const type = typeOf(id);
    return type ? Math.min(type.intervals.filter((v) => v < 12).length - 1, 3) : null;
  }

  // Legge un insieme di note (MIDI, in qualunque ordine) come accordo: {pc, id, inversion, bass, symbol} oppure null. Regole, in quest'ordine:
  //  1. servono almeno 3 note con classi di nota tutte diverse (una nota raddoppiata all'ottava: nessun nome);
  //  2. se la nota più grave è la tonica di un tipo, è lo stato fondamentale (C E G A = C6, non Am7/C; C Eb Gb A = Cdim7);
  //  3. altrimenti è un rivolto con basso slash: tra le letture possibili vince il tipo che sta prima in CHORD_TYPES (E G A C = Am7/E, non C6/E).
  // Perciò dim7 e aug (simmetrici) si leggono sempre in stato fondamentale sul basso (Eb Gb A C = Ebdim7).
  // Come si scrivono i nomi (non quale accordo è): la tonica ha il nome convenzionale degli accordi (CHORD_ROOTS: Db, Eb, F#, Ab, Bb) o, se si passa key = { fifths, mode }, quello della scala del brano (Gb in Sol♭ maggiore, D# in Si maggiore);
  // il basso dopo la barra è la nota dell'accordo scritta con la sua lettera (C/Eb, Cm7b5/Gb); se avrebbe più di un'alterazione (Sibb nel Cdim7) si usa il nome convenzionale della classe di nota (Cdim7/A).
  function chordAnalyze(midis, tonality) {
    if (midis.length < 3) return null;
    const s = midis.slice().sort((x, y) => x - y), pcs = s.map((m) => m % 12), bass = pcs[0];
    if (new Set(pcs).size !== pcs.length) return null;
    const key = pcs.slice().sort((x, y) => x - y).join();
    const fits = (type, root) => type.intervals.map((v) => (root + v) % 12).sort((x, y) => x - y).join() === key;
    let type = CHORD_TYPES.find((c) => fits(c, bass)), root = bass;
    if (!type) {
      for (const c of CHORD_TYPES) {
        const r = pcs.find((p) => fits(c, p));
        if (r !== undefined) { type = c; root = r; break; }
      }
    }
    if (!type) return null;
    const inversion = type.intervals.map((v) => (root + v) % 12).indexOf(bass), rootName = chordRootName(root, tonality);
    const bassName = inversion ? chordBassName(rootName, type.id, inversion, bass, tonality) : rootName;
    return { pc: root, id: type.id, inversion, bass, rootName, bassName, symbol: rootName + type.suffix + (inversion ? '/' + bassName : '') };
  }

  // Sigla di un accordo ("C", "Am", "G7", "C/E"); null se non è un accordo del catalogo (vedi chordAnalyze per le regole, anche per key), meglio nessun nome che uno sbagliato.
  function chordSymbol(midis, tonality) {
    const a = chordAnalyze(midis, tonality);
    return a ? a.symbol : null;
  }

  // Le note di un accordo di quel tipo con la tonica data (MIDI), dal basso; rivolto 0 = stato fondamentale, n = le prime n note alzate di un'ottava (il basso resta dov'è, nella sua ottava).
  // null se il tipo non esiste o il rivolto non è un intero tra 0 e maxInversion.
  function chordMidis(rootMidi, id, inversion = 0) {
    const type = typeOf(id);
    if (!type || !Number.isInteger(inversion) || inversion < 0 || inversion > maxInversion(id)) return null;
    return type.intervals.map((v, i) => rootMidi + v + (i < inversion ? 12 : 0)).sort((x, y) => x - y);
  }

  // Per la scheda Teoria: sigla scelta (con basso slash se è un rivolto), nome in italiano, note dal basso (lettere e sillabe senza ottava, `pitches` con l'ottava) e MIDI; pc = tonica 0-11 (0 = C),
  // base = MIDI del Do da cui parte la tonica (default 60 = Do centrale, 48 = ottava del basso), inversion = rivolto (0-3).
  // La tonica ha il nome convenzionale (CHORD_ROOTS) e le note una lettera per grado (Cm = C Eb G, Cdim7 = C Eb Gb Bbb: `spellChord`).
  // readAs = come la leggerebbe chordSymbol se diverso da symbol (rivolti ambigui, es. C6/E = Am7/E), altrimenti null.
  function chordInfo(pc, id, base = 60, inversion = 0) {
    const midis = chordMidis(base + pc, id, inversion);
    if (!midis) return null;
    const type = typeOf(id), rootName = CHORD_ROOTS[pc], sp = spellChord(midis, rootName, id);
    const symbol = rootName + type.suffix + (inversion ? '/' + chordBassName(rootName, id, inversion, midis[0] % 12) : '');
    const read = chordSymbol(midis);
    return {
      symbol, rootName, nameIt: syllableOf(rootName) + ' ' + type.nameIt, midis,
      notes: sp.map((n) => n.name), notesIt: sp.map((n) => n.nameIt), pitches: sp.map((n) => n.pitch),
      inversion, inversionIt: INVERSIONS_IT[inversion], readAs: read === symbol ? null : read,
    };
  }

  // "C3+E3+G3": i nomi delle note da suonare insieme; con both === true i tasti neri hanno il doppio nome ("C#/Db3+E3+G3").
  function labelOf(midis, both) {
    return midis.map(both === true ? noteNameBoth : (m) => noteName(m)).join('+');
  }

  // Il gruppo da suonare ora: gli indici dei bersagli ancora pending sul primo battito rimasto (accordo e melodia insieme).
  function focusOf(targets, results) {
    const first = results.findIndex((r) => r.status === 'pending');
    if (first < 0) return [];
    return results.map((_, i) => i).filter((i) => results[i].status === 'pending' && targets[i].beat === targets[first].beat);
  }

  // Finestra entro cui le note di un accordo devono arrivare per contare «insieme» (ms).
  const CHORD_WINDOW_MS = 80;

  // Note tenute (a tempo): da HOLD_MIN_BEATS battiti in su (semiminima compresa, croma no) vanno tenute premute almeno HOLD_FRACTION della loro durata, dall'istante atteso; rilasciate prima non valgono.
  const HOLD_MIN_BEATS = 1;
  const HOLD_FRACTION = 0.75;

  // Toglie dalle note già premute di un bersaglio quelle più vecchie della finestra (senza istante non c'è finestra).
  function dropStale(r, now, windowMs) {
    if (!r.got || now === undefined) return;
    for (const [m, t] of r.got) if (now - t > windowMs) r.got.delete(m);
  }

  // Registra `midi` sul bersaglio (che lo contiene); ritorna true se ora ha tutte le sue note.
  function collect(target, r, midi, now) {
    if (target.midis.length === 1) return true;
    if (!r.got) r.got = new Map();
    r.got.set(midi, now === undefined ? 0 : now);
    return target.midis.every((m) => r.got.has(m));
  }

  // Le note ancora da suonare per completare il gruppo, senza doppioni.
  function missingOf(targets, results, group) {
    const out = [];
    group.forEach((i) => targets[i].midis.forEach((m) => { if (!(results[i].got && results[i].got.has(m)) && !out.includes(m)) out.push(m); }));
    return out;
  }

  // Risultati iniziali: le note prima di fromBeat (ripartenza da un punto) e da toBeat in poi (fine di un intervallo, esclusivo) sono 'skipped' e non contano.
  function initialResults(targets, fromBeat, toBeat = Infinity) {
    return targets.map((t) => ({ status: t.beat < fromBeat || t.beat >= toBeat ? 'skipped' : 'pending', offsetMs: null, wrong: [] }));
  }

  // Modalità «aspetta»: il cursore avanza solo con la nota giusta.
  // Un bersaglio può avere più note (accordo): conta quando le ha tutte entro chordMs; accordo e melodia dello stesso battito si risolvono in qualsiasi ordine.
  class WaitSession {
    constructor(targets, { chordMs = CHORD_WINDOW_MS, fromBeat = 0, toBeat = Infinity } = {}) {
      this.targets = targets;
      this.chordMs = chordMs;
      this.fromBeat = fromBeat;
      this.toBeat = toBeat;
      this.results = initialResults(targets, fromBeat, toBeat);
    }
    get index() {
      const i = this.results.findIndex((r) => r.status === 'pending');
      return i < 0 ? this.targets.length : i;
    }
    get finished() {
      return this.index >= this.targets.length;
    }
    tick() {
      return false;
    }
    release() {
      return null;
    }
    press(midi, now) {
      const group = focusOf(this.targets, this.results);
      if (!group.length) return { type: 'extra' };
      group.forEach((i) => dropStale(this.results[i], now, this.chordMs));
      const i = group.find((k) => this.targets[k].midis.includes(midi));
      if (i === undefined) {
        this.results[group[0]].wrong.push(midi);
        return { type: 'wrong', index: group[0], expected: missingOf(this.targets, this.results, group) };
      }
      if (!collect(this.targets[i], this.results[i], midi, now)) return { type: 'partial', index: i, missing: missingOf(this.targets, this.results, group) };
      this.results[i].status = 'ok';
      return { type: 'ok', index: i };
    }
  }

  // Modalità «a tempo»: ogni nota ha un istante atteso (startMs = istante del primo battito dell'esercizio).
  // Gli istanti sono in millisecondi sullo stesso orologio di performance.now() / timeStamp MIDI.
  // Per un accordo l'istante valutato è quello dell'ultima nota, quella che lo completa.
  // Ripartendo da un punto (fromBeat) startMs resta l'istante del battito 0 e goMs è quello del battito fromBeat, dove finisce la conta iniziale.
  // toBeat (esclusivo) è la fine di un intervallo di battute: le note da lì in poi non si valutano e non diventano mai «mancate».
  class TimedSession {
    constructor(targets, { bpm, startMs, tolMs, chordMs = CHORD_WINDOW_MS, fromBeat = 0, toBeat = Infinity, holdFraction = HOLD_FRACTION }) {
      this.targets = targets;
      this.holdFraction = holdFraction;
      this.beatMs = 60000 / bpm;
      this.startMs = startMs;
      this.tolMs = tolMs;
      this.chordMs = chordMs;
      this.fromBeat = fromBeat;
      this.toBeat = toBeat;
      this.results = initialResults(targets, fromBeat, toBeat);
    }
    get goMs() {
      return this.startMs + this.fromBeat * this.beatMs;
    }
    // Finita quando nulla è pending e nessuna nota lunga è ancora da tenere.
    get finished() {
      return this.results.every((r) => r.status !== 'pending' && !(r.holdUntil !== undefined && !r.holdDone));
    }
    timeOf(i) {
      return this.startMs + this.targets[i].beat * this.beatMs;
    }
    // Oltre questo ritardo dalla nota attesa, la nota è considerata mancata.
    // La distanza è dal battito successivo diverso (dentro l'intervallo): accordo e melodia sullo stesso battito scadono insieme.
    _expireMs(i) {
      const t = this.targets[i];
      const next = this.targets.find((x) => x.beat > t.beat && x.beat < this.toBeat);
      const gap = next ? next.beat - t.beat : t.beats;
      return Math.max(this.tolMs, 0.5 * gap * this.beatMs);
    }
    // Segna come mancate le note scadute. Ritorna true se qualcosa è cambiato.
    tick(now) {
      let changed = false;
      for (let i = 0; i < this.results.length; i++) {
        if (this.results[i].status !== 'pending') continue;
        if (now > this.timeOf(i) + this._expireMs(i)) {
          this.results[i].status = 'missed';
          changed = true;
        }
      }
      this.results.forEach((r) => { if (r.holdUntil !== undefined && now >= r.holdUntil) r.holdDone = true; });
      return changed;
    }
    // Fine del giro (l'intervallo è scaduto): le note ancora in attesa diventano mancate e le tenute si chiudono. Ritorna true se qualcosa è cambiato.
    expireAll() {
      let changed = false;
      this.results.forEach((r) => {
        if (r.status === 'pending') { r.status = 'missed'; changed = true; }
        if (r.holdUntil !== undefined && !r.holdDone) { r.holdDone = true; changed = true; }
      });
      return changed;
    }
    // Rilascio di un tasto. Una nota già presa ma lunga, lasciata prima del dovuto, diventa 'short' (ritorna {type, index, heldMs, neededMs});
    // una nota di accordo lasciata prima che l'accordo sia completo non conta più. Altrimenti null.
    release(midi, now) {
      for (let i = 0; i < this.results.length; i++) {
        const r = this.results[i];
        if (r.status === 'pending') { if (r.got) r.got.delete(midi); continue; }
        if (r.holdUntil === undefined || r.holdDone || !this.targets[i].midis.includes(midi)) continue;
        r.holdDone = true;
        if (now >= r.holdUntil) continue;
        r.status = 'short';
        return { type: 'short', index: i, heldMs: now - this.timeOf(i), neededMs: this.holdFraction * this.targets[i].beats * this.beatMs };
      }
      return null;
    }
    press(midi, now) {
      if (now < this.goMs - this.beatMs / 2) return { type: 'ignored' }; // conta iniziale
      this.tick(now);
      const group = focusOf(this.targets, this.results);
      if (!group.length) return { type: 'extra' };
      group.forEach((k) => dropStale(this.results[k], now, this.chordMs));
      const i = group.find((k) => this.targets[k].midis.includes(midi));
      if (i === undefined) {
        this.results[group[0]].wrong.push(midi);
        return { type: 'wrong', index: group[0], expected: missingOf(this.targets, this.results, group) };
      }
      const r = this.results[i];
      if (!collect(this.targets[i], r, midi, now)) return { type: 'partial', index: i, missing: missingOf(this.targets, this.results, group) };
      r.offsetMs = now - this.timeOf(i);
      r.status = Math.abs(r.offsetMs) <= this.tolMs ? 'ok' : r.offsetMs < 0 ? 'early' : 'late';
      if (this.holdFraction > 0 && this.targets[i].beats >= HOLD_MIN_BEATS) { r.holdUntil = this.timeOf(i) + this.holdFraction * this.targets[i].beats * this.beatMs; r.holdDone = false; }
      return { type: r.status, index: i, offsetMs: r.offsetMs };
    }
  }

  function summary(session) {
    const s = { total: 0, ok: 0, early: 0, late: 0, short: 0, missed: 0, pending: 0, skipped: 0, wrong: 0, meanOffsetMs: null };
    let sum = 0;
    let n = 0;
    for (const r of session.results) {
      s[r.status]++;
      s.wrong += r.wrong.length;
      if (r.offsetMs !== null) {
        sum += r.offsetMs;
        n++;
      }
    }
    if (n) s.meanOffsetMs = sum / n;
    s.total = session.results.length - s.skipped;
    return s;
  }

  // Punteggio di fine prova. A tempo: nota a tempo = 1 punto, presto/tardi/rilasciata troppo presto = PARTIAL_WEIGHT, mancata = 0, ogni nota sbagliata toglie WRONG_PENALTY; percentuale sul totale (mai sotto 0). Stelle a STAR_MIN[0..2] %.
  // «Aspetta» non ha tempo e tutte le note finiscono giuste, quindi conta solo quante volte hai sbagliato: percentuale = giuste/(giuste+sbagliate); 3 stelle senza errori, 2 con al massimo WAIT_STAR2_MAX_WRONG, 1 con più errori.
  //TODO: pesi e soglie scelti a tavolino, da tarare provando con la pianola vera.
  const GRADE = { PARTIAL_WEIGHT: 0.5, WRONG_PENALTY: 0.25, STAR_MIN: [60, 85, 95], WAIT_STAR2_MAX_WRONG: 2 };

  function grade(sum, mode) {
    if (!sum.total) return { percent: 0, stars: 0 };
    if (mode === 'wait') {
      return {
        percent: Math.round(100 * sum.total / (sum.total + sum.wrong)),
        stars: sum.wrong === 0 ? 3 : sum.wrong <= GRADE.WAIT_STAR2_MAX_WRONG ? 2 : 1,
      };
    }
    const points = sum.ok + GRADE.PARTIAL_WEIGHT * (sum.early + sum.late + sum.short) - GRADE.WRONG_PENALTY * sum.wrong;
    const percent = Math.round(100 * Math.max(0, points) / sum.total);
    return { percent, stars: GRADE.STAR_MIN.filter((m) => percent >= m).length };
  }

  // Le note del primo battito da suonare a partire da fromBeat e prima di toBeat (targets è ordinato per battito); vuoto se non ce ne sono.
  function firstGroup(targets, fromBeat = 0, toBeat = Infinity) {
    const rest = targets.filter((t) => t.beat >= fromBeat && t.beat < toBeat);
    return rest.length ? rest.filter((t) => t.beat === rest[0].beat) : [];
  }

  // La prima nota dell'esercizio (o del punto da cui si riparte) avvia la prova se non ce n'è una in corso (mai partita, fermata o finita).
  function startsOn(session, targets, midi, fromBeat = 0, toBeat = Infinity) {
    return (!session || session.finished) && firstGroup(targets, fromBeat, toBeat).some((t) => t.midis.includes(midi));
  }

  // Battito di inizio della battuta n (da 1); bars = battito di inizio di ciascuna. Fuori misura o non numerico: la prima/l'ultima.
  function beatOfBar(bars, n) {
    if (!bars.length) return 0;
    const i = Number.isFinite(n) ? Math.min(bars.length, Math.max(1, Math.floor(n))) : 1;
    return bars[i - 1];
  }

  // Fine (in battiti, esclusiva) di un intervallo che finisce con la battuta n (da 1): l'inizio della battuta dopo, o la fine del brano se n è l'ultima o fuori misura.
  function endBeatOfBar(bars, totalBeats, n) {
    if (!bars.length) return totalBeats;
    const i = Number.isFinite(n) ? Math.max(1, Math.floor(n)) : bars.length;
    return i >= bars.length ? totalBeats : bars[i];
  }

  // Intervallo di battute scelto dall'utente: interi tra 1 e nBars con from <= to (un trascinamento all'indietro si inverte); la fine mancante o non numerica = l'ultima battuta, l'inizio non numerico = la prima.
  function normalizeRange(from, to, nBars) {
    const n = Math.max(1, Math.floor(nBars) || 1), clamp = (v) => Math.min(n, Math.max(1, Math.floor(v)));
    const a = Number.isFinite(from) ? clamp(from) : 1, b = Number.isFinite(to) ? clamp(to) : n;
    return { from: Math.min(a, b), to: Math.max(a, b) };
  }

  // L'intervallo scelto è tutto il brano (da battuta 1 all'ultima).
  const isFullRange = (from, to, nBars) => from <= 1 && to >= Math.max(1, nBars);
  // Interruttore «Selezione»: da una selezione attiva passa all'intero brano ricordandola in `saved`; dall'intero brano con una selezione ricordata la rimette; altrimenti non cambia nulla.
  function toggleRange(st, nBars) {
    const n = Math.max(1, nBars);
    if (!isFullRange(st.from, st.to, n)) return { from: 1, to: n, saved: { from: st.from, to: st.to } };
    if (st.saved) return { from: st.saved.from, to: st.saved.to, saved: null };
    return { from: st.from, to: st.to, saved: null };
  }

  // Giri di un intervallo a tempo. p = { firstMs (istante del primo click della conta), beatMs, countBeats (conta iniziale), gapBeats (respiro tra i giri, 0 = nessuno), fromBeat, toBeat }.
  // Sull'asse dei battiti dal primo click: il giro 0 parte (goK) dopo countBeats battiti; ogni giro dura L = toBeat - fromBeat battiti e il successivo parte L + gapBeats battiti dopo. Il respiro è una mini-conta di gapBeats click, l'ultimo prima del «Via!».
  const lapGoK = (n, p) => p.countBeats + n * (p.toBeat - p.fromBeat + p.gapBeats);
  // Tempi del giro n (da 0): goMs = «Via!» (la prima nota è attesa lì), startMs = istante del battito 0 (come nelle sessioni), endMs = fine dell'intervallo (lì comincia il respiro del giro dopo), cueFirstMs/cueBeats = conta o respiro che lo precede.
  function lapTiming(n, p) {
    const goMs = p.firstMs + lapGoK(n, p) * p.beatMs, L = p.toBeat - p.fromBeat, cueBeats = n === 0 ? p.countBeats : p.gapBeats;
    return { goMs, startMs: goMs - p.fromBeat * p.beatMs, endMs: goMs + L * p.beatMs, cueFirstMs: goMs - cueBeats * p.beatMs, cueBeats };
  }
  // Il giro in corso all'istante now: fino alla fine dell'intervallo n è il giro n, poi (respiro compreso) il giro n + 1; prima della conta, il giro 0.
  function lapAt(now, p) {
    const L = p.toBeat - p.fromBeat, k = (now - p.firstMs) / p.beatMs;
    return Math.max(0, Math.floor((k - p.countBeats - L) / (L + p.gapBeats)) + 1);
  }
  // I segnali sonori del giro n: [{ k (battiti dal primo click), kind: 'cue' | 'via' | 'click', freq, dur (cue e via, come countInCue), accent (click: primo battito della battuta) }].
  function lapClicks(n, p, beatsPerBar) {
    const out = [], goK = lapGoK(n, p), cue = n === 0 ? p.countBeats : p.gapBeats;
    for (let k = goK - cue; k < goK; k++) out.push({ kind: 'cue', k, ...countInCue(k - (goK - cue), cue) });
    if (cue > 0) out.push({ kind: 'via', k: goK, ...countInCue(cue, cue) });
    for (let j = 0; j < Math.ceil(p.toBeat - p.fromBeat); j++) out.push({ kind: 'click', k: goK + j, accent: beatInBar(p.fromBeat + j, beatsPerBar) === 0 });
    return out;
  }
  // Riepilogo dei punteggi (percentuali) dei giri fatti: quanti, migliore, ultimo e media arrotondata; null se non ce n'è.
  function loopSummary(percents) {
    if (!percents.length) return { laps: 0, best: null, last: null, mean: null };
    return { laps: percents.length, best: Math.max(...percents), last: percents[percents.length - 1], mean: Math.round(percents.reduce((a, b) => a + b, 0) / percents.length) };
  }

  // Numero da mostrare nella conta iniziale: countBeats, ..., 1 (un click per battito dal primo, a firstMs); 0 = via, la nota va suonata ora.
  function countdownAt(now, firstMs, beatMs, countBeats) {
    const elapsed = Math.max(0, Math.floor((now - firstMs) / beatMs));
    return Math.max(0, countBeats - elapsed);
  }

  // Tono sonoro del battito k (da 0) nella conta di countBeats battiti: uguale per tutti i battiti della conta, più acuto e lungo sul «Via!» (k = countBeats), null dopo.
  function countInCue(k, countBeats) {
    if (k < countBeats) return { freq: 880, dur: 0.12 };
    if (k === countBeats) return { freq: 1760, dur: 0.35 };
    return null;
  }

  // Dopo l'avvio del dispositivo audio outputLatency non è subito quella vera: misurato in Chromium (0 -> 0,24 s a gradini in ~0,4 s dopo il primo currentTime > 0), mentre il codice lo legge una volta sola per fissare gli istanti della conta.
  // samples = [{t: ms, lat: secondi}] in ordine di tempo. Stabile quando le misure coprono almeno LATENCY_SETTLE_MS e differiscono meno di LATENCY_TOL_MS; se il browser non la espone (lat non finito) non c'è nulla da aspettare.
  const LATENCY_SETTLE_MS = 250, LATENCY_TOL_MS = 2;
  function latencySettled(samples) {
    if (!samples.length) return false;
    const last = samples[samples.length - 1];
    if (!Number.isFinite(last.lat)) return true;
    if (samples[0].t > last.t - LATENCY_SETTLE_MS) return false;
    const recent = samples.filter((s) => last.t - s.t <= LATENCY_SETTLE_MS).map((s) => s.lat * 1000);
    return recent.every(Number.isFinite) && Math.max(...recent) - Math.min(...recent) <= LATENCY_TOL_MS;
  }

  // performance.now() (ms) a cui si sente l'istante whenSec del contesto audio, da ts = audioContext.getOutputTimestamp(): contextTime è ciò che esce ora dalle casse, performanceTime il momento della misura.
  // Più esatto di currentTime + outputLatency: currentTime avanza a scatti di un buffer (~10 ms) e letto in un momento qualsiasi ritarda in media di mezzo scatto (misurato: 8-12 ms). null se la misura non c'è o non è ancora valida.
  function audibleMs(whenSec, ts) {
    if (!ts || !Number.isFinite(ts.contextTime) || !Number.isFinite(ts.performanceTime) || ts.performanceTime <= 0) return null;
    return ts.performanceTime + (whenSec - ts.contextTime) * 1000;
  }

  // Indice della battuta sotto il punto (x, y) dello SVG, o -1. bars = [{left, right, top, bottom}]; margin allarga in verticale (le note e i nomi stanno fuori dal rigo).
  function barAt(bars, x, y, margin = 0) {
    if (!bars) return -1;
    return bars.findIndex((b) => x >= b.left && x <= b.right && y >= b.top - margin && y <= b.bottom + margin);
  }

  // Quanti px scorrere la pagina perché il rigo (top/bottom in coordinate della finestra) stia al centro di una finestra alta viewH; se il rigo è più alto della finestra si allinea il bordo alto (con margin). Positivo = scendere. 0 se le misure non sono valide.
  function centerScrollDelta(top, bottom, viewH, margin = 8) {
    if (![top, bottom, viewH].every(Number.isFinite) || viewH <= 0) return 0;
    if (bottom - top > viewH - 2 * margin) return top - margin;
    return (top + bottom) / 2 - viewH / 2;
  }

  // Battito (frazionario) all'istante now; negativo durante la conta iniziale.
  function beatAt(now, startMs, beatMs) {
    return (now - startMs) / beatMs;
  }

  // Posizione nella battuta (0 = primo battito, quello accentato), anche per battiti negativi.
  function beatInBar(beat, beatsPerBar) {
    return ((Math.floor(beat) % beatsPerBar) + beatsPerBar) % beatsPerBar;
  }

  // anchors: per ogni battuta [{beat, x}] in ordine (le note, poi la stanghetta di fine). Ritorna {m, x}:
  // battuta e ascissa del cursore al battito dato. Tra le note l'interpolazione è liscia (cubica monotona, Fritsch-Carlson):
  // passa esattamente dalle note, non torna mai indietro e la velocità cambia gradualmente invece che a scatti
  // (OSMD spazia le crome più larghe del dovuto). Le battute collegate da bridgeAnchors formano un'unica curva;
  // a capo di riga (la stanghetta non coincide con la prima nota dopo) la curva si interrompe. Fuori dall'esercizio resta agli estremi.
  const slopeCache = new WeakMap();
  function anchorSlopes(anchors) {
    if (slopeCache.has(anchors)) return slopeCache.get(anchors);
    // catene di punti: due battute consecutive sono collegate se l'ultimo punto della prima coincide con il primo della seconda (punto condiviso)
    const chains = [];
    let cur = null;
    anchors.forEach((a, m) => {
      const last = cur && cur[cur.length - 1];
      const linked = last && a[0].beat === last.beat && a[0].x === last.x;
      if (!linked) { cur = []; chains.push(cur); }
      a.forEach((p, k) => {
        if (linked && k === 0) last.refs.push([m, 0]);
        else cur.push({ beat: p.beat, x: p.x, refs: [[m, k]] });
      });
    });
    const slopes = anchors.map((a) => a.map(() => 0));
    chains.forEach((pts) => {
      const n = pts.length, h = [], d = [];
      for (let i = 0; i < n - 1; i++) {
        h.push(pts[i + 1].beat - pts[i].beat);
        d.push(h[i] > 0 ? (pts[i + 1].x - pts[i].x) / h[i] : 0);
      }
      const t = new Array(n).fill(0);
      if (n > 1) {
        t[0] = d[0]; t[n - 1] = d[n - 2];
        for (let i = 1; i < n - 1; i++) {
          if (d[i - 1] * d[i] <= 0) t[i] = 0;
          else {
            const w1 = 2 * h[i] + h[i - 1], w2 = h[i] + 2 * h[i - 1];
            t[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i]);
          }
        }
      }
      pts.forEach((p, i) => p.refs.forEach(([m, k]) => { slopes[m][k] = t[i]; }));
    });
    slopeCache.set(anchors, slopes);
    return slopes;
  }

  function playheadAt(beat, anchors) {
    const slopes = anchorSlopes(anchors);
    for (let m = 0; m < anchors.length; m++) {
      const a = anchors[m];
      if (m < anchors.length - 1 && beat >= a[a.length - 1].beat) continue;
      if (beat <= a[0].beat) return { m, x: a[0].x };
      for (let i = 0; i < a.length - 1; i++) {
        if (beat <= a[i + 1].beat) {
          const h = a[i + 1].beat - a[i].beat, u = (beat - a[i].beat) / h, u2 = u * u, u3 = u2 * u;
          const x = (2 * u3 - 3 * u2 + 1) * a[i].x + (u3 - 2 * u2 + u) * h * slopes[m][i] + (-2 * u3 + 3 * u2) * a[i + 1].x + (u3 - u2) * h * slopes[m][i + 1];
          return { m, x };
        }
      }
      return { m, x: a[a.length - 1].x };
    }
    return null;
  }

  // Tastiere: primo tasto (MIDI) per numero di tasti; sono le estensioni usuali, quelle vere dipendono dal modello e dai tasti di ottava.
  const KEYBOARD_LOW = { 25: 48, 37: 48, 49: 36, 61: 36, 76: 28, 88: 21 };
  const KEYBOARD_SIZES = Object.keys(KEYBOARD_LOW).map(Number);
  const BLACK_PC = [1, 3, 6, 8, 10];

  // Tasti da sinistra: midi, nero o no, e `white` = numero del bianco (per un nero, quello alla sua sinistra).
  function keyboardLayout(n) {
    if (!(n in KEYBOARD_LOW)) throw new Error('Numero di tasti non previsto: ' + n);
    const low = KEYBOARD_LOW[n];
    const keys = [];
    let white = -1;
    for (let midi = low; midi < low + n; midi++) {
      const black = BLACK_PC.includes(midi % 12);
      if (!black) white++;
      keys.push({ midi, black, white });
    }
    return { low, high: low + n - 1, whites: white + 1, keys };
  }

  // Posizione di una nota su una tastiera da n tasti: tasto n. (da sinistra) e quante volte compare quel nome fino a lì (il «3° G»); null se non c'è.
  function keyPosition(midi, n) {
    const { low, high } = keyboardLayout(n);
    if (midi < low || midi > high) return null;
    let nth = 0;
    for (let m = low; m <= midi; m++) if (m % 12 === midi % 12) nth++;
    return { index: midi - low + 1, nth };
  }

  // Ripartenza dalla pianola: primo e ultimo tasto della tastiera scelta premuti insieme (entro RESTART_WINDOW_MS, in qualunque ordine), anche a prova in corso.
  // I due tasti sono riservati (non contano come note): restartAvailable dice se l'esercizio li lascia liberi, altrimenti il gesto è spento.
  const RESTART_WINDOW_MS = 400;
  const restartKeys = (n) => { const { low, high } = keyboardLayout(n); return { low, high }; };
  const restartAvailable = (targets, n) => { const { low, high } = restartKeys(n); return !targets.some((t) => t.midis.some((m) => m === low || m === high)); };
  // press(midi, t) -> null (non è un estremo), 'first' (un estremo, manca l'altro) o 'done' (l'altro estremo è stato premuto da non più di windowMs: ricomincia da zero).
  class RestartGesture {
    constructor({ low, high }, windowMs = RESTART_WINDOW_MS) { this.low = low; this.high = high; this.windowMs = windowMs; this.reset(); }
    reset() { this.tLow = this.tHigh = null; }
    isKey(midi) { return midi === this.low || midi === this.high; }
    press(midi, t) {
      if (!this.isKey(midi)) return null;
      const mine = midi === this.low ? 'tLow' : 'tHigh', other = midi === this.low ? 'tHigh' : 'tLow';
      this[mine] = t;
      if (this[other] !== null && Math.abs(t - this[other]) <= this.windowMs) { this.reset(); return 'done'; }
      return 'first';
    }
  }

  // Le note che una tastiera da n tasti non raggiunge, ordinate e senza doppioni.
  function outOfRange(midis, n) {
    const { low, high } = keyboardLayout(n);
    return [...new Set(midis.filter((m) => m < low || m > high))].sort((a, b) => a - b);
  }

  // Fa arrivare l'ultimo tratto di ogni battuta sulla prima nota della successiva, se sta sulla stessa riga
  // (perRow battute per riga), così il cursore non salta alla stanghetta; a capo di riga resta la stanghetta.
  function bridgeAnchors(anchors, perRow) {
    return anchors.map((a, m) => {
      const out = a.map((p) => ({ ...p }));
      if (m < anchors.length - 1 && (m + 1) % perRow !== 0) out[out.length - 1].x = anchors[m + 1][0].x;
      return out;
    });
  }

  // Indice della figura che dà l'ascissa del cursore in un passo (notes: [{ rest }]): la prima che non è una pausa, altrimenti la prima; -1 se vuoto.
  function anchorNote(notes) {
    const i = notes.findIndex((n) => !n.rest);
    return i >= 0 ? i : notes.length ? 0 : -1;
  }

  // Spartiti OSMD, note legate: l'asta (stem: {x, y1, y2}, x al centro) appartiene alla nota la cui testa le sta sotto.
  // heads[i] = rettangoli {x, y, width, height} delle teste della nota i. Ritorna l'indice della nota, null se nessuna (es. nota legata dalla precedente, non disegnata come bersaglio).
  function stemOwner(stem, heads) {
    const i = heads.findIndex((hs) => hs.some((h) => stem.x >= h.x - 2 && stem.x <= h.x + h.width + 2 && stem.y1 <= h.y + h.height + 3 && stem.y2 >= h.y - 3));
    return i >= 0 ? i : null;
  }

  // Una trave (beam: {x, width}) si colora a tratti, uno per nota: da metà strada dall'asta precedente a metà strada dalla successiva
  // (il primo e l'ultimo tratto arrivano 2 oltre il bordo della trave). stems = [{ i, x }] con i = nota dell'asta o null se l'asta non ha una nota da colorare:
  // un'asta così divide comunque la trave ma il suo tratto non si colora (resta com'è, come la sua testa). Aste fuori dalla trave si ignorano;
  // una nota con più aste conta una volta. Ritorna [{ i, from, to }] in ordine di x.
  function beamClips(beam, stems) {
    const owners = [];
    stems.filter((s) => s.x >= beam.x - 1 && s.x <= beam.x + beam.width + 1).sort((a, b) => a.x - b.x).forEach((s) => {
      if (s.i === null || !owners.some((o) => o.i === s.i)) owners.push(s);
    });
    const out = [];
    owners.forEach((o, k) => {
      if (o.i === null) return;
      out.push({ i: o.i, from: k === 0 ? beam.x - 2 : (owners[k - 1].x + o.x) / 2, to: k === owners.length - 1 ? beam.x + beam.width + 2 : (o.x + owners[k + 1].x) / 2 });
    });
    return out;
  }

  // Guida sulla tastiera: il tasto da premere «ora» e quello «dopo». La nota è la prima ancora da suonare (pending).
  // beat = battito corrente (null in modalità «aspetta»: la nota è subito «ora»); a tempo diventa «ora» da leadBeats battiti prima del suo istante, prima è solo «dopo».
  // now e next sono elenchi di note: tutte quelle del gruppo (accordo e melodia insieme, vedi focusOf), vuoti se non c'è nulla.
  function keyGuide(targets, results, beat, leadBeats) {
    const group = focusOf(targets, results);
    if (!group.length) return { now: [], next: [] };
    const b = targets[group[0]].beat;
    const midisOf = (idx) => [...new Set(idx.flatMap((i) => targets[i].midis))];
    const later = results.map((_, i) => i).filter((i) => results[i].status === 'pending' && targets[i].beat > b);
    const next = later.filter((i) => targets[i].beat === targets[later[0]].beat);
    if (beat === null || beat >= b - leadBeats) return { now: midisOf(group), next: midisOf(next) };
    return { now: [], next: midisOf(group) };
  }

  // Categorie degli spartiti, dal più semplice al più difficile: l'ordine qui è quello mostrato nella pagina.
  // «Miei» sta in fondo: gli spartiti importati dall'utente (docs/claude/importa-spartiti.md), non presenti nella repo.
  const SCORE_CATEGORIES = ['Esercizi', 'Principiante', 'Intermedio', 'Avanzato', 'Miei'];

  // Raggruppa gli spartiti per categoria: [{ category, items: [{ score, index }] }], categorie vuote omesse, index = posizione nella lista originale.
  function groupByCategory(list) {
    list.forEach((s) => {
      if (!SCORE_CATEGORIES.includes(s.category)) throw new Error(`Spartito «${s.name}»: categoria «${s.category}» non valida (ammesse: ${SCORE_CATEGORIES.join(', ')})`);
    });
    return SCORE_CATEGORIES
      .map((category) => ({ category, items: list.map((score, index) => ({ score, index })).filter((x) => x.score.category === category) }))
      .filter((g) => g.items.length);
  }

  // ---- Importa spartito (docs/claude/importa-spartiti.md): funzioni pure; la lettura vera con OSMD sta in index.html, il salvataggio in server.py
  // Controllo di un MusicXML con gli stessi criteri dei file in spartiti/ (test.js): battute complete, tempo coerente, un solo strumento con uno o due righi, una voce per rigo.
  // Ritorna { problems: [frasi leggibili], info: { title, bars, beats, beatType, beatsPerBar, staves, notes, tempo, finalBar } }; problems vuoto = supportato.
  // Legge il testo con espressioni regolari (nessun DOM: si prova con node); i commenti XML si ignorano. La barra finale non è un requisito dell'import (info.finalBar).
  const XML_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
  const xmlText = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (m, e) => {
    if (e[0] !== '#') return XML_ENTITIES[e.toLowerCase()];
    const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
  }).trim();
  const CHECK_MAX_PROBLEMS = 8;
  function checkMusicXml(source) {
    const problems = [], info = { title: null, bars: 0, beats: null, beatType: null, beatsPerBar: null, staves: 1, notes: 0, tempo: null, finalBar: false };
    const done = () => {
      if (problems.length > CHECK_MAX_PROBLEMS) problems.splice(CHECK_MAX_PROBLEMS, problems.length, `… e altri problemi dello stesso tipo`);
      return { problems, info };
    };
    const xml = String(source == null ? '' : source).replace(/<!--[\s\S]*?-->/g, '');
    if (/<score-timewise\b/.test(xml)) { problems.push('Il file è in formato score-timewise: è supportato solo score-partwise (in MuseScore: File > Esporta > MusicXML non compresso).'); return done(); }
    if (!/<score-partwise\b/.test(xml)) { problems.push('Il file non è un MusicXML leggibile (manca <score-partwise>).'); return done(); }
    const partTags = [...xml.matchAll(/<part\s[^>]*>/g)];
    if (partTags.length > 1) { problems.push(`Il file ha più strumenti (${partTags.length} parti): ne serve uno solo, con uno o due righi.`); return done(); }
    if (!partTags.length) { problems.push('Il file non ha nessuna battuta (nessuna parte).'); return done(); }
    const title = xml.match(/<movement-title>([^<]*)<\/movement-title>/) || xml.match(/<work-title>([^<]*)<\/work-title>/);
    info.title = title && xmlText(title[1]) ? xmlText(title[1]) : null;
    const tempo = xml.match(/<sound\b[^>]*\btempo="([\d.]+)"/);
    info.tempo = tempo && Number(tempo[1]) > 0 ? Math.round(Number(tempo[1])) : null;
    const end = xml.indexOf('</part>', partTags[0].index), partXml = xml.slice(partTags[0].index, end < 0 ? undefined : end);
    const measures = [...partXml.matchAll(/<measure(\s[^>]*)?>([\s\S]*?)<\/measure>/g)];
    info.bars = measures.length;
    if (!measures.length) { problems.push('Il file non ha nessuna battuta.'); return done(); }
    if (/<repeat\b|<ending\b/.test(partXml)) problems.push('Ritornelli e volte (ripetizioni) non sono supportati: scrivi il brano per esteso.');
    const declared = partXml.match(/<staves>\s*(\d+)\s*<\/staves>/);
    const STEP = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
    const TIME = /<time(?:\s[^>]*)?>\s*<beats>([^<]*)<\/beats>\s*<beat-type>([^<]*)<\/beat-type>/;
    let divisions = null, time = null, usedStaff = 1, unpitched = false;
    for (let i = 0; i < measures.length; i++) {
      const n = i + 1, num = ((measures[i][1] || '').match(/\bnumber="([^"]*)"/) || [])[1], body = measures[i][2];
      if (num !== String(n)) problems.push(`battuta ${n}: numero «${num === undefined ? 'mancante' : num}» invece di ${n} (le battute devono essere numerate 1, 2, 3...)`);
      const dv = body.match(/<divisions>\s*([\d.]+)\s*<\/divisions>/);
      if (dv && Number(dv[1]) > 0) divisions = Number(dv[1]);
      const tm = body.match(TIME);
      if (tm) {
        if (!/^\d+$/.test(tm[1].trim()) || !/^\d+$/.test(tm[2].trim()) || !Number(tm[1]) || !Number(tm[2])) { problems.push(`tempo in chiave non riconosciuto (${tm[1].trim()}/${tm[2].trim()}): serve un tempo semplice come 4/4, 3/4, 6/8`); return done(); }
        const t = [Number(tm[1]), Number(tm[2])];
        if (!time) time = t;
        else if (t[0] !== time[0] || t[1] !== time[1]) { problems.push(`il tempo in chiave cambia durante il brano (battuta ${n}: ${t[0]}/${t[1]} dopo ${time[0]}/${time[1]}): non è supportato`); return done(); }
      }
      if (!time) { problems.push('manca il tempo in chiave (<time>) nella prima battuta'); return done(); }
      if (!divisions) { problems.push('manca <divisions> nella prima battuta'); return done(); }
      if (i === 0) {
        info.beats = time[0]; info.beatType = time[1]; info.beatsPerBar = (time[0] * 4) / time[1];
        if (!Number.isInteger(info.beatsPerBar) || info.beatsPerBar < 1 || info.beatsPerBar > 16) { problems.push(`il tempo ${time[0]}/${time[1]} ha una battuta di ${info.beatsPerBar} quarti: serve un numero intero di quarti (da 1 a 16)`); return done(); }
      }
      const barLen = (divisions * 4 * time[0]) / time[1], sums = {};
      for (const m of body.matchAll(/<note(?:\s[^>]*)?>[\s\S]*?<\/note>/g)) {
        const t = m[0], tag = (name) => (t.match(new RegExp(`<${name}>\\s*([^<]*?)\\s*</${name}>`)) || [])[1];
        if (/<grace\b/.test(t)) continue; // abbellimento: non si suona e non occupa tempo
        const staff = Number(tag('staff') || 1), voice = tag('voice') || '1', chord = /<chord\s*\/>/.test(t), key = `${staff}:${voice}`;
        usedStaff = Math.max(usedStaff, staff);
        if (!chord) sums[key] = (sums[key] || 0) + Number(tag('duration'));
        if (/<rest\b/.test(t)) continue;
        if (/<unpitched\b/.test(t)) { unpitched = true; continue; }
        const p = t.match(/<step>([A-G])<\/step>\s*(?:<alter>\s*(-?[\d.]+)\s*<\/alter>\s*)?<octave>\s*(-?\d+)\s*<\/octave>/);
        if (!p) continue;
        const midi = 12 * (Number(p[3]) + 1) + STEP[p[1]] + Math.round(Number(p[2] || 0));
        if (midi < 21 || midi > 108) problems.push(`battuta ${n}: nota fuori dal pianoforte (MIDI ${midi})`);
        if (!chord) info.notes++;
      }
      for (const m of body.matchAll(/<forward>[\s\S]*?<\/forward>/g)) {
        const f = m[0], tag = (name) => (f.match(new RegExp(`<${name}>\\s*([^<]*?)\\s*</${name}>`)) || [])[1], key = `${tag('staff') || 1}:${tag('voice') || '1'}`;
        if (sums[key] !== undefined) sums[key] += Number(tag('duration')) || 0;
      }
      const keys = Object.keys(sums);
      if (!keys.length) problems.push(`battuta ${n}: vuota (nessuna nota né pausa)`);
      keys.forEach((k) => {
        const st = k.split(':')[0];
        if (Math.abs(sums[k] - barLen) > 1e-9) {
          const q = (x) => Math.round((x / divisions) * 1000) / 1000;
          problems.push(`battuta ${n} (rigo ${st}): dura ${q(sums[k])} invece di ${q(barLen)} quarti` + (i === 0 && sums[k] < barLen ? ' (l\'anacrusi non è supportata: la prima battuta deve essere completa, anche con pause)' : ''));
        }
      });
    }
    if (unpitched) problems.push('Ci sono note senza altezza (percussioni): non sono supportate.');
    info.staves = Math.max(declared ? Number(declared[1]) : 1, usedStaff);
    if (info.staves > 2) problems.push(`Il file ha più di due righi (${info.staves}): ne servono uno o due.`);
    if (!info.notes && !problems.length) problems.push('Non c\'è nessuna nota da suonare (solo pause).');
    info.finalBar = /<bar-style>\s*light-heavy\s*<\/bar-style>/.test(measures[measures.length - 1][2]);
    return done();
  }

  // Anacrusi: se la prima battuta è più corta delle altre, ogni rigo/voce riceve all'inizio una pausa che la completa; se l'ultima battuta la completa
  // (anacrusi + ultima = una battuta, come nei brani scritti correttamente) riceve in fondo la pausa che manca. Le battute si rinumerano da 1 (MuseScore numera 0 la prima).
  // Ritorna { xml, pickup }: pickup = quarti dell'anacrusi originale, 0 e xml identico se non c'è (o la struttura non torna: lo dirà checkMusicXml).
  function padPickup(source) {
    const src = String(source == null ? '' : source), none = { xml: src, pickup: 0 };
    const xml = src.replace(/<!--[\s\S]*?-->/g, '');
    const parts = [...xml.matchAll(/<part\s[^>]*>([\s\S]*?)<\/part>/g)];
    if (parts.length !== 1) return none;
    const partBase = parts[0].index + parts[0][0].indexOf('>') + 1, partBody = parts[0][1];
    const measures = [...partBody.matchAll(/<measure(\s[^>]*)?>([\s\S]*?)<\/measure>/g)];
    if (measures.length < 2) return none;
    const tag = (t, name) => (t.match(new RegExp(`<${name}>\\s*([^<]*?)\\s*</${name}>`)) || [])[1];
    const tm = measures[0][2].match(/<time(?:\s[^>]*)?>\s*<beats>\s*(\d+)\s*<\/beats>\s*<beat-type>\s*(\d+)\s*<\/beat-type>/);
    if (!tm || !Number(tm[1]) || !Number(tm[2])) return none;
    const divAt = (i) => { let d = null; for (let k = 0; k <= i; k++) { const m = measures[k][2].match(/<divisions>\s*([\d.]+)\s*<\/divisions>/); if (m && Number(m[1]) > 0) d = Number(m[1]); } return d; };
    // sequenze di una battuta: ogni <backup> ne apre una nuova; start/end = dove inserire le pause, sum = durata, backups = posizione e durata dei <backup>
    const sequences = (body) => {
      const seqs = [], backups = [];
      let cur = null;
      const open = () => { cur = { start: -1, end: -1, sum: 0, staff: null, voice: null, notes: 0 }; };
      open();
      for (const m of body.matchAll(/<(note|backup|forward)(?:\s[^>]*)?>[\s\S]*?<\/\1>/g)) {
        const t = m[0], kind = m[1], at = m.index, to = m.index + t.length;
        if (kind === 'backup') {
          if (cur.start >= 0) seqs.push(cur);
          open();
          const d = t.match(/<duration>\s*([\d.]+)\s*<\/duration>/);
          backups.push({ at, to, dur: d ? Number(d[1]) : NaN });
          continue;
        }
        if (cur.start < 0) cur.start = at;
        cur.end = to;
        if (kind === 'note') {
          if (cur.notes === 0) { cur.staff = tag(t, 'staff') || null; cur.voice = tag(t, 'voice') || null; }
          cur.notes++;
          if (!/<chord\s*\/>/.test(t) && !/<grace\b/.test(t)) cur.sum += Number(tag(t, 'duration')) || 0;
        } else cur.sum += Number(tag(t, 'duration')) || 0;
      }
      if (cur.start >= 0) seqs.push(cur);
      return { seqs, backups };
    };
    const same = (a, b) => Math.abs(a - b) < 1e-9;
    const first = sequences(measures[0][2]), lastIdx = measures.length - 1, last = sequences(measures[lastIdx][2]);
    const div0 = divAt(0), barLen = div0 ? (div0 * 4 * Number(tm[1])) / Number(tm[2]) : 0;
    if (!barLen || !first.seqs.length || first.seqs.some((q) => !q.notes) || !first.seqs.every((q) => same(q.sum, first.seqs[0].sum))) return none;
    const head = first.seqs[0].sum;
    if (!(head > 1e-9) || head >= barLen - 1e-9) return none;
    const edits = [];
    const rest = (q, dur) => `<note><rest/><duration>${dur}</duration>${q.voice ? `<voice>${q.voice}</voice>` : ''}${q.staff ? `<staff>${q.staff}</staff>` : ''}</note>`;
    const pad = (m, seqInfo, front, back) => {
      const base = partBase + m.index + m[0].indexOf('>') + 1;
      seqInfo.seqs.forEach((q) => {
        if (front > 0) edits.push({ at: base + q.start, text: rest(q, front) });
        if (back > 0) edits.push({ at: base + q.end, text: rest(q, back) });
      });
      seqInfo.backups.forEach((b) => {
        if (!Number.isFinite(b.dur)) return;
        edits.push({ at: base + b.at, to: base + b.to, text: m[2].slice(b.at, b.to).replace(/<duration>\s*[\d.]+\s*<\/duration>/, `<duration>${b.dur + front + back}</duration>`) });
      });
    };
    pad(measures[0], first, barLen - head, 0);
    const divLast = divAt(lastIdx), lastLen = last.seqs.length && last.seqs.every((q) => q.notes) && last.seqs.every((q) => same(q.sum, last.seqs[0].sum)) && divLast ? last.seqs[0].sum : 0;
    const lastBar = divLast ? (divLast * 4 * Number(tm[1])) / Number(tm[2]) : 0;
    if (lastLen > 1e-9 && lastLen < lastBar - 1e-9 && same(head / div0 + lastLen / divLast, barLen / div0)) pad(measures[lastIdx], last, 0, lastBar - lastLen);
    edits.sort((a, b) => b.at - a.at || (b.to !== undefined) - (a.to !== undefined)); // dalla fine all'inizio; a pari posizione prima la sostituzione del <backup>, poi la pausa inserita davanti
    let out = xml;
    edits.forEach((e) => { out = out.slice(0, e.at) + e.text + out.slice(e.to === undefined ? e.at : e.to); });
    let n = 0;
    out = out.replace(/<measure(\s[^>]*)?>/g, (m, attrs) => `<measure${(attrs || '').replace(/\s+implicit="[^"]*"/, '').replace(/\snumber="[^"]*"/, '') } number="${++n}">`);
    return { xml: out, pickup: Math.round((head / div0) * 1000) / 1000 };
  }

  // I MusicXML di MuseScore e altri hanno un DOCTYPE standard (PUBLIC/SYSTEM, senza sottoinsieme interno): si toglie. Ogni altro DOCTYPE o ENTITY resta e dà un problema
  // (entità esterne o ricorsive = attacchi XXE/«billion laughs»): il server rifiuta comunque ogni file che contenga <!DOCTYPE o <!ENTITY.
  function stripDoctype(source) {
    const xml = String(source == null ? '' : source), out = xml.replace(/<!DOCTYPE\s+[^[>]*>/i, '');
    if (/<!DOCTYPE|<!ENTITY/i.test(out)) return { xml, problem: 'Il file contiene dichiarazioni DOCTYPE/ENTITY non ammesse (potrebbero leggere altri file o appesantire la lettura): esportalo di nuovo da MuseScore.' };
    return { xml: out, problem: null };
  }

  // Nome dello spartito: è la chiave di record, statistiche e impostazioni, quindi unico tra interni e importati (senza distinguere maiuscole e spazi in più).
  const SCORE_NAME_MAX = 80, SCORE_BPM_MIN = 40, SCORE_BPM_MAX = 160;
  const cleanScoreName = (s) => (typeof s === 'string' ? s.replace(/[\u0000-\u001f\u007f\s]+/g, ' ').trim() : '');
  function scoreNameProblem(name, existing) {
    const c = cleanScoreName(name);
    if (!c) return 'Scrivi un nome per lo spartito.';
    if (c.length > SCORE_NAME_MAX) return `Il nome è troppo lungo: al massimo ${SCORE_NAME_MAX} caratteri.`;
    if (!/[\p{L}\p{N}]/u.test(c)) return 'Il nome deve contenere almeno una lettera o un numero.';
    const key = c.toLocaleLowerCase('it');
    if ((existing || []).some((e) => cleanScoreName(e).toLocaleLowerCase('it') === key)) return `Esiste già uno spartito chiamato «${c}»: scegli un nome diverso.`;
    return null;
  }
  // Nome proposto: il titolo del file, altrimenti il nome del file senza estensione.
  function suggestScoreName(title, filename) {
    let t = cleanScoreName(title);
    if (!t) t = cleanScoreName(String(filename || '').replace(/^.*[\\/]/, '').replace(/\.(musicxml|xml|mxl)$/i, '').replace(/[_-]+/g, ' '));
    return t ? t.slice(0, SCORE_NAME_MAX).trim() : 'Spartito importato';
  }
  // Primo nome libero: base, poi «base (2)», «base (3)»...
  function uniqueScoreName(base, existing) {
    const taken = new Set((existing || []).map((e) => cleanScoreName(e).toLocaleLowerCase('it')));
    if (!taken.has(base.toLocaleLowerCase('it'))) return base;
    for (let n = 2; ; n++) {
      const suffix = ` (${n})`, cand = base.slice(0, SCORE_NAME_MAX - suffix.length).trim() + suffix;
      if (!taken.has(cand.toLocaleLowerCase('it'))) return cand;
    }
  }
  // BPM di partenza: intero tra SCORE_BPM_MIN e SCORE_BPM_MAX (i limiti del campo BPM); senza valore valido, fallback (80).
  function cleanScoreBpm(v, fallback = 80) {
    let n = typeof v === 'string' ? (v.trim() === '' ? NaN : Number(v)) : v;
    if (typeof n !== 'number' || !Number.isFinite(n)) n = fallback;
    return Math.min(SCORE_BPM_MAX, Math.max(SCORE_BPM_MIN, Math.round(n)));
  }

  // .mxl = zip con META-INF/container.xml che indica il file MusicXML. Qui solo l'elenco dei file (la decompressione la fa la pagina con DecompressionStream).
  // Ritorna [{ name, method (0 = memorizzato, 8 = deflate), compressedSize, size, dataStart }]; lancia Error con una frase leggibile se l'archivio non è valido.
  function zipEntries(input) {
    const b = input instanceof Uint8Array ? input : new Uint8Array(input), bad = (why) => new Error(`File zip non valido (${why}).`);
    const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
    let e = -1;
    for (let i = b.length - 22; i >= Math.max(0, b.length - 22 - 65535); i--) if (dv.getUint32(i, true) === 0x06054b50) { e = i; break; }
    if (e < 0) throw bad('manca la fine dell\'archivio');
    const count = dv.getUint16(e + 10, true), cdOff = dv.getUint32(e + 16, true);
    if (count === 0xffff || cdOff === 0xffffffff) throw new Error('File zip64 non supportato.');
    const entries = [];
    let p = cdOff;
    for (let k = 0; k < count; k++) {
      if (p + 46 > b.length || dv.getUint32(p, true) !== 0x02014b50) throw bad('elenco dei file rovinato');
      const flags = dv.getUint16(p + 8, true), method = dv.getUint16(p + 10, true), compressedSize = dv.getUint32(p + 20, true), size = dv.getUint32(p + 24, true);
      const nl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true), lo = dv.getUint32(p + 42, true);
      if (flags & 1) throw new Error('Il file zip è cifrato: non posso leggerlo.');
      if (compressedSize === 0xffffffff || size === 0xffffffff) throw new Error('File zip64 non supportato.');
      if (p + 46 + nl > b.length || lo + 30 > b.length || dv.getUint32(lo, true) !== 0x04034b50) throw bad('file mancante o archivio troncato');
      const dataStart = lo + 30 + dv.getUint16(lo + 26, true) + dv.getUint16(lo + 28, true);
      if (dataStart + compressedSize > b.length) throw bad('archivio troncato');
      entries.push({ name: new TextDecoder().decode(b.subarray(p + 46, p + 46 + nl)), method, compressedSize, size, dataStart });
      p += 46 + nl + xl + cl;
    }
    return entries;
  }
  // Percorso del MusicXML dentro l'.mxl, da META-INF/container.xml (null se non c'è); senza container, il primo .xml/.musicxml fuori da META-INF.
  function mxlRootPath(container) {
    const m = String(container || '').match(/<rootfile\b[^>]*\bfull-path\s*=\s*(?:"([^"]*)"|'([^']*)')/);
    return m ? xmlText(m[1] !== undefined ? m[1] : m[2]) || null : null;
  }
  const mxlFallback = (entries) => { const f = entries.find((e) => /\.(xml|musicxml)$/i.test(e.name) && !/^META-INF\//i.test(e.name)); return f ? f.name : null; };

  // Progressi: { version, records:{ "<modalità>|<spartito>": { percent, stars, bpm, at } }, history: [{ score, mode, percent, stars, bpm, at }], deleted: [id di prova] }.
  // Il record è la prova con la percentuale più alta per spartito e modalità (a parità, la più vecchia); lo storico tiene le ultime HISTORY_MAX prove. Le funzioni non modificano i dati che ricevono.
  // deleted = «lapidi» delle prove cancellate (runId): l'unione dei progressi di due macchine è per somma, quindi senza lapide una prova tolta su una macchina tornerebbe dall'altra.
  //TODO: le lapidi più vecchie di DELETED_MAX cancellazioni si perdono: una macchina ferma da molto, con la prova ancora nello storico, potrebbe riportarla indietro
  const HISTORY_MAX = 1000, DELETED_MAX = 5000;
  const emptyProgress = () => ({ version: 1, records: {}, history: [], deleted: [] });
  const recordKey = (name, mode) => `${mode}|${name}`;

  const okMode = (m) => m === 'wait' || m === 'timed';
  const okPercent = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100;
  const okStars = (v) => Number.isInteger(v) && v >= 0 && v <= 3;
  const okAt = (v) => typeof v === 'string' && v.length <= 40 && !Number.isNaN(Date.parse(v));
  const cleanBpm = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 20 && v <= 300 ? v : null);
  const cleanRecord = (r) => (r && typeof r === 'object' && okPercent(r.percent) && okStars(r.stars) && okAt(r.at) ? { percent: r.percent, stars: r.stars, bpm: cleanBpm(r.bpm), at: r.at } : null);
  const cleanRun = (h) => (h && typeof h === 'object' && typeof h.score === 'string' && h.score && h.score.length <= 200 && okMode(h.mode) && cleanRecord(h) ? { score: h.score, mode: h.mode, ...cleanRecord(h) } : null);

  // Dettaglio di ogni prova (archivio a parte dai progressi: IndexedDB nel browser, tabella runs del DB SQLite sul server): come è andata ogni nota, ogni tasto premuto/rilasciato, le impostazioni e le righe del registro.
  // { score, mode, percent, stars, bpm, at, fromBeat, beatsPerBar, settings, notes: [{ i, beat, midis, status, offsetMs, wrong }], events: [{ t, kind, midi, src, type, index?, offsetMs? }], log: [riga] }
  // t degli eventi in ms: a tempo dal «Via!» (negativo durante la conta), in «aspetta» dalla partenza. Le note non valide invalidano tutta la prova; eventi, impostazioni e righe di registro rotti si scartano uno a uno.
  const RUN_MAX = { notes: 500, events: 2000, log: 300, line: 200 };
  const NOTE_STATUS = ['ok', 'early', 'late', 'short', 'missed', 'pending'];
  const isInt = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
  const isNum = (v, lo, hi) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
  const okMidi = (v) => isInt(v, 0, 127);
  function cleanNote(n) {
    if (!n || typeof n !== 'object' || !isInt(n.i, 0, 9999) || !isNum(n.beat, 0, 100000) || !NOTE_STATUS.includes(n.status)) return null;
    if (!Array.isArray(n.midis) || !n.midis.length || n.midis.length > 12 || !n.midis.every(okMidi)) return null;
    if (n.offsetMs !== null && !isNum(n.offsetMs, -1e6, 1e6)) return null;
    return { i: n.i, beat: n.beat, midis: n.midis.slice(), status: n.status, offsetMs: n.offsetMs, wrong: Array.isArray(n.wrong) ? n.wrong.filter(okMidi).slice(0, 200) : [] };
  }
  function cleanEvent(e) {
    if (!e || typeof e !== 'object' || !isNum(e.t, -1e7, 1e7) || (e.kind !== 'on' && e.kind !== 'off') || !okMidi(e.midi)) return null;
    if ((e.src !== 'MIDI' && e.src !== 'Tastiera') || typeof e.type !== 'string' || !e.type || e.type.length > 24) return null;
    const out = { t: e.t, kind: e.kind, midi: e.midi, src: e.src, type: e.type };
    if (isInt(e.index, 0, 9999)) out.index = e.index;
    if (isNum(e.offsetMs, -1e6, 1e6)) out.offsetMs = e.offsetMs;
    return out;
  }
  function cleanSettings(s) {
    const out = {};
    if (!s || typeof s !== 'object') return out;
    if (isNum(s.tolMs, 0, 5000)) out.tolMs = s.tolMs;
    if (isNum(s.calibMs, -2000, 2000)) out.calibMs = s.calibMs;
    if (isNum(s.outLatMs, 0, 5000)) out.outLatMs = s.outLatMs;
    if (isInt(s.countBeats, 1, 8)) out.countBeats = s.countBeats;
    if (typeof s.metro === 'boolean') out.metro = s.metro;
    if (typeof s.sound === 'boolean') out.sound = s.sound;
    return out;
  }
  function cleanRunDetail(l) {
    const run = cleanRun(l);
    if (!run || !isNum(l.fromBeat, 0, 100000) || !isInt(l.beatsPerBar, 1, 16)) return null;
    if (!Array.isArray(l.notes) || !l.notes.length || l.notes.length > RUN_MAX.notes) return null;
    const notes = l.notes.map(cleanNote);
    if (notes.includes(null)) return null;
    const events = (Array.isArray(l.events) ? l.events : []).map(cleanEvent).filter(Boolean).slice(0, RUN_MAX.events);
    const log = (Array.isArray(l.log) ? l.log : []).filter((x) => typeof x === 'string').map((x) => x.slice(0, RUN_MAX.line)).slice(-RUN_MAX.log);
    return { ...run, fromBeat: l.fromBeat, beatsPerBar: l.beatsPerBar, settings: cleanSettings(l.settings), notes, events, log };
  }

  // Identificativo di una prova: millisecondi della data, modalità e un hash (FNV-1a) del nome dello spartito. Con la stessa lunghezza si ordina per data anche come testo; è la chiave della prova nell'archivio del browser e nel DB del server.
  const RUN_ID_RE = /^\d{10,14}-(wait|timed)-[0-9a-f]{8}$/;
  const isRunId = (v) => typeof v === 'string' && RUN_ID_RE.test(v);
  function runId(run) {
    let h = 0x811c9dc5;
    for (let i = 0; i < run.score.length; i++) h = Math.imul(h ^ run.score.charCodeAt(i), 0x01000193) >>> 0;
    return `${Date.parse(run.at)}-${run.mode}-${h.toString(16).padStart(8, '0')}`;
  }

  // Riepilogo di una prova per l'elenco e le statistiche, senza tasti, registro e impostazioni (che pesano molto di più): la prova validata e il suo id. null se la prova non è valida.
  function runDigest(run) {
    const l = cleanRunDetail(run);
    if (!l) return null;
    return { id: runId(l), score: l.score, mode: l.mode, percent: l.percent, stars: l.stars, bpm: l.bpm, at: l.at, fromBeat: l.fromBeat, beatsPerBar: l.beatsPerBar, notes: l.notes };
  }

  // Le note giocate di una sessione, per salvarle in progress.last (le saltate, prima di fromBeat, non ci sono; i = indice vero del bersaglio).
  function runNotes(session) {
    const out = [];
    session.results.forEach((r, i) => {
      if (r.status === 'skipped') return;
      const t = session.targets[i];
      out.push({ i, beat: t.beat, midis: t.midis.slice(), status: r.status, offsetMs: r.offsetMs === null ? null : Math.round(r.offsetMs * 10) / 10, wrong: r.wrong.slice() });
    });
    return out;
  }

  const histKey = (h) => `${h.at}|${h.mode}|${h.score}`;

  // Tiene solo ciò che è valido (voci rotte scartate una a una), qualunque cosa arrivi: dal server, dalla memoria locale o da un file modificato a mano.
  function sanitizeProgress(raw) {
    const out = emptyProgress();
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || raw.version !== 1) return out;
    if (raw.records && typeof raw.records === 'object' && !Array.isArray(raw.records)) {
      for (const k of Object.keys(raw.records).sort()) {
        const m = /^(wait|timed)\|(.+)$/.exec(k), r = cleanRecord(raw.records[k]);
        if (m && k.length <= 250 && r) out.records[k] = r;
      }
    }
    if (Array.isArray(raw.history)) out.history = raw.history.map(cleanRun).filter(Boolean).slice(-HISTORY_MAX);
    if (Array.isArray(raw.deleted)) out.deleted = [...new Set(raw.deleted.filter(isRunId))].sort().slice(-DELETED_MAX);
    return out;
  }

  // Tra due record dello stesso spartito e modalità: la percentuale più alta; a parità la più vecchia (e, se identica anche quella, l'ordine del testo), così l'unione non dipende dall'ordine.
  function betterRecord(a, b) {
    if (a.percent !== b.percent) return a.percent > b.percent ? a : b;
    if (a.at !== b.at) return a.at < b.at ? a : b;
    return JSON.stringify(a) <= JSON.stringify(b) ? a : b;
  }

  // Unione per somma di record, storico e lapidi; poi le prove con la lapide escono dallo storico e un record che veniva da una di esse si ricalcola dallo storico rimasto (nessuno storico = nessun record).
  function mergeProgress(a, b) {
    const A = sanitizeProgress(a), B = sanitizeProgress(b), out = emptyProgress();
    out.deleted = [...new Set([...A.deleted, ...B.deleted])].sort().slice(-DELETED_MAX);
    const gone = new Set(out.deleted);
    for (const k of [...new Set([...Object.keys(A.records), ...Object.keys(B.records)])].sort()) {
      out.records[k] = A.records[k] && B.records[k] ? betterRecord(A.records[k], B.records[k]) : A.records[k] || B.records[k];
    }
    const seen = new Map();
    for (const h of [...A.history, ...B.history]) if (!gone.has(runId(h)) && !seen.has(histKey(h))) seen.set(histKey(h), h);
    out.history = [...seen.values()].sort((x, y) => (histKey(x) < histKey(y) ? -1 : 1)).slice(-HISTORY_MAX);
    for (const k of Object.keys(out.records)) {
      const [, mode, score] = /^(wait|timed)\|(.+)$/.exec(k);
      if (!gone.has(runId({ score, mode, at: out.records[k].at }))) continue;
      const left = out.history.filter((h) => h.mode === mode && h.score === score).map(cleanRecord);
      if (left.length) out.records[k] = left.reduce(betterRecord); else delete out.records[k];
    }
    return out;
  }

  // Toglie una prova (id = runId) da storico e record e ne lascia la lapide. Un id mai visto lascia solo la lapide (es. prova parziale, che non entra nei progressi).
  function removeRun(progress, id) {
    if (!isRunId(id)) throw new Error('id prova non valido: ' + id);
    return mergeProgress(progress, { version: 1, deleted: [id] });
  }

  const sameProgress = (a, b) => JSON.stringify(mergeProgress(a, emptyProgress())) === JSON.stringify(mergeProgress(b, emptyProgress()));

  // Registra una prova: { score, mode, percent, stars, bpm, at }. kind: 'first' (primo risultato), 'record' (migliora il precedente), 'none'; previous = record prima di questa prova.
  function addRun(progress, run) {
    const p = sanitizeProgress(progress), key = recordKey(run.score, run.mode);
    const rec = cleanRecord(run), h = cleanRun(run);
    if (!rec || !h) throw new Error('Prova non valida: ' + JSON.stringify(run));
    const previous = p.records[key] || null;
    const kind = !previous ? 'first' : rec.percent > previous.percent ? 'record' : 'none';
    const next = { version: 1, records: { ...p.records }, history: [...p.history, h].slice(-HISTORY_MAX), deleted: p.deleted };
    if (kind !== 'none') next.records[key] = rec;
    return { progress: next, kind, previous };
  }

  // Statistiche per nota dal dettaglio di tutte le prove (runs = prove già validate da cleanRunDetail, in qualunque ordine) di uno spartito e, se dato, di una modalità.
  // Una nota è «sbagliata» in una prova se non è 'ok' o se hai premuto note sbagliate prima di quella giusta. Una nota è identificata da battito e altezze, non dall'indice.
  // Per nota: prove, errori, tasso, tipi, scarto medio, note suonate al suo posto (confusions) e andamento (ultime RECENT_RUNS prove contro le precedenti, con almeno TREND_MIN per parte, ±TREND_DELTA).
  // Totali: kinds (missed, late, early, short, wrong = tasti sbagliati), common = il tipo più frequente (a pari merito l'ordine di ERROR_KINDS), pairs = scambi nota attesa → suonata (solo note singole), bars = battute dalla più sbagliata.
  const ERROR_KINDS = ['missed', 'late', 'early', 'short', 'wrong'];
  const RECENT_RUNS = 5, TREND_MIN = 3, TREND_DELTA = 0.2;
  // Lo stesso calcolo una prova alla volta: add(prova) in ordine di data (dalla più vecchia), result() quando si vuole (anche tra un add e l'altro). Non tiene le prove: per nota solo contatori e le ultime RECENT_RUNS prove,
  // così con migliaia di prove la memoria resta quella delle note. Le prove di altri spartiti o modalità e quelle senza note sono ignorate.
  function noteStatsAcc(score, mode) {
    let nRuns = 0;
    const kinds = { missed: 0, late: 0, early: 0, short: 0, wrong: 0 };
    const byKey = new Map(), pairs = new Map(), bars = new Map();
    function add(run) {
      if (!run || run.score !== score || (mode && run.mode !== mode) || !Array.isArray(run.notes)) return;
      nRuns++;
      for (const n of run.notes) {
        if (n.status === 'pending') continue;
        const key = `${n.beat}|${n.midis.join('+')}`;
        let a = byKey.get(key);
        if (!a) byKey.set(key, a = { key, beat: n.beat, midis: n.midis.slice(), runs: 0, errors: 0, counts: { ok: 0, early: 0, late: 0, short: 0, missed: 0 }, wrong: 0, offSum: 0, offN: 0, conf: new Map(), recent: [], beforeSum: 0, beforeN: 0 });
        const bad = n.status !== 'ok' || n.wrong.length > 0;
        a.runs++; a.errors += bad ? 1 : 0; a.counts[n.status]++; a.wrong += n.wrong.length;
        a.recent.push(bad ? 1 : 0);
        if (a.recent.length > RECENT_RUNS) { a.beforeSum += a.recent.shift(); a.beforeN++; }
        if (n.offsetMs !== null) { a.offSum += n.offsetMs; a.offN++; }
        if (n.status !== 'ok') kinds[n.status]++;
        kinds.wrong += n.wrong.length;
        for (const w of n.wrong) {
          a.conf.set(w, (a.conf.get(w) || 0) + 1);
          if (n.midis.length === 1) { const pk = `${n.midis[0]}>${w}`; pairs.set(pk, (pairs.get(pk) || 0) + 1); }
        }
        const bar = Math.floor(n.beat / run.beatsPerBar) + 1;
        const b = bars.get(bar) || { bar, attempts: 0, errors: 0 };
        b.attempts++; b.errors += bad ? 1 : 0;
        bars.set(bar, b);
      }
    }
    function result() {
      const mean = (xs) => xs.reduce((x, y) => x + y, 0) / xs.length;
      const notes = [...byKey.values()].map((a) => {
        let trend = null;
        if (a.recent.length >= TREND_MIN && a.beforeN >= TREND_MIN) {
          const d = mean(a.recent) - a.beforeSum / a.beforeN;
          trend = d <= -TREND_DELTA ? 'better' : d >= TREND_DELTA ? 'worse' : 'same';
        }
        return {
          key: a.key, beat: a.beat, midis: a.midis.slice(), runs: a.runs, errors: a.errors, rate: a.errors / a.runs, counts: { ...a.counts }, wrong: a.wrong,
          meanOffsetMs: a.offN ? a.offSum / a.offN : null,
          confusions: [...a.conf].map(([midi, count]) => ({ midi, count })).sort((x, y) => y.count - x.count || x.midi - y.midi), trend,
        };
      }).sort((x, y) => y.rate - x.rate || y.errors - x.errors || x.beat - y.beat);
      const top = ERROR_KINDS.reduce((best, k) => (kinds[k] > (best ? kinds[best] : 0) ? k : best), null);
      return {
        runs: nRuns, notes, kinds: { ...kinds }, common: top,
        pairs: [...pairs].map(([k, count]) => { const [e, p] = k.split('>').map(Number); return { expected: e, played: p, count }; }).sort((x, y) => y.count - x.count || x.expected - y.expected || x.played - y.played),
        bars: [...bars.values()].map((b) => ({ ...b, rate: b.errors / b.attempts })).sort((x, y) => y.rate - x.rate || x.bar - y.bar),
      };
    }
    return { add, result };
  }

  function noteStats(runs, score, mode) {
    const acc = noteStatsAcc(score, mode);
    runs.filter((r) => r && r.score === score && (!mode || r.mode === mode) && Array.isArray(r.notes)).sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0)).forEach(acc.add);
    return acc.result();
  }

  // Massimo di stelle di uno spartito tra le modalità; null se non l'hai mai provato.
  function bestStars(progress, name) {
    const rs = ['wait', 'timed'].map((m) => progress.records[recordKey(name, m)]).filter(Boolean);
    return rs.length ? Math.max(...rs.map((r) => r.stars)) : null;
  }

  // Statistiche dallo storico (history di progress). I giorni e la settimana sono in ora locale (le date dello storico sono ISO in UTC); le prove con data futura non contano.
  const WEEK_GOAL = { minPercent: 85, runs: 5 };
  const pad2 = (n) => String(n).padStart(2, '0');
  const dayKey = (iso) => { const d = new Date(iso); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; };

  // Le prove di uno spartito in ordine di data (ultime `last`, di default tutte), per il grafico.
  function seriesFor(history, score, last = Infinity) {
    return history.filter((h) => h.score === score).sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0)).slice(-last);
  }

  // Quante prove della serie hanno 1, 2, 3 stelle ([n1, n2, n3]); le prove senza stelle e i valori non validi non contano.
  function starCounts(series) {
    const c = [0, 0, 0];
    series.forEach((r) => { if (r.stars === 1 || r.stars === 2 || r.stars === 3) c[r.stars - 1]++; });
    return c;
  }

  // Tratti del grafico: la serie (già in ordine di data) divisa per giorno, settimana (da lunedì) o mese, in ora locale. L'unità è la più fine che dà al massimo
  // CHART_MAX_DAYS giorni, altrimenti CHART_MAX_WEEKS settimane, altrimenti mesi. Ogni tratto: { key, from, to (indici inclusi), at (data della prima prova) }.
  const CHART_MAX_DAYS = 7, CHART_MAX_WEEKS = 8;
  function chartSpans(series) {
    const keyOf = {
      day: (iso) => dayKey(iso),
      week: (iso) => dayKey(weekStart(new Date(iso)).toISOString()),
      month: (iso) => dayKey(iso).slice(0, 7),
    };
    const split = (unit) => {
      const spans = [];
      series.forEach((r, i) => {
        const key = keyOf[unit](r.at), last = spans[spans.length - 1];
        if (last && last.key === key) last.to = i; else spans.push({ key, from: i, to: i, at: r.at });
      });
      return spans;
    };
    const days = split('day');
    if (days.length <= CHART_MAX_DAYS) return { unit: 'day', spans: days };
    const weeks = split('week');
    if (weeks.length <= CHART_MAX_WEEKS) return { unit: 'week', spans: weeks };
    return { unit: 'month', spans: split('month') };
  }

  // Minimo dell'asse del grafico (percentuali): sotto il valore più basso, a multipli di 10 con almeno 5 punti di margine; altezza minima 20 punti, mai sotto 0. Senza valori: 0.
  function chartFloor(percents) {
    if (!percents.length) return 0;
    return Math.max(0, Math.min(80, Math.floor((Math.min(...percents) - 5) / 10) * 10));
  }

  // Giorni consecutivi con almeno una prova, fino a oggi; se oggi non hai ancora suonato la serie resta viva fino a ieri.
  function streak(history, now) {
    const days = new Set(history.filter((h) => Date.parse(h.at) <= now.getTime()).map((h) => dayKey(h.at)));
    const cur = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    if (!days.has(dayKey(cur))) cur.setDate(cur.getDate() - 1);
    let n = 0;
    while (days.has(dayKey(cur))) { n++; cur.setDate(cur.getDate() - 1); }
    return n;
  }

  // Lunedì 00:00 (ora locale) della settimana di `now`.
  function weekStart(now) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    return d;
  }

  // Obiettivo della settimana: WEEK_GOAL.runs prove con almeno WEEK_GOAL.minPercent %. runs = tutte le prove della settimana, good = quelle sopra soglia.
  //TODO: obiettivo fisso (5 prove sopra l'85%), non modificabile dall'utente
  function weekGoal(history, now) {
    const from = weekStart(now).getTime(), to = now.getTime();
    const mine = history.filter((h) => { const t = Date.parse(h.at); return t >= from && t <= to; });
    const good = mine.filter((h) => h.percent >= WEEK_GOAL.minPercent).length;
    return { runs: mine.length, good, target: WEEK_GOAL.runs, minPercent: WEEK_GOAL.minPercent, done: good >= WEEK_GOAL.runs };
  }

  // Impostazioni salvate nel browser (testo JSON): si tiene solo ciò che è valido e nei limiti, il resto si scarta.
  function sanitizeSettings(raw) {
    let o;
    try { o = JSON.parse(raw); } catch (e) { return {}; }
    if (!o || typeof o !== 'object' || Array.isArray(o)) return {};
    const out = {};
    const inRange = (v, lo, hi) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
    if (typeof o.exercise === 'string' && o.exercise) out.exercise = o.exercise;
    if (o.mode === 'wait' || o.mode === 'timed') out.mode = o.mode;
    if (inRange(o.bpm, 40, 160)) out.bpm = o.bpm;
    if (inRange(o.tol, 30, 250)) out.tol = o.tol;
    if (inRange(o.calib, -1000, 1000)) out.calib = o.calib;
    if (inRange(o.count, 1, 8) && Number.isInteger(o.count)) out.count = o.count;
    if (['none', 'all', 'right', 'left'].includes(o.plays)) out.plays = o.plays;
    ['metro', 'sound', 'guide'].forEach((k) => { if (typeof o[k] === 'boolean') out[k] = o[k]; });
    if (KEYBOARD_SIZES.includes(o.keys)) out.keys = o.keys;
    if (typeof o.topic === 'string' && o.topic && o.topic.length <= 40) out.topic = o.topic;
    if (o.tab === 'pratica' || o.tab === 'teoria' || o.tab === 'guida') out.tab = o.tab;
    // intervallo di battute (da 1), «Ripeti» con il suo respiro in battiti e la modalità informazioni; la fine prima dell'inizio si scarta
    if (isInt(o.fromBar, 1, 999)) out.fromBar = o.fromBar;
    if (isInt(o.toBar, 1, 999) && !(out.fromBar !== undefined && o.toBar < out.fromBar)) out.toBar = o.toBar;
    if (isInt(o.loopGap, 0, 4)) out.loopGap = o.loopGap;
    ['loop', 'info'].forEach((k) => { if (typeof o[k] === 'boolean') out[k] = o[k]; });
    if (o.open && typeof o.open === 'object' && !Array.isArray(o.open)) {
      out.open = {};
      Object.keys(o.open).forEach((k) => { if (typeof o.open[k] === 'boolean') out.open[k] = o.open[k]; });
    }
    return out;
  }

  // ---------- «Più informazioni» sullo spartito: cosa dire di una nota, un accordo, una battuta, un simbolo (tutto testo in italiano, nessun accesso a DOM o OSMD).
  // Le ottave seguono la notazione scientifica (C4 = Do centrale = MIDI 60); i nomi delle note seguono la tonalità del brano (ctx.fifths, ctx.mode: noteNameIn) e quelli degli accordi la sezione Accordi (spellChord).
  const mod12 = (x) => ((x % 12) + 12) % 12;
  const close = (a, b) => Math.abs(a - b) < 1e-9;
  const FRAC = { 0.25: '¼', 0.5: '½', 0.75: '¾' };
  // «3½», «¼», «2» o «0,33»: un numero di battiti o di battito nella battuta, con le frazioni più comuni.
  function fracText(x) {
    const whole = Math.floor(x + 1e-9), f = x - whole, sym = Object.keys(FRAC).find((k) => close(Number(k), f));
    if (close(f, 0)) return String(whole);
    if (sym) return (whole ? String(whole) : '') + FRAC[sym];
    return x.toFixed(2).replace('.', ',');
  }
  // «1 battito», «2 battiti», «½ battito», «¼ di battito», «1½ battiti».
  function beatsText(b) {
    const t = fracText(b);
    if (b < 1 && Object.keys(FRAC).some((k) => close(Number(k), b))) return b === 0.5 ? t + ' battito' : t + ' di battito';
    return t + (b === 1 ? ' battito' : ' battiti');
  }
  // Figura e punti di una durata in battiti (semiminime): { figure: 'croma' | null, dots: 0-2, text, beats }; durate che non sono una figura sola (terzine, note legate) non hanno figura.
  function durationName(beats) {
    for (const d of DURATIONS) {
      if (close(beats, d.beats)) return { figure: d.nameIt, dots: 0, text: d.nameIt, beats };
      if (close(beats, d.beats * 1.5)) return { figure: d.nameIt, dots: 1, text: d.nameIt + ' puntata', beats };
      if (close(beats, d.beats * 1.75)) return { figure: d.nameIt, dots: 2, text: d.nameIt + ' con doppio punto', beats };
    }
    return { figure: null, dots: 0, text: beatsText(beats), beats };
  }
  // Battuta (da 1) e battito nella battuta (da 1, anche frazionario) di un battito assoluto; bars = battito di inizio di ciascuna battuta.
  function beatPosition(beat, bars) {
    let i = 0;
    bars.forEach((b, k) => { if (b <= beat + 1e-9) i = k; });
    const inBar = beat - (bars[i] || 0) + 1;
    return { bar: i + 1, beat: inBar, text: `battuta ${i + 1}, battito ${fracText(inBar)}` };
  }

  // Intervalli: nome dai semitoni (senza guardare come sono scritte le note: la quarta aumentata e la quinta diminuita sono lo stesso tritono).
  const INTERVAL_NAMES = ['unisono', 'seconda minore', 'seconda maggiore', 'terza minore', 'terza maggiore', 'quarta giusta', 'quarta aumentata (tritono)', 'quinta giusta', 'sesta minore', 'sesta maggiore', 'settima minore', 'settima maggiore', 'ottava giusta'];
  // semitones può essere negativo (discendente): { semitones (assoluti), direction, octaves (ottave intere oltre la prima), name, text }.
  function intervalInfo(semitones) {
    const s = Math.abs(semitones), direction = semitones === 0 ? 'unisono' : semitones > 0 ? 'ascendente' : 'discendente';
    let name, octaves = 0;
    if (s <= 12) name = INTERVAL_NAMES[s];
    else {
      octaves = Math.floor(s / 12);
      const r = s % 12;
      name = r === 0 ? `${octaves} ottave` : INTERVAL_NAMES[r] + (octaves === 1 ? " più un'ottava" : ` più ${octaves} ottave`);
    }
    return { semitones: s, direction, octaves, name, text: `${name} (${s} ${s === 1 ? 'semitono' : 'semitoni'})` };
  }

  // Tonalità dall'armatura: fifths = numero di diesis (positivo) o bemolli (negativo), da -7 a 7; mode 'major' (anche 'none' o assente) o 'minor' (scala minore naturale).
  const KEY_MAJOR = ['Do♭', 'Sol♭', 'Re♭', 'La♭', 'Mi♭', 'Si♭', 'Fa', 'Do', 'Sol', 'Re', 'La', 'Mi', 'Si', 'Fa♯', 'Do♯'];
  const KEY_MINOR = ['La♭', 'Mi♭', 'Si♭', 'Fa', 'Do', 'Sol', 'Re', 'La', 'Mi', 'Si', 'Fa♯', 'Do♯', 'Sol♯', 'Re♯', 'La♯'];
  const SHARP_ORDER = ['Fa', 'Do', 'Sol', 'Re', 'La', 'Mi', 'Si'], FLAT_ORDER = ['Si', 'Mi', 'La', 'Re', 'Sol', 'Do', 'Fa'];
  function scoreKeyInfo(fifths, mode) {
    if (!Number.isInteger(fifths) || fifths < -7 || fifths > 7) return null;
    const minor = mode === 'minor', majPc = mod12(fifths * 7), tonic = (minor ? KEY_MINOR : KEY_MAJOR)[fifths + 7];
    return {
      fifths, mode: minor ? 'minor' : 'major', tonic, tonicPc: minor ? mod12(majPc + 9) : majPc, name: tonic + (minor ? ' minore' : ' maggiore'),
      relative: (minor ? KEY_MAJOR : KEY_MINOR)[fifths + 7] + (minor ? ' maggiore' : ' minore'),
      kind: fifths > 0 ? 'diesis' : fifths < 0 ? 'bemolli' : null, accidentals: fifths > 0 ? SHARP_ORDER.slice(0, fifths) : fifths < 0 ? FLAT_ORDER.slice(0, -fifths) : [],
    };
  }
  const DEGREES_MAJOR = [0, 2, 4, 5, 7, 9, 11], DEGREES_MINOR = [0, 2, 3, 5, 7, 8, 10];
  const DEGREE_NAMES = ['tonica', 'sopratonica', 'mediante', 'sottodominante', 'dominante', 'sopradominante'], ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'];
  // Grado di una nota nella tonalità: { degree (1-7 o null), roman, name, inKey, text }; null se l'armatura non è nota.
  function scaleDegree(midi, fifths, mode) {
    const k = scoreKeyInfo(fifths, mode);
    if (!k) return null;
    const i = (k.mode === 'minor' ? DEGREES_MINOR : DEGREES_MAJOR).indexOf(mod12(midi - k.tonicPc));
    if (i < 0) return { degree: null, roman: null, name: null, inKey: false, text: `nota alterata: non fa parte della scala di ${k.name}` };
    const name = i === 6 ? (k.mode === 'minor' ? 'sottotonica' : 'sensibile') : DEGREE_NAMES[i];
    return { degree: i + 1, roman: ROMAN[i], name, inKey: true, text: `${ROMAN[i]} grado (${name}) di ${k.name}` };
  }

  // Le chiavi: nota di riferimento (MIDI) e riga su cui sta.
  const CLEFS = {
    G: { title: 'Chiave di violino (chiave di Sol)', ref: 67, line: 2, hand: 'destra' },
    F: { title: 'Chiave di basso (chiave di Fa)', ref: 53, line: 4, hand: 'sinistra' },
    C: { title: 'Chiave di Do', ref: 60, line: 3, hand: null },
  };
  const DYNAMIC_INFO = {
    ppp: ['pianississimo', 1, 'più piano ancora del pianissimo'], pp: ['pianissimo', 2, 'molto piano, quasi un sussurro'], p: ['piano', 3, 'piano, a bassa intensità'],
    mp: ['mezzopiano', 4, 'moderatamente piano'], mf: ['mezzoforte', 5, 'moderatamente forte'], f: ['forte', 6, 'forte, a voce alta'],
    ff: ['fortissimo', 7, 'molto forte'], fff: ['fortississimo', 8, 'il più forte possibile'],
    sf: ['sforzando', null, 'un attacco improvviso e più forte'], sfz: ['sforzando', null, 'un attacco improvviso e più forte'], fp: ['forte-piano', null, 'forte all\'attacco, subito piano'],
  };
  const ARTICULATIONS = {
    accent: ['accento', 'la nota si attacca con più forza delle vicine'], strongaccent: ['accento forte (marcato)', 'attacco molto più forte delle note vicine'],
    staccato: ['staccato', 'nota breve e staccata dalle altre: il tasto si lascia subito'], staccatissimo: ['staccatissimo', 'ancora più breve dello staccato'],
    tenuto: ['tenuto', 'la nota si tiene per tutto il suo valore'],
  };
  const dynamicInfo = (id) => { const d = DYNAMIC_INFO[String(id).toLowerCase()]; return d ? { id: String(id).toLowerCase(), name: d[0], level: d[1], text: `${d[0]}: ${d[2]}` } : null; };
  const articulationInfo = (id) => { const a = ARTICULATIONS[String(id).toLowerCase()]; return a ? { id: String(id).toLowerCase(), name: a[0], text: `${a[0]}: ${a[1]}` } : null; };

  // La dinamica in vigore a un battito: list = [{ at (battito), id }] in qualunque ordine; l'ultima con at <= beat, null se nessuna.
  function dynamicAt(list, beat) {
    let best = null;
    (list || []).forEach((d) => { if (d.at <= beat + 1e-9 && (best === null || d.at >= best.at)) best = d; });
    return best ? best.id : null;
  }

  const handOf = (t) => (t.part === 'bass' ? 'sinistra' : 'destra');
  const stripOctave = (n) => n.replace(/-?\d+$/, '');
  // Righe comuni a nota e accordo: durata, posizione e mano (con rigo e chiave se note).
  function commonRows(t, ctx) {
    const bars = ctx.barStarts || [0], pos = beatPosition(t.beat, bars), dur = durationName(t.beats), hand = handOf(t);
    const clef = ctx.clef && CLEFS[ctx.clef] ? ', ' + CLEFS[ctx.clef].title.replace(/ \(.*\)/, '').toLowerCase() : '';
    return {
      pos, dur, hand,
      rows: [
        ['Durata', `${dur.text}, ${beatsText(t.beats)}`],
        ['Posizione', pos.text + (ctx.beatsPerBar ? ` (${ctx.beatsPerBar} battiti per battuta)` : '')],
        ['Mano', `mano ${hand} (${t.staff >= 2 ? 'rigo basso' : 'rigo alto'}${clef})`],
      ],
    };
  }
  // Il tasto di una nota sulla tastiera da `keys` tasti: { keyPos, text } (testo vuoto senza numero di tasti).
  function keyText(midi, keys) {
    if (!keys) return { keyPos: null, text: '' };
    const keyPos = keyPosition(midi, keys), black = BLACK_PC.includes(midi % 12);
    if (!keyPos) { const L = keyboardLayout(keys); return { keyPos, text: `fuori dalla tastiera da ${keys} tasti (da ${noteName(L.low)} a ${noteName(L.high)}): scegline una più grande in Teoria` }; }
    return { keyPos, text: `tasto n. ${keyPos.index} da sinistra su ${keys} tasti (tasto ${black ? 'nero' : 'bianco'})` };
  }

  // Il nome di una nota nel contesto del brano (ctx.fifths, ctx.mode): vedi keyNames; senza armatura (o non valida) si legge come Do maggiore.
  const ctxName = (midi, ctx) => noteNameIn(midi, ctx.fifths, ctx.mode), ctxNameIt = (midi, ctx) => noteNameItIn(midi, ctx.fifths, ctx.mode);
  const ctxKey = (ctx) => (Number.isInteger(ctx.fifths) && Math.abs(ctx.fifths) <= 7 ? { fifths: ctx.fifths, mode: ctx.mode } : undefined);
  // Cosa dire di una nota singola. t = bersaglio ({ midi, midis, beat, beats, part, staff }); ctx = { prev ({midi} della nota prima nello stesso rigo, assente = prima nota), fifths, mode, beatsPerBar, barStarts, keys (n. di tasti), finger, clef ('G' | 'F' | 'C'), articulations: [id], dynamic: id }.
  // Il nome segue la tonalità del brano (bemolli con armatura a bemolli, diesis con diesis; Mi# in Fa# maggiore) e il pannello dice anche l'altro nome dello stesso tasto.
  // Ritorna i dati (name, interval, degree...) e rows = [[etichetta, testo]] già pronte da mostrare; le righe senza dato (dito, tonalità, tasto) mancano.
  function noteInfo(t, ctx = {}) {
    const midi = t.midi, name = ctxName(midi, ctx), nameIt = ctxNameIt(midi, ctx), m = /^([A-G])(#{1,2}|b{1,2})?(-?\d+)$/.exec(name), octave = Number(m[3]);
    const black = BLACK_PC.includes(midi % 12), c = commonRows(t, ctx), kt = keyText(midi, ctx.keys);
    const accSign = m[2] ? (m[2][0] === '#' ? 1 : -1) * m[2].length : 0;
    const accWord = { 1: 'diesis', 2: 'doppio diesis', '-1': 'bemolle', '-2': 'doppio bemolle' }[accSign];
    // l'altro nome dello stesso tasto: per un nero l'altro segno, per un bianco scritto con un segno (Mi#, Do♭) il nome naturale
    const enhPref = accSign > 0 ? 'b' : '#', enh = accSign === 0 ? null : { name: noteName(midi, black ? enhPref : '#'), nameIt: noteNameIt(midi, black ? enhPref : '#') };
    const interval = ctx.prev ? { ...intervalInfo(midi - ctx.prev.midi), from: ctxName(ctx.prev.midi, ctx) } : null;
    const degree = scaleDegree(midi, ctx.fifths, ctx.mode), finger = ctx.finger ? String(ctx.finger) : null;
    const articulations = (ctx.articulations || []).map(articulationInfo).filter(Boolean), dynamic = ctx.dynamic ? dynamicInfo(ctx.dynamic) : null;
    const rows = [['Nota', `${nameIt} (${name}) · ottava ${octave} (C4 = Do centrale) · MIDI ${midi}${accWord ? ` · con ${accWord} · stesso tasto di ${enh.nameIt} (${enh.name})` : ''}`], ...c.rows];
    if (finger) rows.push(['Dito', `${finger} (come scritto nello spartito)`]);
    rows.push(['Dalla nota precedente', interval ? (interval.semitones === 0 ? `${interval.text}: stessa nota di ${interval.from}` : `${interval.text}, ${interval.direction} da ${interval.from}`) : 'prima nota di questo rigo']);
    if (degree) rows.push(['Nella tonalità', degree.text]);
    if (kt.text) rows.push(['Tasto', kt.text]);
    if (articulations.length) rows.push(['Articolazione', articulations.map((a) => a.text).join('; ')]);
    if (dynamic) rows.push(['Dinamica', dynamic.text]);
    return { title: `${name} · ${nameIt}`, midi, name, nameIt, letter: m[1], syllable: SYLLABLES[LETTERS.indexOf(m[1])], accidental: m[2] || '', octave, black, duration: c.dur, position: c.pos, hand: c.hand, finger, interval, degree, keyPos: kt.keyPos, articulations, dynamic, rows };
  }

  // Ruolo di una nota nell'accordo, dai semitoni sopra la fondamentale.
  // Nome di ogni grado come lo scrive CHORD_TYPES[].degrees.
  const DEGREE_ROLE = { 1: 'fondamentale', 2: 'seconda', 3: 'terza maggiore', b3: 'terza minore', 4: 'quarta', 5: 'quinta giusta', b5: 'quinta diminuita', '#5': 'quinta aumentata', 6: 'sesta', b7: 'settima minore', 7: 'settima maggiore', bb7: 'settima diminuita', 9: 'nona' };
  const INVERSIONS = ['stato fondamentale', 'primo rivolto', 'secondo rivolto', 'terzo rivolto'];
  // Legge un insieme di note come accordo di CHORD_TYPES, anche rivoltato e con note raddoppiate (si ignorano le ripetizioni di una classe di nota, restano la più grave per il basso); null se non è uno di quelli.
  // Il riconoscimento è quello di chordAnalyze (regole per le letture ambigue lì: C E G A = C6, non Am7/C); qui si aggiunge solo il testo per il pannello.
  // I nomi sono quelli della sezione Accordi: tonica convenzionale (o della scala, con key = { fifths, mode }), note con una lettera per grado (Ebdim7 = Eb Gb Bbb Dbb).
  function chordAnalysis(midis, key) {
    const sorted = midis.slice().sort((a, b) => a - b), seen = new Set();
    const a = chordAnalyze(sorted.filter((m) => !seen.has(m % 12) && seen.add(m % 12)), key);
    if (!a) return null;
    const type = typeOf(a.id), degrees = type.degrees.split(' '), sp = spellChord(sorted, a.rootName, a.id);
    const role = (m) => { const k = type.intervals.findIndex((v) => v % 12 === mod12(m - a.pc)); return k < 0 ? undefined : DEGREE_ROLE[degrees[k]]; };
    return {
      type: a.id, typeIt: type.nameIt, root: a.pc, rootName: a.rootName, rootIt: syllableOf(a.rootName), inversion: a.inversion, inversionText: INVERSIONS[a.inversion] || `${a.inversion}° rivolto`,
      symbol: a.rootName + type.suffix, slash: a.symbol,
      notes: sorted.map((m, i) => ({ midi: m, name: sp[i].pitch, nameIt: sp[i].nameIt + sp[i].octave, role: role(m) })),
    };
  }
  // Cosa dire di un accordo (bersaglio con più note): stessi parametri di noteInfo (senza prev e dito). Ritorna { symbol (sigla dello stato fondamentale o null), analysis, keys: [{ midi, keyPos }], title, rows }.
  function chordDetail(t, ctx = {}) {
    const a = chordAnalysis(t.midis, ctxKey(ctx)), c = commonRows(t, ctx);
    const names = a ? a.notes.map((n) => n.name) : t.midis.map((m) => ctxName(m, ctx)), namesIt = a ? a.notes.map((n) => n.nameIt) : t.midis.map((m) => ctxNameIt(m, ctx));
    const keys = t.midis.map((m) => ({ midi: m, keyPos: ctx.keys ? keyPosition(m, ctx.keys) : null }));
    const rows = [['Note', `${names.join(' · ')} (${namesIt.join(' · ')})`]];
    if (a) {
      rows.push(['Tipo', `${a.typeIt}, ${a.inversionText}`]);
      rows.push(['Composizione', a.notes.map((n) => `${n.name} ${n.role}`).join(' + ')]);
    } else rows.push(['Tipo', 'accordo non riconosciuto: nessuna sigla (Pianotrainer conosce solo i tipi della sezione Accordi di Teoria, in stato fondamentale o rivoltati)']);
    rows.push(...c.rows);
    const deg = a ? scaleDegree(60 + a.root, ctx.fifths, ctx.mode) : null;
    if (deg) rows.push(['Nella tonalità', `la fondamentale ${a.rootIt} è il ${deg.text}`]);
    const out = keys.filter((k) => ctx.keys && !k.keyPos);
    if (ctx.keys) rows.push(['Tasti', out.length ? `${out.map((k) => names[t.midis.indexOf(k.midi)]).join(', ')} fuori dalla tastiera da ${ctx.keys} tasti` : `${t.midis.length} tasti illuminati sulla tastiera`]);
    return { symbol: a ? a.symbol : null, analysis: a, keys, title: a ? `Accordo ${a.slash} (${a.rootIt} ${a.typeIt})` : `Note insieme: ${names.join(' · ')}`, rows };
  }

  // Cosa dire di una battuta: n (da 1), le note da suonare divise per mano, battiti, note più grave e più acuta e l'intervallo tra le due. barStarts = battito di inizio di ciascuna battuta.
  function barInfo(targets, barStarts, totalBeats, n, ctx = {}) {
    const bar = Math.min(barStarts.length || 1, Math.max(1, Math.floor(n) || 1)), startBeat = barStarts[bar - 1] || 0, endBeat = endBeatOfBar(barStarts, totalBeats, bar);
    const items = targets.filter((t) => t.beat >= startBeat - 1e-9 && t.beat < endBeat - 1e-9), parts = [];
    items.forEach((t) => {
      const part = t.part || 'melody';
      let p = parts.find((x) => x.part === part);
      if (!p) parts.push(p = { part, hand: handOf(t), names: [] });
      p.names.push(t.midis.map((m) => ctxName(m, ctx)).join('+'));
    });
    const all = items.flatMap((t) => t.midis), beats = endBeat - startBeat;
    const low = all.length ? { midi: Math.min(...all), name: ctxName(Math.min(...all), ctx) } : null, high = all.length ? { midi: Math.max(...all), name: ctxName(Math.max(...all), ctx) } : null;
    const range = low ? intervalInfo(high.midi - low.midi) : null;
    const rows = [['Battiti', beatsText(beats) + (ctx.beatsPerBar && !close(beats, ctx.beatsPerBar) ? ` (di solito ${ctx.beatsPerBar})` : '')]];
    rows.push(['Note', parts.length ? parts.map((p) => `mano ${p.hand}: ${p.names.join(' · ')}`).join('; ') : 'nessuna nota da suonare in questa battuta (pausa)']);
    if (low) rows.push(['Estensione', low.midi === high.midi ? `una sola altezza: ${low.name}` : `da ${low.name} a ${high.name}: ${range.text}`]);
    return { title: `Battuta ${bar}`, bar, startBeat, endBeat, beats, count: items.length, chords: items.filter((t) => t.midis.length > 1).length, parts, low, high, range, rows };
  }

  // Spiegazione breve di un simbolo all'inizio del rigo: kind 'clef' (ctx.clef 'G' | 'F' | 'C'), 'key' (ctx.fifths, ctx.mode) o 'time' (ctx.timeSig '2/4'). { title, text }, null se non si sa cosa dire.
  function symbolInfo(kind, ctx = {}) {
    if (kind === 'clef') {
      const c = CLEFS[ctx.clef];
      if (!c) return null;
      return { title: c.title, text: `Sta all'inizio del rigo e dice quali note sono le righe e gli spazi: la ${c.line}ª riga dal basso è il ${stripOctave(noteNameIt(c.ref))} (${noteName(c.ref)})${c.ref > 60 ? ', il Sol sopra il Do centrale' : c.ref < 60 ? ', il Fa sotto il Do centrale' : ', il Do centrale'}, e da lì si leggono tutte le altre. ${c.hand ? `Di solito si usa per la mano ${c.hand}.` : ''}`.trim() };
    }
    if (kind === 'key') {
      const k = scoreKeyInfo(ctx.fifths, ctx.mode);
      if (!k) return null;
      const maj = scoreKeyInfo(ctx.fifths, 'major'), min = scoreKeyInfo(ctx.fifths, 'minor');
      if (!k.kind) return { title: 'Armatura di chiave: nessuna alterazione', text: `Nessun diesis e nessun bemolle: la tonalità è ${maj.name} (o ${min.name}) e si suonano solo i tasti bianchi.` };
      const n = Math.abs(ctx.fifths), word = k.kind === 'diesis' ? 'diesis' : n === 1 ? 'bemolle' : 'bemolli';
      return { title: `Armatura di chiave: ${n} ${word}`, text: `I segni dopo la chiave alterano ogni nota con questo nome in tutto il brano: ${k.accidentals.join(', ')} ${k.kind === 'diesis' ? '(si suonano un semitono più in alto)' : '(si suonano un semitono più in basso)'}. La tonalità è ${maj.name} (o ${min.name}).` };
    }
    if (kind === 'time') {
      const m = /^(\d+)\/(\d+)$/.exec(ctx.timeSig || '');
      const unit = m && DURATIONS.find((d) => close(d.beats, 4 / Number(m[2])));
      if (!unit) return null;
      const num = Number(m[1]);
      return { title: `Tempo in chiave: ${ctx.timeSig}`, text: `Il numero in alto (${num}) dice quanti tempi ha ogni battuta, quello in basso (${m[2]}) quale figura vale un tempo: la ${unit.nameIt}. ${m[2] === '4' ? `Ogni battuta ha ${num} battiti, ognuno vale una semiminima.` : `Ogni battuta ha ${num} figure da ${unit.nameIt}; Pianotrainer conta i battiti in semiminime: ${fracText(num * 4 / Number(m[2]))} per battuta.`}` };
    }
    return null;
  }

  const api = { DURATIONS, SCORE_CATEGORIES, groupByCategory, checkMusicXml, padPickup, stripDoctype, SCORE_NAME_MAX, SCORE_BPM_MIN, SCORE_BPM_MAX, cleanScoreName, scoreNameProblem, suggestScoreName, uniqueScoreName, cleanScoreBpm, zipEntries, mxlRootPath, mxlFallback, noteName, noteNameIt, noteNameBoth, noteNameItBoth, parseToken, parseExercise, targetsOf, buildTargets, targetsFromSteps, CHORD_TYPES, INVERSIONS_IT, maxInversion, chordAnalyze, chordSymbol, chordMidis, chordInfo, labelOf, focusOf, CHORD_WINDOW_MS, HOLD_MIN_BEATS, HOLD_FRACTION, WaitSession, TimedSession, summary, GRADE, grade, HISTORY_MAX, emptyProgress, recordKey, sanitizeProgress, mergeProgress, sameProgress, addRun, removeRun, DELETED_MAX, RUN_MAX, runNotes, runId, cleanRunDetail, noteStats, bestStars, WEEK_GOAL, dayKey, seriesFor, starCounts, chartSpans, CHART_MAX_DAYS, CHART_MAX_WEEKS, chartFloor, streak, weekStart, weekGoal, startsOn, firstGroup, beatOfBar, countdownAt, countInCue, barAt, centerScrollDelta, beatAt, beatInBar, playheadAt, bridgeAnchors, KEYBOARD_SIZES, keyboardLayout, keyPosition, RESTART_WINDOW_MS, restartKeys, restartAvailable, RestartGesture, outOfRange, keyGuide, sanitizeSettings, stemOwner, beamClips, LATENCY_SETTLE_MS, LATENCY_TOL_MS, latencySettled, audibleMs, runDigest, noteStatsAcc, endBeatOfBar, normalizeRange, isFullRange, toggleRange, lapTiming, lapAt, lapClicks, loopSummary, durationName, beatsText, beatPosition, intervalInfo, scoreKeyInfo, scaleDegree, noteInfo, chordAnalysis, chordDetail, barInfo, symbolInfo, dynamicInfo, articulationInfo, dynamicAt, playbackNotes, playbackFromTargets, playbackPick, playbackSchedule, playbackAt, playingTargets, pianoSample, noteGain, NOTE_GAIN_MAX, NOTE_HOLD, NOTE_MIN_SEC, noteSeconds, anchorNote };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Trainer = api;

  // ===== Teoria (scale, intervalli, tonalità, tempo): inizio =====
  // Ortografia: una lettera per grado (la 4ª di Do# è F# e non E#, la 4ª di Fa è Sib e non La#). Le note sono nomi con alterazioni "C", "F#", "Bb", "F##" (ASCII), con ottava opzionale "Bb3" (C4 = Do centrale, come noteName).
  const LETTERS = 'CDEFGAB', NAT_PC = [0, 2, 4, 5, 7, 9, 11], SYLLABLES = ['Do', 'Re', 'Mi', 'Fa', 'Sol', 'La', 'Si'];
  const accText = (a) => (a > 0 ? '#'.repeat(a) : 'b'.repeat(-a));
  const spellName = (letter, acc) => letter + accText(acc);

  function parseSpelled(str) {
    const m = /^([A-G])(#{1,2}|b{1,2})?(\d)?$/.exec(str);
    if (!m) throw new Error('nota non valida: ' + str);
    const li = LETTERS.indexOf(m[1]), acc = m[2] ? (m[2][0] === '#' ? m[2].length : -m[2].length) : 0;
    const octave = m[3] === undefined ? null : Number(m[3]);
    return { letter: m[1], acc, name: spellName(m[1], acc), pc: mod12(NAT_PC[li] + acc), octave, midi: octave === null ? null : 12 * (octave + 1) + NAT_PC[li] + acc };
  }

  // «Sib», «Fa#»: le sillabe con le stesse alterazioni.
  function syllableOf(name) {
    const p = parseSpelled(String(name).replace(/\d+$/, ''));
    return SYLLABLES[LETTERS.indexOf(p.letter)] + accText(p.acc);
  }

  // Per mostrare: # e b diventano i simboli ♯ e ♭ (l'eventuale ottava finale resta com'è).
  function prettyNote(s) {
    const m = /^(.*?)(\d*)$/.exec(String(s));
    return m[1].replace(/#/g, '♯').replace(/b+$/, (x) => '♭'.repeat(x.length)) + m[2];
  }

  // Nota dalla lettera e dal MIDI: l'alterazione è quella che serve (-6..5 semitoni dalla naturale), l'ottava segue la lettera.
  function spellMidi(letter, midi) {
    let acc = mod12(midi - NAT_PC[LETTERS.indexOf(letter)]);
    if (acc > 6) acc -= 12;
    const octave = Math.floor((midi - acc) / 12) - 1, name = spellName(letter, acc);
    return { letter, acc, name, octave, pitch: name + octave, midi, pc: mod12(midi), key: `${letter.toLowerCase()}${accText(acc)}/${octave}`, nameIt: syllableOf(name) };
  }

  // Scale: i gradi sono scritti rispetto alla scala maggiore con la stessa tonica ("b3" = terza abbassata): il grado dà la lettera, l'alterazione si ricava dal suono.
  const SCALE_TYPES = [
    { id: 'maj', group: 'Maggiore e minori', nameIt: 'Maggiore', degrees: '1 2 3 4 5 6 7', descIt: 'Suono luminoso, la scala di riferimento: tutte le altre si descrivono confrontandole con questa.' },
    { id: 'minNat', group: 'Maggiore e minori', nameIt: 'Minore naturale', degrees: '1 2 b3 4 5 b6 b7', descIt: 'Suono più cupo: terza, sesta e settima abbassate di un semitono rispetto alla maggiore. Ha le stesse note della maggiore relativa, ma parte dal sesto grado.' },
    { id: 'minHarm', group: 'Maggiore e minori', nameIt: 'Minore armonica', degrees: '1 2 b3 4 5 b6 7', descIt: 'Minore naturale con la settima alzata: tra sesta e settima c\'è un salto di un tono e mezzo, e la settima «tira» alla tonica (sensibile).' },
    { id: 'minMel', group: 'Maggiore e minori', nameIt: 'Minore melodica', degrees: '1 2 b3 4 5 6 7', descIt: 'In salita ha sesta e settima alzate (qui è la forma ascendente); in discesa si suona di solito come minore naturale.' },
    { id: 'majPent', group: 'Pentatoniche e blues', nameIt: 'Pentatonica maggiore', degrees: '1 2 3 5 6', descIt: 'Cinque note: la maggiore senza quarta e settima, cioè senza i due semitoni. Suona «aperta» e non ha note stonate tra loro.' },
    { id: 'minPent', group: 'Pentatoniche e blues', nameIt: 'Pentatonica minore', degrees: '1 b3 4 5 b7', descIt: 'Cinque note: la minore naturale senza seconda e sesta. È la base di molto rock e blues.' },
    { id: 'blues', group: 'Pentatoniche e blues', nameIt: 'Blues', degrees: '1 b3 4 b5 5 b7', descIt: 'Pentatonica minore con in più la «nota blu» (quinta diminuita, tra quarta e quinta). Le due note b5 e 5 hanno la stessa lettera: è normale in questa scala.' },
    { id: 'dorian', group: 'Modi', nameIt: 'Dorico', degrees: '1 2 b3 4 5 6 b7', descIt: 'Come la minore naturale ma con la sesta naturale. È la scala maggiore che parte dal secondo grado (Re-Re sui tasti bianchi).' },
    { id: 'phrygian', group: 'Modi', nameIt: 'Frigio', degrees: '1 b2 b3 4 5 b6 b7', descIt: 'Minore con la seconda abbassata (semitono sopra la tonica): suono «spagnolo». Parte dal terzo grado della maggiore (Mi-Mi sui tasti bianchi).' },
    { id: 'lydian', group: 'Modi', nameIt: 'Lidio', degrees: '1 2 3 #4 5 6 7', descIt: 'Come la maggiore ma con la quarta alzata. Parte dal quarto grado della maggiore (Fa-Fa sui tasti bianchi).' },
    { id: 'mixolydian', group: 'Modi', nameIt: 'Misolidio', degrees: '1 2 3 4 5 6 b7', descIt: 'Come la maggiore ma con la settima abbassata: il suono dell\'accordo di settima. Parte dal quinto grado (Sol-Sol sui tasti bianchi).' },
    { id: 'locrian', group: 'Modi', nameIt: 'Locrio', degrees: '1 b2 b3 4 b5 b6 b7', descIt: 'Il più instabile: quinta diminuita sopra la tonica. Parte dal settimo grado della maggiore (Si-Si sui tasti bianchi).' },
  ];

  // Le note della scala `typeId` con tonica `tonic` (nome senza ottava, es. "Bb"). base = MIDI del Do da cui parte la tonica (60 = intorno al Do centrale, 48 = ottava del basso).
  // steps = distanze in semitoni tra le note successive (compresa la tonica all'ottava, `top`), structure = T (tono), S (semitono), T+S (tono e mezzo).
  function scaleNotes(tonic, typeId, base = 60) {
    const type = SCALE_TYPES.find((t) => t.id === typeId);
    if (!type) throw new Error('Scala non prevista: ' + typeId);
    const t = parseSpelled(tonic);
    if (t.octave !== null) throw new Error('la tonica va scritta senza ottava: ' + tonic);
    const li0 = LETTERS.indexOf(t.letter), tonicMidi = base + t.pc;
    const make = (span, alt, up, degree) => {
      const n = spellMidi(LETTERS[(li0 + span - 1) % 7], tonicMidi + NAT_PC[span - 1] + alt + 12 * up);
      return { ...n, degree, span, alt, label: accText(alt) + span };
    };
    const notes = type.degrees.split(' ').map((d, i) => { const m = /^([b#]*)(\d)$/.exec(d); return make(Number(m[2]), m[1] ? (m[1][0] === '#' ? m[1].length : -m[1].length) : 0, 0, i + 1); });
    const top = make(1, 0, 1, 1);
    const all = notes.concat(top), steps = notes.map((n, i) => all[i + 1].midi - n.midi);
    return { tonic, type, notes, top, steps, structure: steps.map((s) => ({ 1: 'S', 2: 'T', 3: 'T+S' }[s] || String(s))), doubleAcc: all.some((n) => Math.abs(n.acc) >= 2), midis: all.map((n) => n.midi) };
  }

  // Intervalli: numero = lettere contate da una nota all'altra (la terza di Do è Mi, anche se i semitoni cambiano), qualità = quanti semitoni ha rispetto all'intervallo maggiore o giusto.
  // Qualità: P giusto, M maggiore, m minore, A aumentato, d diminuito (AA e dd: doppi). Il numero va da 1 (unisono) a 15 (due ottave) e oltre.
  const NUMBER_IT = ['unisono', 'seconda', 'terza', 'quarta', 'quinta', 'sesta', 'settima', 'ottava', 'nona', 'decima', 'undicesima', 'dodicesima', 'tredicesima', 'quattordicesima', 'quindicesima'];
  const QUALITY_IT = { P: 'giusta', M: 'maggiore', m: 'minore', A: 'aumentata', d: 'diminuita', AA: 'doppiamente aumentata', dd: 'doppiamente diminuita' };
  const QUALITY_IT_M = { P: 'giusto', A: 'aumentato', d: 'diminuito', AA: 'doppiamente aumentato', dd: 'doppiamente diminuito' };
  const PERFECT_DEGREES = [1, 4, 5];
  const intervalParts = (number) => ({ octaves: Math.floor((number - 1) / 7), degree: ((number - 1) % 7) + 1 });
  const isPerfectClass = (number) => PERFECT_DEGREES.includes(intervalParts(number).degree);
  // Scarto in semitoni dal maggiore (o dal giusto) per ogni qualità; manca la qualità che non esiste per quel numero (una terza giusta, una quinta maggiore).
  const QUALITY_ALT = {
    perfect: { P: 0, A: 1, AA: 2, d: -1, dd: -2 },
    imperfect: { M: 0, m: -1, A: 1, AA: 2, d: -2, dd: -3 },
  };
  function intervalSemitones(number, quality) {
    const { octaves, degree } = intervalParts(number);
    const alt = QUALITY_ALT[isPerfectClass(number) ? 'perfect' : 'imperfect'][quality];
    return alt === undefined ? null : 12 * octaves + NAT_PC[degree - 1] + alt;
  }
  const intervalAbbr = (number, quality) => quality + number;
  function intervalName(number, quality) {
    const word = NUMBER_IT[number - 1] || `${number}ª`;
    return `${word} ${(number === 1 ? QUALITY_IT_M : QUALITY_IT)[quality]}`;
  }
  function qualityOf(number, semitones) {
    const { octaves, degree } = intervalParts(number), diff = semitones - (12 * octaves + NAT_PC[degree - 1]);
    const table = QUALITY_ALT[isPerfectClass(number) ? 'perfect' : 'imperfect'];
    return Object.keys(table).find((q) => table[q] === diff) || null;
  }
  // Consonanza (teoria tradizionale, in base al grado semplice): perfetta (1ª, 5ª, 8ª giuste), imperfetta (terze e seste maggiori e minori), dissonante (il resto); la quarta giusta dipende dal contesto.
  const CONSONANCE = {
    perfetta: { id: 'perfetta', nameIt: 'consonanza perfetta', noteIt: 'suono stabile e «vuoto», le note si fondono' },
    imperfetta: { id: 'imperfetta', nameIt: 'consonanza imperfetta', noteIt: 'suono dolce e pieno, stabile' },
    dissonante: { id: 'dissonante', nameIt: 'dissonanza', noteIt: 'suono teso, «chiede» di risolvere su un intervallo stabile' },
    dipende: { id: 'dipende', nameIt: 'consonanza o dissonanza secondo il contesto', noteIt: 'tra due voci acute suona stabile, sopra il basso suona come una tensione' },
  };
  function consonanceOf(number, quality) {
    const { degree } = intervalParts(number);
    if (degree === 4 && quality === 'P') return CONSONANCE.dipende;
    if ((degree === 1 || degree === 5) && quality === 'P') return CONSONANCE.perfetta;
    if ((degree === 3 || degree === 6) && (quality === 'M' || quality === 'm')) return CONSONANCE.imperfetta;
    return CONSONANCE.dissonante;
  }
  // Rivolto (solo fino all'ottava): il numero fa 9, M↔m, A↔d, P resta P; i semitoni fanno 12. null se non esiste.
  const INVERT_Q = { P: 'P', M: 'm', m: 'M', A: 'd', d: 'A', AA: 'dd', dd: 'AA' };
  function invertInterval(number, quality) {
    if (!(number >= 1 && number <= 8) || !INVERT_Q[quality]) return null;
    const out = { number: 9 - number, quality: INVERT_Q[quality] };
    return out.number === 1 && (out.quality === 'd' || out.quality === 'dd') ? null : out; // un unisono diminuito non esiste (rivolto di un'ottava aumentata)
  }
  const diatonicPos = (p) => p.octave * 7 + LETTERS.indexOf(p.letter);
  // L'intervallo tra due note con ottava ("C4", "F#4"), contato dalla più bassa; swapped dice se i nomi sono stati scambiati per metterli in ordine.
  function intervalBetween(a, b) {
    let pa = parseSpelled(a), pb = parseSpelled(b), swapped = false;
    if (pa.octave === null || pb.octave === null) throw new Error('servono le ottave: ' + a + ', ' + b);
    if (diatonicPos(pb) < diatonicPos(pa) || (diatonicPos(pb) === diatonicPos(pa) && pb.midi < pa.midi)) { [pa, pb] = [pb, pa]; swapped = true; }
    const number = diatonicPos(pb) - diatonicPos(pa) + 1, semitones = pb.midi - pa.midi, quality = qualityOf(number, semitones);
    return {
      low: pa.name + pa.octave, high: pb.name + pb.octave, number, quality, semitones, swapped,
      nameIt: quality ? intervalName(number, quality) : `${number}ª con più di un'alterazione di scarto`,
      abbr: quality ? intervalAbbr(number, quality) : String(number),
      consonance: quality ? consonanceOf(number, quality) : CONSONANCE.dissonante,
    };
  }
  // La nota a quell'intervallo sopra `pitch` ("C4", 3, "m" → Eb4); null se la qualità non esiste per quel numero o servirebbero più di due alterazioni.
  function noteAbove(pitch, number, quality) {
    const p = parseSpelled(pitch), semis = intervalSemitones(number, quality);
    if (p.octave === null) throw new Error('serve l\'ottava: ' + pitch);
    if (semis === null) return null;
    const out = spellMidi(LETTERS[(LETTERS.indexOf(p.letter) + number - 1) % 7], p.midi + semis);
    return Math.abs(out.acc) > 2 ? null : out;
  }
  // Gli intervalli da proporre, dal più piccolo: da unisono a due ottave, con il tritono scritto in entrambi i modi (quarta aumentata e quinta diminuita).
  const INTERVAL_SPEC = [[1, 'P'], [2, 'm'], [2, 'M'], [3, 'm'], [3, 'M'], [4, 'P'], [4, 'A'], [5, 'd'], [5, 'P'], [6, 'm'], [6, 'M'], [7, 'm'], [7, 'M'], [8, 'P'], [9, 'm'], [9, 'M'], [10, 'm'], [10, 'M'], [11, 'P'], [11, 'A'], [12, 'd'], [12, 'P'], [13, 'm'], [13, 'M'], [14, 'm'], [14, 'M'], [15, 'P']];
  const INTERVAL_TYPES = INTERVAL_SPEC.map(([number, quality]) => ({
    id: intervalAbbr(number, quality), number, quality, semitones: intervalSemitones(number, quality), nameIt: intervalName(number, quality), consonance: consonanceOf(number, quality),
  })).sort((x, y) => x.semitones - y.semitones || x.number - y.number);

  // Tonalità: le tonalità maggiori stanno su una fila di quinte (cerchio delle quinte): ogni quinta in su aggiunge un diesis (o toglie un bemolle). fifths = numero di diesis (positivo) o di bemolli (negativo), da -7 a 7.
  const FIFTHS_LETTERS = 'FCGDAEB';
  function fifthsOf(tonic) {
    const p = parseSpelled(tonic);
    if (p.octave !== null) throw new Error('la tonica va scritta senza ottava: ' + tonic);
    return FIFTHS_LETTERS.indexOf(p.letter) - 1 + 7 * p.acc;
  }
  function majorKeyOf(fifths) {
    if (!Number.isInteger(fifths) || Math.abs(fifths) > 7) throw new Error('armatura non prevista: ' + fifths);
    return spellMidi(FIFTHS_LETTERS[(((fifths + 1) % 7) + 7) % 7], 60 + mod12(7 * fifths)).name;
  }
  // I segni dell'armatura, nell'ordine in cui si scrivono: diesis F C G D A E B (ognuno una quinta sopra il precedente), bemolli B E A D G C F (una quinta sotto).
  function keySignature(fifths) {
    majorKeyOf(fifths);
    const kind = fifths > 0 ? '#' : fifths < 0 ? 'b' : '';
    const letters = (fifths > 0 ? FIFTHS_LETTERS : FIFTHS_LETTERS.split('').reverse().join('')).slice(0, Math.abs(fifths)).split('');
    return { count: Math.abs(fifths), kind, letters, notes: letters.map((l) => l + kind) };
  }
  // La relativa minore ha la stessa armatura e parte dalla sesta nota della maggiore (una terza minore sotto la tonica); la relativa maggiore è una terza minore sopra la minore.
  const relativeMinor = (majorTonic) => noteAbove(majorTonic + '4', 6, 'M').name;
  const relativeMajor = (minorTonic) => noteAbove(minorTonic + '4', 3, 'm').name;
  const fifthsOfMinor = (minorTonic) => fifthsOf(minorTonic) - 3;
  function keyInfo(fifths) {
    const major = majorKeyOf(fifths), minor = relativeMinor(major);
    return { fifths, major, minor, signature: keySignature(fifths), majorScale: scaleNotes(major, 'maj'), minorScale: scaleNotes(minor, 'minNat') };
  }
  // Le dodici posizioni del cerchio, da Do in senso orario (una quinta sopra ogni volta); alle posizioni 5, 6 e 7 la stessa tonalità ha anche un nome enarmonico (enh): B/Do♭, Fa♯/Sol♭, Re♭/Do♯.
  function circleOfFifths() {
    return Array.from({ length: 12 }, (_, pos) => {
      const fifths = pos <= 6 ? pos : pos - 12, major = majorKeyOf(fifths);
      const e = { pos, fifths, major, minor: relativeMinor(major) };
      if (pos === 5) e.enh = -7; else if (pos === 6) e.enh = -6; else if (pos === 7) e.enh = 7;
      return e;
    });
  }

  // Tempo e battute. I battiti di Pianotrainer sono semiminime (come `beatsPerBar`): una battuta di 6/8 ne contiene 3 (sei crome), ma si sente in due battiti da tre crome.
  const TIME_SIGNATURES = ['2/4', '3/4', '4/4', '6/8'];
  function timeSigInfo(ts) {
    if (!TIME_SIGNATURES.includes(ts)) throw new Error('tempo non previsto: ' + ts);
    const [num, den] = ts.split('/').map(Number), compound = den === 8;
    return { ts, num, den, type: compound ? 'composto' : 'semplice', pulses: compound ? num / 3 : num, subdivisions: compound ? num : num * 2, barBeats: num * 4 / den };
  }
  const barBeats = (ts) => timeSigInfo(ts).barBeats;
  const barSeconds = (ts, bpm) => barBeats(ts) * 60 / bpm;
  // I battiti di una battuta: numero, inizio e durata (in semiminime), forza (forte/medio/debole) e suddivisione («1 e», «1 la li»).
  function barPlan(ts) {
    const info = timeSigInfo(ts), len = info.barBeats / info.pulses;
    const strengths = { 2: ['forte', 'debole'], 3: ['forte', 'debole', 'debole'], 4: ['forte', 'debole', 'medio', 'debole'] }[info.pulses];
    const words = info.type === 'composto' ? ['la', 'li'] : ['e'];
    return Array.from({ length: info.pulses }, (_, i) => {
      const start = i * len;
      return {
        n: i + 1, start, length: len, strength: strengths[i],
        subs: [String(i + 1), ...words].map((label, k, a) => ({ label, start: start + k * len / a.length, length: len / a.length })),
      };
    });
  }
  // Indicazioni di movimento con il loro intervallo di BPM (valori indicativi: ogni autore li dà un po' diversi).
  const TEMPO_MARKS = [
    { id: 'largo', nameIt: 'Largo', lo: 40, hi: 59, descIt: 'molto lento, largo' },
    { id: 'adagio', nameIt: 'Adagio', lo: 60, hi: 75, descIt: 'lento, a proprio agio' },
    { id: 'andante', nameIt: 'Andante', lo: 76, hi: 107, descIt: 'a passo di camminata' },
    { id: 'moderato', nameIt: 'Moderato', lo: 108, hi: 119, descIt: 'a velocità moderata' },
    { id: 'allegro', nameIt: 'Allegro', lo: 120, hi: 155, descIt: 'vivace, allegro' },
    { id: 'presto', nameIt: 'Presto', lo: 156, hi: 200, descIt: 'molto veloce' },
  ];
  const tempoMark = (bpm) => TEMPO_MARKS.find((m) => bpm >= m.lo && bpm <= m.hi) || (bpm < TEMPO_MARKS[0].lo ? TEMPO_MARKS[0] : TEMPO_MARKS[TEMPO_MARKS.length - 1]);
  // Dinamiche, dalla più piano alla più forte.
  const DYNAMICS = [
    { id: 'pp', level: 1, nameIt: 'pianissimo', descIt: 'molto piano' },
    { id: 'p', level: 2, nameIt: 'piano', descIt: 'piano' },
    { id: 'mp', level: 3, nameIt: 'mezzo piano', descIt: 'moderatamente piano' },
    { id: 'mf', level: 4, nameIt: 'mezzoforte', descIt: 'moderatamente forte' },
    { id: 'f', level: 5, nameIt: 'forte', descIt: 'forte' },
    { id: 'ff', level: 6, nameIt: 'fortissimo', descIt: 'molto forte' },
  ];

  // ===== Ortografia per tonalità e per accordo (bemolli dove servono; decisione dell'utente del 2026-12-05) =====
  // Nomi convenzionali delle toniche degli accordi, per classe di nota (0 = C). Fa# e non Sol♭ (scelta: è il più usato; con la tonalità del brano, chordRootName dà Gb in Sol♭ maggiore).
  const CHORD_ROOTS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
  // I tasti neri fuori dalla scala in La minore senza armatura: le sensibili alzate (Do# Re# Fa# Sol#) e il Sib.
  const MINOR_C_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'Bb', 'B'];
  const keyNamesCache = {};
  // I dodici nomi (senza ottava) delle classi di nota nel contesto di una tonalità, indice = classe di nota (0 = C). fifths = diesis (positivo) o bemolli (negativo) dell'armatura, da -7 a 7; mode 'minor' (altro = maggiore).
  // Le note della scala hanno l'ortografia della scala (una lettera per grado: Mi# in Fa# maggiore, Do♭ in Do♭ maggiore); le altre: tasto bianco = nome naturale, tasto nero = diesis con armatura a diesis,
  // bemolle con armatura a bemolli; senza armatura Do maggiore usa i nomi delle toniche degli accordi (Reb Mib Fa# Lab Sib) e La minore le sensibili alzate (MINOR_C_NAMES).
  // Armatura sconosciuta (non intera o oltre 7): come Do maggiore.
  function keyNames(fifths, mode) {
    const valid = Number.isInteger(fifths) && Math.abs(fifths) <= 7, f = valid ? fifths : 0, minor = valid && mode === 'minor', id = `${f}${minor ? 'm' : 'M'}`;
    if (!keyNamesCache[id]) {
      const ki = keyInfo(f), out = new Array(12).fill(null), black = f > 0 ? NAMES_EN : f < 0 ? NAMES_EN_FLAT : minor ? MINOR_C_NAMES : CHORD_ROOTS;
      (minor ? ki.minorScale : ki.majorScale).notes.forEach((n) => { out[n.pc] = n.name; });
      for (let pc = 0; pc < 12; pc++) if (out[pc] === null) out[pc] = NAT_PC.includes(pc) ? NAMES_EN[pc] : black[pc];
      keyNamesCache[id] = out;
    }
    return keyNamesCache[id].slice();
  }
  // Il nome di una nota (con ottava) nel contesto di una tonalità: "Eb4", "Mib4" (C4 = Do centrale). Senza armatura valida come Do maggiore.
  function noteNameIn(midi, fifths, mode) {
    return spellMidi(parseSpelled(keyNames(fifths, mode)[mod12(midi)]).letter, midi).pitch;
  }
  function noteNameItIn(midi, fifths, mode) {
    const n = spellMidi(parseSpelled(keyNames(fifths, mode)[mod12(midi)]).letter, midi);
    return n.nameIt + n.octave;
  }
  // Il nome della tonica di un accordo: convenzionale (CHORD_ROOTS) o, con key = { fifths, mode }, quello della scala del brano.
  const chordRootName = (pc, key) => (key ? keyNames(key.fifths, key.mode)[mod12(pc)] : CHORD_ROOTS[mod12(pc)]);
  // Per ogni nota del tipo (nell'ordine di CHORD_TYPES[].intervals): la lettera, data dal numero del grado nella formula (1 3 5 b7 → C E G B per C), e i semitoni dalla tonica. null se il tipo non esiste.
  function chordNoteSpec(rootName, id) {
    const type = typeOf(id);
    if (!type) return null;
    const li = LETTERS.indexOf(parseSpelled(rootName).letter);
    return type.degrees.split(' ').map((d, k) => ({ degree: d, letter: LETTERS[(li + Number(d.replace(/[b#]/g, '')) - 1) % 7], interval: type.intervals[k] }));
  }
  // Le note di un accordo con il nome della tonica e il tipo, scritte con una lettera per grado (Cm = C Eb G, Cdim7 = C Eb Gb Bbb, F#aug = F# A# C##): per ogni MIDI (qualunque ordine, anche raddoppi)
  // spellMidi + degree (come nella formula), index (posto tra gli intervalli del tipo). null se il tipo non esiste o una nota non è dell'accordo.
  function spellChord(midis, rootName, id) {
    const spec = chordNoteSpec(rootName, id);
    if (!spec) return null;
    const rootPc = parseSpelled(rootName).pc, out = [];
    for (const m of midis) {
      const k = spec.findIndex((x) => mod12(rootPc + x.interval) === mod12(m));
      if (k < 0) return null;
      out.push({ ...spellMidi(spec[k].letter, m), degree: spec[k].degree, index: k });
    }
    return out;
  }
  // Il basso di una sigla slash: la nota dell'accordo (posto idx tra gli intervalli del tipo) con la sua lettera; se avrebbe più di un'alterazione (Sibb) o sarebbe un tasto bianco scritto con un segno (Fab, Mi#, Dob)
  // si usa il nome convenzionale della classe di nota (bassPc): Dbm7b5/E e non /Fb, Cdim7/A e non /Bbb. Le note scritte sul rigo e nelle schede restano quelle con una lettera per grado.
  function chordBassName(rootName, id, idx, bassPc, key) {
    const x = chordNoteSpec(rootName, id)[idx], name = spellMidi(x.letter, 60 + mod12(parseSpelled(rootName).pc + x.interval)).name;
    return name.length === 1 || (name.length === 2 && !NAT_PC.includes(mod12(bassPc))) ? name : chordRootName(bassPc, key);
  }

  Object.assign(api, {
    parseSpelled, spellName, syllableOf, prettyNote, SCALE_TYPES, scaleNotes,
    intervalSemitones, intervalName, intervalAbbr, intervalBetween, noteAbove, invertInterval, consonanceOf, INTERVAL_TYPES,
    fifthsOf, majorKeyOf, keySignature, relativeMinor, relativeMajor, fifthsOfMinor, keyInfo, circleOfFifths,
    TIME_SIGNATURES, timeSigInfo, barBeats, barSeconds, barPlan, TEMPO_MARKS, tempoMark, DYNAMICS,
    CHORD_ROOTS, keyNames, noteNameIn, noteNameItIn, chordRootName, spellChord,
  });
  // ===== Teoria: fine =====
})(typeof window !== 'undefined' ? window : globalThis);
