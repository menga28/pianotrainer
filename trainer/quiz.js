// Quiz di Ripasso: domande di teoria a cui si risponde premendo i tasti (pianola o lettere del PC): nome → tasto, intervalli, gradi della scala, tonalità e accordi.
// Parte di trainer.js (logica pura, nessun accesso a DOM, MIDI o audio): usa Teoria (noteAbove, scaleNotes, tonalità, nomi) e Accordi (tipi di accordo).
(function (factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./note.js'), require('./tipi-accordo.js'), require('./teoria.js'));
  else { const P = (window.TrainerParts = window.TrainerParts || {}); P['quiz'] = factory(P['note'], P['tipi-accordo'], P['teoria']); }
})(function (note, tipiAccordo, teoria) {
  'use strict';

  const { mod12, noteNameBoth, noteNameItBoth } = { ...note.api, ...note.shared };
  const { CHORD_TYPES } = { ...tipiAccordo.api, ...tipiAccordo.shared };
  const { noteAbove, intervalName, intervalSemitones, scaleNotes, majorKeyOf, relativeMinor, syllableOf, chordRootName } = { ...teoria.api, ...teoria.shared };

  const QUIZ_KINDS = ['name', 'interval', 'degree', 'key', 'chord'];
  const QUIZ_KIND_IT = { name: 'Dal nome al tasto', interval: 'Intervalli', degree: 'Gradi della scala', key: 'Tonalità', chord: 'Accordi' };
  // Intervalli proposti (numero, qualità): quelli che si usano di più, fino all'ottava.
  const QUIZ_INTERVALS = [[2, 'M'], [2, 'm'], [3, 'M'], [3, 'm'], [4, 'P'], [5, 'P'], [6, 'M'], [6, 'm'], [7, 'M'], [7, 'm'], [8, 'P']];
  const QUIZ_CHORDS = ['maj', 'min', 'dim', 'aug', '7', 'maj7', 'm7'];
  const ORD_IT = ['', '', '2°', '3°', '4°', '5°', '6°', '7°'];
  const pick = (rng, list) => list[Math.floor(rng() * list.length) % list.length];
  const sortedUnique = (xs) => [...new Set(xs)].sort((a, b) => a - b);

  const MAKE = {
    // «Suona Fa♯3»: il tasto per nome (l'ottava conta con la pianola).
    name(rng) {
      const midi = 40 + Math.floor(rng() * 45);
      return { prompt: `Suona ${noteNameItBoth(midi)}`, label: noteNameBoth(midi), answer: { pcs: [mod12(midi)], midi }, meta: { midi } };
    },
    // «Da Do4 sali di una terza maggiore»: la nota di arrivo, con l'ottava.
    interval(rng) {
      for (let tries = 0; tries < 50; tries++) {
        const from = 36 + Math.floor(rng() * 49), [number, quality] = pick(rng, QUIZ_INTERVALS), semis = intervalSemitones(number, quality);
        if (from + semis > 96) continue;
        return { prompt: `Da ${noteNameItBoth(from)} sali di una ${intervalName(number, quality)}: suona la nota di arrivo`, label: `${intervalName(number, quality)} sopra ${noteNameBoth(from)}: ${noteNameBoth(from + semis)}`, answer: { pcs: [mod12(from + semis)], midi: from + semis }, meta: { from, number, quality } };
      }
      throw new Error('nessun intervallo possibile');
    },
    // «Suona il 5° grado della scala di Sol maggiore»: la nota, in qualunque ottava.
    degree(rng) {
      const minor = rng() < 0.4, fifths = Math.floor(rng() * 11) - 5, major = majorKeyOf(fifths), tonic = minor ? relativeMinor(major) : major;
      const degree = 2 + Math.floor(rng() * 6), n = scaleNotes(tonic, minor ? 'minNat' : 'maj').notes[degree - 1];
      return { prompt: `Suona il ${ORD_IT[degree]} grado della scala di ${syllableOf(tonic)} ${minor ? 'minore' : 'maggiore'} (${tonic}${minor ? 'm' : ''})`, label: `${n.name} (${n.nameIt})`, answer: { pcs: [n.pc] }, meta: { tonic, minor, degree } };
    },
    // Tonalità e armatura: la tonica di una tonalità maggiore dal numero di diesis/bemolli, o la relativa minore di una maggiore.
    key(rng) {
      if (rng() < 0.5) {
        const f = (1 + Math.floor(rng() * 6)) * (rng() < 0.5 ? -1 : 1), major = majorKeyOf(f), count = Math.abs(f);
        return { prompt: `Suona la tonica della tonalità maggiore con ${count} ${f > 0 ? 'diesis' : count === 1 ? 'bemolle' : 'bemolli'}`, label: `${major} (${syllableOf(major)})`, answer: { pcs: [mod12(noteAbove(major + '4', 1, 'P').midi)] }, meta: { count, fifths: f } };
      }
      const f = Math.floor(rng() * 11) - 5, major = majorKeyOf(f), minor = relativeMinor(major);
      return { prompt: `Suona la tonica della relativa minore di ${syllableOf(major)} maggiore (${major})`, label: `${minor} (${syllableOf(minor)})`, answer: { pcs: [mod12(noteAbove(minor + '4', 1, 'P').midi)] }, meta: { count: 0, fifths: f } };
    },
    // Un accordo di tipo e tonica dati: tutte le note, in qualunque ottava e ordine.
    chord(rng) {
      const root = Math.floor(rng() * 12), id = pick(rng, QUIZ_CHORDS), type = CHORD_TYPES.find((c) => c.id === id), name = chordRootName(root);
      return { prompt: `Suona l'accordo ${name}${type.suffix} (${syllableOf(name)} ${type.nameIt}): tutte le note`, label: `${name}${type.suffix}`, answer: { pcs: sortedUnique(type.intervals.map((v) => mod12(root + v))) }, meta: { root, type: type.id } };
    },
  };

  // `count` domande dei tipi in `kinds` (mai la stessa due volte di seguito). rng: funzione in [0,1) (default Math.random).
  // Domanda: { kind, prompt, label (la risposta, da mostrare dopo), answer: { pcs: [classi di altezza], midi? (solo se serve l'ottava esatta con la pianola) }, meta }.
  function quizQuestions({ kinds, count, rng = Math.random }) {
    if (!Array.isArray(kinds) || !kinds.length || !kinds.every((k) => QUIZ_KINDS.includes(k))) throw new Error('tipo di domanda non valido: ' + kinds);
    if (!Number.isInteger(count) || count < 1 || count > 500) throw new Error('numero di domande non valido: ' + count);
    const out = [];
    while (out.length < count) {
      const kind = kinds[Math.floor(rng() * kinds.length) % kinds.length], q = { kind, ...MAKE[kind](rng) };
      if (out.length && out[out.length - 1].prompt === q.prompt) continue;
      out.push(q);
    }
    return out;
  }

  // Una prova di quiz: una domanda alla volta. Un tasto fuori dalla risposta è un errore (e un accordo a metà ricomincia); con la pianola, se la domanda vuole l'ottava (answer.midi), il nome giusto in un'altra ottava è un errore a parte.
  // I ms di ogni domanda contano da quando è comparsa, errori compresi.
  class QuizSession {
    constructor(questions, t0) {
      if (!questions.length) throw new Error('serve almeno una domanda');
      this.questions = questions; this.index = 0; this.finished = false; this.t0 = t0; this.shownAt = t0; this.lastT = t0; this.octaveErrors = 0; this.have = new Set();
      this.results = questions.map(() => ({ status: 'pending', wrongs: [], ms: undefined }));
    }
    press(ans, t) {
      if (this.finished) return { type: 'ignored' };
      const q = this.questions[this.index], r = this.results[this.index], i = this.index;
      const pc = ans.midi !== undefined ? mod12(ans.midi) : ans.pc, inSet = q.answer.pcs.includes(pc);
      const octaveOk = !(q.answer.midi !== undefined && ans.midi !== undefined && ans.midi !== q.answer.midi);
      if (!inSet || !octaveOk) {
        r.wrongs.push(pc); r.status = 'wrong'; this.have = new Set();
        if (inSet) this.octaveErrors++;
        return { type: 'wrong', index: i, givenPc: pc, octave: inSet };
      }
      this.have.add(pc);
      if (this.have.size < q.answer.pcs.length) return { type: 'partial', index: i, have: this.have.size, need: q.answer.pcs.length };
      r.ms = t - this.shownAt; r.status = r.wrongs.length ? 'wrong' : 'ok';
      this.shownAt = this.lastT = t; this.index++; this.have = new Set();
      if (this.index >= this.questions.length) this.finished = true;
      return { type: 'ok', index: i, ms: r.ms };
    }
    // Si arrende: la risposta si mostra e la domanda conta come sbagliata (ms compresi).
    skip(t) {
      if (this.finished) return { type: 'ignored' };
      const r = this.results[this.index], i = this.index;
      r.ms = t - this.shownAt; r.status = 'wrong'; r.skipped = true;
      this.shownAt = this.lastT = t; this.index++; this.have = new Set();
      if (this.index >= this.questions.length) this.finished = true;
      return { type: 'skipped', index: i, ms: r.ms };
    }
    // total, done, firstTry, percent (sulle domande fatte), mistakes, octaveErrors, tempi, byKind: { tipo: { n, firstTry, avgMs } } e hardest: le 3 domande più difficili (più errori, poi più lente) con almeno un errore.
    summary() {
      const done = this.results.map((r, i) => ({ r, i })).filter((x) => x.r.ms !== undefined), byKind = {};
      for (const { r, i } of done) {
        const b = byKind[this.questions[i].kind] || (byKind[this.questions[i].kind] = { n: 0, firstTry: 0, ms: 0 });
        b.n++; b.ms += r.ms; if (r.status === 'ok') b.firstTry++;
      }
      for (const k of Object.keys(byKind)) byKind[k] = { n: byKind[k].n, firstTry: byKind[k].firstTry, avgMs: Math.round(byKind[k].ms / byKind[k].n) };
      const firstTry = done.filter((x) => x.r.status === 'ok').length;
      return {
        total: this.questions.length, done: done.length, firstTry, percent: done.length ? Math.round((firstTry / done.length) * 100) : 0,
        mistakes: this.results.reduce((s, r) => s + r.wrongs.length, 0), octaveErrors: this.octaveErrors, skipped: this.results.filter((r) => r.skipped).length,
        totalMs: this.lastT - this.t0, avgMs: done.length ? Math.round(done.reduce((s, x) => s + x.r.ms, 0) / done.length) : 0, byKind,
        hardest: done.filter((x) => x.r.wrongs.length || x.r.skipped).sort((a, b) => b.r.wrongs.length - a.r.wrongs.length || b.r.ms - a.r.ms).slice(0, 3).map((x) => ({ index: x.i, prompt: this.questions[x.i].prompt, label: this.questions[x.i].label, wrongs: x.r.wrongs.length, skipped: !!x.r.skipped, ms: x.r.ms })),
      };
    }
  }

  return {
    api: { QUIZ_KINDS, QUIZ_KIND_IT, quizQuestions, QuizSession },
    shared: {},
  };
});
