// Riconoscimento degli accordi (sigla, rivolto, basso) e etichette dei bersagli.
// Parte di trainer.js (logica pura, nessun accesso a DOM, MIDI o audio): legge i nomi delle parti da cui dipende e ne espone altri in `api` (pubblici, tutti in T) e `shared` (solo per le altre parti).
(function (factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./note.js'), require('./tipi-accordo.js'), require('./teoria.js'));
  else { const P = (window.TrainerParts = window.TrainerParts || {}); P['accordi'] = factory(P['note'], P['tipi-accordo'], P['teoria']); }
})(function (note, tipiAccordo, teoria) {
  'use strict';

  const { noteName, noteNameBoth } = { ...note.api, ...note.shared };
  const { CHORD_TYPES, INVERSIONS_IT, maxInversion, typeOf } = { ...tipiAccordo.api, ...tipiAccordo.shared };
  const { CHORD_ROOTS, chordBassName, chordRootName, spellChord, syllableOf } = { ...teoria.api, ...teoria.shared };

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

  return {
    api: { chordAnalyze, chordSymbol, chordMidis, chordInfo, labelOf, focusOf },
    shared: {  },
  };
});
