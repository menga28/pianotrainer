// Teoria: ortografia delle note, scale, intervalli, tonalità, tempo, dinamiche e nomi degli accordi per tonalità.
// Parte di trainer.js (logica pura, nessun accesso a DOM, MIDI o audio): legge i nomi delle parti da cui dipende e ne espone altri in `api` (pubblici, tutti in T) e `shared` (solo per le altre parti).
(function (factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./note.js'), require('./tipi-accordo.js'));
  else { const P = (window.TrainerParts = window.TrainerParts || {}); P['teoria'] = factory(P['note'], P['tipi-accordo']); }
})(function (note, tipiAccordo) {
  'use strict';

  const { NAMES_EN, NAMES_EN_FLAT, mod12 } = { ...note.api, ...note.shared };
  const { typeOf } = { ...tipiAccordo.api, ...tipiAccordo.shared };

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

  return {
    api: { parseSpelled, spellName, syllableOf, prettyNote, SCALE_TYPES, scaleNotes, intervalSemitones, intervalName, intervalAbbr, intervalBetween, noteAbove, invertInterval, consonanceOf, INTERVAL_TYPES, fifthsOf, majorKeyOf, keySignature, relativeMinor, relativeMajor, fifthsOfMinor, keyInfo, circleOfFifths, TIME_SIGNATURES, timeSigInfo, barBeats, barSeconds, barPlan, TEMPO_MARKS, tempoMark, DYNAMICS, CHORD_ROOTS, keyNames, noteNameIn, noteNameItIn, chordRootName, spellChord },
    shared: { LETTERS, SYLLABLES, chordBassName },
  };
});
