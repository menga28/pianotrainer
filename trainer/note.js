// Nomi delle note, durate, lettura dei token ("g4/q", "c3+e3+g3/h") e costruzione dei bersagli da suonare.
// Parte di trainer.js (logica pura, nessun accesso a DOM, MIDI o audio): legge i nomi delle parti da cui dipende e ne espone altri in `api` (pubblici, tutti in T) e `shared` (solo per le altre parti).
(function (factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else { const P = (window.TrainerParts = window.TrainerParts || {}); P['note'] = factory(); }
})(function () {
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

  // Nome del tasto con le due nomenclature, per il registro eventi: "D4 = Re4", tasto nero "F#/Gb3 = Fa#/Solb3".
  const keyLabel = (midi) => `${noteNameBoth(midi)} = ${noteNameItBoth(midi)}`;

  // Spiega un messaggio MIDI grezzo ([stato, dato1, dato2]) per il registro eventi; stringa vuota se non lo descrivo (clock, active sensing, ...).
  function midiMessageText(data) {
    const [st, d1, d2] = data;
    if (st === undefined || st < 0x80 || st >= 0xf0) return '';
    const ch = `canale ${(st & 0x0f) + 1}`, kind = st & 0xf0;
    if (kind === 0x90 && d2 > 0) return `nota accesa ${keyLabel(d1)} (${d1}), velocità ${d2}, ${ch}`;
    if (kind === 0x80 || kind === 0x90) return `nota spenta ${keyLabel(d1)} (${d1}), velocità ${d2}, ${ch}`;
    if (kind === 0xa0) return `pressione sul tasto ${keyLabel(d1)} (${d1}), valore ${d2}, ${ch}`;
    if (kind === 0xb0) return `controllo ${d1} = ${d2}, ${ch}`;
    if (kind === 0xc0) return `cambio programma ${d1}, ${ch}`;
    if (kind === 0xe0) return `pitch bend ${d1 + d2 * 128}, ${ch}`;
    return '';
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

  // Resto della divisione sempre positivo (classe di nota di un MIDI o di una distanza).
  const mod12 = (x) => ((x % 12) + 12) % 12;

  return {
    api: { DURATIONS, noteName, noteNameIt, noteNameBoth, noteNameItBoth, keyLabel, midiMessageText, parseToken, parseExercise, targetsOf, buildTargets, targetsFromSteps },
    shared: { NAMES_EN, NAMES_EN_FLAT, STEP, mod12 },
  };
});
