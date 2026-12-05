// «Ascolta»: note da suonare, calendario sui battiti, campioni del pianoforte, guida sulla tastiera.
// Parte di trainer.js (logica pura, nessun accesso a DOM, MIDI o audio): legge i nomi delle parti da cui dipende e ne espone altri in `api` (pubblici, tutti in T) e `shared` (solo per le altre parti).
(function (factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else { const P = (window.TrainerParts = window.TrainerParts || {}); P['riproduzione'] = factory(); }
})(function () {
  'use strict';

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
  // Guida sulla tastiera durante «Ascolta»: now = tasti che suonano, next = tasti del primo attacco successivo.
  // Una nota seguita subito da una uguale si spegne GUIDE_GAP_MAX battiti prima (al massimo 30% della sua durata): è solo visivo, il suono usa NOTE_HOLD.
  const GUIDE_GAP_MAX = 0.25;
  function playbackGuide(notes, beat) {
    const lit = (x) => {
      const repeat = notes.some((y) => y.midi === x.midi && Math.abs(y.beat - (x.beat + x.beats)) < 1e-6);
      return beat >= x.beat - 1e-9 && beat < x.beat + x.beats - (repeat ? Math.min(GUIDE_GAP_MAX, 0.3 * x.beats) : 0) - 1e-9;
    };
    const uniq = (l) => [...new Set(l.map((x) => x.midi))].sort((a, b) => a - b);
    const later = notes.filter((x) => x.beat > beat + 1e-9), nextBeat = later.length ? Math.min(...later.map((x) => x.beat)) : null;
    return { now: uniq(notes.filter(lit)), next: nextBeat === null ? [] : uniq(later.filter((x) => Math.abs(x.beat - nextBeat) < 1e-9)) };
  }
  const playingTargets = (tg, beat) => tg.map((t, i) => (inSpan(t, beat) ? i : -1)).filter((i) => i >= 0);
  // Secondi di suono di una nota di `beats` battiti a `bpm`: un poco meno della durata scritta (NOTE_HOLD), così due note uguali di seguito si distinguono; mai sotto NOTE_MIN_SEC.
  const NOTE_HOLD = 0.92, NOTE_MIN_SEC = 0.08;
  const noteSeconds = (beats, bpm) => Math.max(NOTE_MIN_SEC, ((beats * 60) / bpm) * NOTE_HOLD);

  return {
    api: { playbackNotes, playbackFromTargets, playbackPick, playbackSchedule, playbackAt, playbackGuide, GUIDE_GAP_MAX, playingTargets, pianoSample, noteGain, NOTE_GAIN_MAX, NOTE_HOLD, NOTE_MIN_SEC, noteSeconds },
    shared: {  },
  };
});
