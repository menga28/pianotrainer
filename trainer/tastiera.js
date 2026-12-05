// Tastiera a 25-88 tasti, gesto di ripartenza, ancoraggi del cursore, travi e guida sui tasti.
// Parte di trainer.js (logica pura, nessun accesso a DOM, MIDI o audio): legge i nomi delle parti da cui dipende e ne espone altri in `api` (pubblici, tutti in T) e `shared` (solo per le altre parti).
(function (factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./accordi.js'));
  else { const P = (window.TrainerParts = window.TrainerParts || {}); P['tastiera'] = factory(P['accordi']); }
})(function (accordi) {
  'use strict';

  const { focusOf } = { ...accordi.api, ...accordi.shared };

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

  return {
    api: { bridgeAnchors, KEYBOARD_SIZES, keyboardLayout, keyPosition, RESTART_WINDOW_MS, restartKeys, restartAvailable, RestartGesture, outOfRange, keyGuide, stemOwner, beamClips, anchorNote },
    shared: { BLACK_PC },
  };
});
