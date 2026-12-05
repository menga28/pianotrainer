// «Più informazioni» sullo spartito: testi su note, accordi, battute e simboli.
// Parte di trainer.js (logica pura, nessun accesso a DOM, MIDI o audio): legge i nomi delle parti da cui dipende e ne espone altri in `api` (pubblici, tutti in T) e `shared` (solo per le altre parti).
(function (factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./note.js'), require('./tipi-accordo.js'), require('./teoria.js'), require('./accordi.js'), require('./trasporto.js'), require('./tastiera.js'));
  else { const P = (window.TrainerParts = window.TrainerParts || {}); P['informazioni'] = factory(P['note'], P['tipi-accordo'], P['teoria'], P['accordi'], P['trasporto'], P['tastiera']); }
})(function (note, tipiAccordo, teoria, accordi, trasporto, tastiera) {
  'use strict';

  const { DURATIONS, mod12, noteName, noteNameIt } = { ...note.api, ...note.shared };
  const { typeOf } = { ...tipiAccordo.api, ...tipiAccordo.shared };
  const { LETTERS, SYLLABLES, noteNameIn, noteNameItIn, spellChord, syllableOf } = { ...teoria.api, ...teoria.shared };
  const { chordAnalyze } = { ...accordi.api, ...accordi.shared };
  const { endBeatOfBar } = { ...trasporto.api, ...trasporto.shared };
  const { BLACK_PC, keyPosition, keyboardLayout } = { ...tastiera.api, ...tastiera.shared };

  // ---------- «Più informazioni» sullo spartito: cosa dire di una nota, un accordo, una battuta, un simbolo (tutto testo in italiano, nessun accesso a DOM o OSMD).
  // Le ottave seguono la notazione scientifica (C4 = Do centrale = MIDI 60); i nomi delle note seguono la tonalità del brano (ctx.fifths, ctx.mode: noteNameIn) e quelli degli accordi la sezione Accordi (spellChord).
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

  return {
    api: { durationName, beatsText, beatPosition, intervalInfo, scoreKeyInfo, scaleDegree, noteInfo, chordAnalysis, chordDetail, barInfo, symbolInfo, dynamicInfo, articulationInfo, dynamicAt },
    shared: {  },
  };
});
