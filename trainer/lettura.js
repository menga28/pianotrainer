// «Leggi le note» (scheda Ripasso): note da leggere sul rigo e da premere (pianola, o lettera sulla tastiera del PC), con la valutazione «Aspetta la nota giusta» e il riepilogo.
// Parte di trainer.js (logica pura, nessun accesso a DOM, MIDI o audio): non dipende da altre parti (le usa trainer/progressi.js per il registro delle letture).
(function (factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else { const P = (window.TrainerParts = window.TrainerParts || {}); P['lettura'] = factory(); }
})(function () {
  'use strict';

  const LETTERS = ['c', 'd', 'e', 'f', 'g', 'a', 'b'];
  const PC = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
  const SYL = { c: 'Do', d: 'Re', e: 'Mi', f: 'Fa', g: 'Sol', a: 'La', b: 'Si' };
  const ACC_PC = { '': 0, '#': 1, b: -1 };
  // Estremi (MIDI, note naturali) per chiave. «staff»: dal rigo più basso allo spazio sopra il più alto (più un paio di note sotto/sopra per il basso/violino che si aprono); «wide»: con tagli addizionali.
  const READ_RANGES = {
    staff: { treble: [64, 77], bass: [43, 57] }, // E4–F5, G2–A3
    wide: { treble: [60, 81], bass: [40, 64] },  // C4–A5, E2–E4
  };
  const midiOf = (letter, acc, octave) => 12 * (octave + 1) + PC[letter] + ACC_PC[acc];
  const vexKey = (n) => `${n.letter}${n.acc}/${n.octave}`;
  // E#, B#, Cb, Fb esistono ma si leggono male: non si generano.
  const accOk = (letter, acc) => !((acc === '#' && 'eb'.includes(letter)) || (acc === 'b' && 'cf'.includes(letter)));

  // `count` note da leggere. clef: 'treble' | 'bass' | 'both' (a righe da `perRow` note, violino poi basso, ogni rigo con una sola chiave); range: chiave di READ_RANGES; accidentals: anche diesis e bemolli (circa 40%); rng: funzione in [0,1) (default Math.random); weights: { midi: peso } da T.readingWeights (le note con peso alto escono più spesso: scarto una nota con probabilità peso/READ_WEIGHT_MAX, quindi le altre escono ancora). Mai la stessa nota (stesso tasto) due volte di seguito.
  function readingNotes({ clef, count, accidentals = false, range, perRow = 8, rng = Math.random, weights = {} }) {
    if (!['treble', 'bass', 'both'].includes(clef)) throw new Error('chiave non valida: ' + clef);
    if (!READ_RANGES[range]) throw new Error('estensione non valida: ' + range);
    const pool = {};
    for (const c of ['treble', 'bass']) {
      const [lo, hi] = READ_RANGES[range][c];
      pool[c] = [];
      for (let oct = Math.floor(lo / 12) - 1; oct <= Math.floor(hi / 12); oct++) for (const l of LETTERS) { const m = midiOf(l, '', oct); if (m >= lo && m <= hi) pool[c].push({ letter: l, octave: oct }); }
    }
    const out = [];
    for (let i = 0; i < count; i++) {
      const c = clef === 'both' ? (Math.floor(i / perRow) % 2 === 0 ? 'treble' : 'bass') : clef, prev = out.length ? out[out.length - 1].midi : -1;
      let n;
      for (let tries = 0; ; tries++) {
        const p = pool[c][Math.floor(rng() * pool[c].length) % pool[c].length], r = accidentals ? rng() : 0;
        let acc = r < 0.6 ? '' : r < 0.8 ? '#' : 'b';
        if (!accOk(p.letter, acc)) acc = '';
        n = { clef: c, letter: p.letter, acc, octave: p.octave, midi: midiOf(p.letter, acc, p.octave) };
        if (n.midi !== prev && (tries > 30 || rng() * READ_WEIGHT_MAX < (weights[n.midi] || 1))) break;
        if (tries > 50) { const k = (pool[c].findIndex((x) => x.letter === p.letter && x.octave === p.octave) + 1) % pool[c].length; n = { clef: c, ...pool[c][k], acc: '', midi: midiOf(pool[c][k].letter, '', pool[c][k].octave) }; if (n.midi !== prev) break; }
      }
      n.key = vexKey(n);
      out.push(n);
    }
    return out;
  }

  // La pianola vuole il tasto esatto (ottava compresa); la tastiera del PC ha solo il nome della nota ({ pc }), quindi vale in qualunque ottava. Eb e D# sono lo stesso tasto.
  function readingAnswerOk(note, ans) {
    if (ans.midi !== undefined) return ans.midi === note.midi;
    return ans.pc === note.midi % 12;
  }

  // Un tasto del PC come nome di nota: la lettera (c d e f g a b, maiuscola o minuscola, anche con il blocco maiuscole) è il naturale; Maiusc + lettera = diesis; prima della lettera «#» o «+» = diesis, «-» = bemolle (il prefisso vince su Maiusc). Ritorna { type: 'acc', acc }, { type: 'note', pc, text } o null.
  // Non è la mappa «a w s e d f t g…» che suona il pianoforte: qui la lettera è il nome della nota, qualunque ottava.
  function readingKey(key, shift, pending) {
    if (key === '#' || key === '+') return { type: 'acc', acc: '#' };
    if (key === '-') return { type: 'acc', acc: 'b' };
    const l = typeof key === 'string' && key.length === 1 ? key.toLowerCase() : '';
    if (!(l in PC)) return null;
    const acc = pending || (shift ? '#' : '');
    return { type: 'note', pc: (PC[l] + ACC_PC[acc] + 12) % 12, text: l.toUpperCase() + acc };
  }

  const readingLabel = (n) => `${n.letter.toUpperCase()}${n.acc}${n.octave} (${SYL[n.letter]}${n.acc}${n.octave})`;
  const NAMES_PC = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

  // Una prova di lettura: le note in ordine, una alla volta. Una nota sbagliata non fa avanzare (si ritenta) ma la nota resta segnata come sbagliata; i ms di ogni nota contano da quando è diventata quella corrente, errori compresi. `t0` = istante in cui compare la prima nota.
  class ReadSession {
    constructor(notes, t0) {
      if (!notes.length) throw new Error('servono almeno una nota');
      this.notes = notes; this.index = 0; this.finished = false; this.t0 = t0; this.shownAt = t0; this.lastT = t0; this.octaveErrors = 0;
      this.results = notes.map(() => ({ status: 'pending', wrongs: [], ms: undefined }));
    }
    press(ans, t) {
      if (this.finished) return { type: 'ignored' };
      const note = this.notes[this.index], r = this.results[this.index], i = this.index;
      if (readingAnswerOk(note, ans)) {
        r.ms = t - this.shownAt; r.status = r.wrongs.length ? 'wrong' : 'ok';
        this.shownAt = this.lastT = t; this.index++;
        if (this.index >= this.notes.length) this.finished = true;
        return { type: 'ok', index: i, ms: r.ms };
      }
      const givenPc = ans.midi !== undefined ? ans.midi % 12 : ans.pc, expectedPc = note.midi % 12;
      r.wrongs.push(givenPc); r.status = 'wrong';
      if (givenPc === expectedPc) this.octaveErrors++;
      return { type: 'wrong', index: i, expectedPc, givenPc };
    }
    summary() {
      const done = this.results.map((r, i) => ({ r, i })).filter((x) => x.r.ms !== undefined);
      const firstTry = done.filter((x) => x.r.status === 'ok').length;
      const conf = new Map();
      this.results.forEach((r, i) => {
        const n = this.notes[i], exp = n.letter.toUpperCase() + n.acc;
        r.wrongs.filter((g) => g !== n.midi % 12).forEach((g) => { const k = exp + '>' + NAMES_PC[g]; conf.set(k, { expected: exp, given: NAMES_PC[g], n: (conf.get(k)?.n || 0) + 1 }); });
      });
      return {
        total: this.notes.length, done: done.length, firstTry,
        percent: done.length ? Math.round((firstTry / done.length) * 100) : 0,
        mistakes: this.results.reduce((s, r) => s + r.wrongs.length, 0),
        octaveErrors: this.octaveErrors,
        totalMs: this.lastT - this.t0,
        avgMs: done.length ? Math.round(done.reduce((s, x) => s + x.r.ms, 0) / done.length) : 0,
        confusions: [...conf.values()].sort((a, b) => b.n - a.n),
        slowest: done.map((x) => ({ index: x.i, ms: x.r.ms })).sort((a, b) => b.ms - a.ms).slice(0, 3),
      };
    }
  }


  // Registro delle letture (progress.reading, vedi trainer/progressi.js): una voce per prova, per vedere la velocità nel tempo. Si registrano anche le prove fermate, se con almeno READ_MIN_DONE note fatte (avgMs è per nota, quindi si confronta con le altre).
  // Voce: { at, clef, range, acc, done, complete, percent, avgMs, totalMs, mistakes, octaveErrors, slowest: [{ note, ms }] (le 3 più lente), confusions: [{ expected, given, n }] (le prime 10), per: [[midi, ms, tasti sbagliati]] per ogni nota fatta (serve alla lettura adattiva) }.
  const READ_WEIGHT_MAX = 5, READ_PER_MAX = 64;
  const READ_MAX = 300, READ_MIN_DONE = 4, READ_TREND = 5;
  const isInt = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
  const isNum = (v, lo, hi) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
  const isStr = (v, max) => typeof v === 'string' && v.length > 0 && v.length <= max;
  function cleanReadRun(r) {
    if (!r || typeof r !== 'object' || typeof r.at !== 'string' || r.at.length > 40 || Number.isNaN(Date.parse(r.at))) return null;
    if (!['treble', 'bass', 'both'].includes(r.clef) || !READ_RANGES[r.range] || typeof r.acc !== 'boolean' || typeof r.complete !== 'boolean') return null;
    if (!isInt(r.done, 1, 1000) || !isNum(r.percent, 0, 100) || !isNum(r.avgMs, 0, 3.6e6) || !isNum(r.totalMs, 0, 1e9) || !isInt(r.mistakes, 0, 1e6) || !isInt(r.octaveErrors, 0, 1e6)) return null;
    const slowest = (Array.isArray(r.slowest) ? r.slowest : []).filter((x) => x && isStr(x.note, 24) && isNum(x.ms, 0, 3.6e6)).slice(0, 3).map((x) => ({ note: x.note, ms: x.ms }));
    const confusions = (Array.isArray(r.confusions) ? r.confusions : []).filter((x) => x && isStr(x.expected, 3) && isStr(x.given, 3) && isInt(x.n, 1, 1e6)).slice(0, 10).map((x) => ({ expected: x.expected, given: x.given, n: x.n }));
    const per = (Array.isArray(r.per) ? r.per : []).filter((x) => Array.isArray(x) && x.length === 3 && isInt(x[0], 0, 127) && isNum(x[1], 0, 3.6e6) && isInt(x[2], 0, 1000)).slice(0, READ_PER_MAX).map((x) => [x[0], x[1], x[2]]);
    return { at: r.at, clef: r.clef, range: r.range, acc: r.acc, done: r.done, complete: r.complete, percent: r.percent, avgMs: r.avgMs, totalMs: r.totalMs, mistakes: r.mistakes, octaveErrors: r.octaveErrors, slowest, confusions, per };
  }
  // La voce di registro di una prova (summary = ReadSession.summary(), opts = { clef, range, accidentals }); null se le note fatte sono poche.
  function readRun({ summary, notes, opts, complete, at, results }) {
    if (summary.done < READ_MIN_DONE) return null;
    const perNote = (results || []).map((r, i) => (r.ms === undefined ? null : [notes[i].midi, Math.round(r.ms), r.wrongs.length])).filter(Boolean);
    return cleanReadRun({
      at, clef: opts.clef, range: opts.range, acc: !!opts.accidentals, done: summary.done, complete: !!complete, percent: summary.percent, avgMs: summary.avgMs, totalMs: Math.round(summary.totalMs),
      mistakes: summary.mistakes, octaveErrors: summary.octaveErrors,
      slowest: summary.slowest.map((x) => ({ note: readingLabel(notes[x.index]), ms: Math.round(x.ms) })),
      confusions: summary.confusions.map((c) => ({ expected: c.expected, given: c.given, n: c.n })),
      per: perNote,
    });
  }
  // Pesi per la lettura adattiva: per ogni nota (midi) vista nello storico, 1 + 3 × quota di prove con errori + 1,5 × quanto è più lenta della media, al massimo READ_WEIGHT_MAX; le prove più recenti contano di più (peso × 0,9 a ogni prova indietro). Le note mai viste non hanno peso (valgono 1). Vuoto senza storico.
  function readingWeights(list) {
    const rows = list.filter((r) => r && Array.isArray(r.per)).sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0)), acc = {};
    let sumMs = 0, sumW = 0;
    rows.forEach((r, i) => {
      const w = Math.pow(0.9, rows.length - 1 - i);
      for (const [m, ms, wr] of r.per) { const a = acc[m] || (acc[m] = { w: 0, ms: 0, bad: 0 }); a.w += w; a.ms += w * ms; a.bad += wr > 0 ? w : 0; sumMs += w * ms; sumW += w; }
    });
    const out = {}, mean = sumW ? sumMs / sumW : 0;
    for (const m of Object.keys(acc)) {
      const a = acc[m], slow = mean ? Math.max(0, a.ms / a.w / mean - 1) : 0;
      out[m] = Math.min(READ_WEIGHT_MAX, Math.max(1, 1 + 3 * (a.bad / a.w) + 1.5 * slow));
    }
    return out;
  }
  // Andamento: la media dei tempi per nota delle ultime READ_TREND prove contro le READ_TREND precedenti, solo con le stesse impostazioni (same = { clef, range, accidentals }; null = tutte). null senza prove; before è null con una sola prova; change = (ultime − precedenti) / precedenti, negativo = più veloce.
  function readingTrend(list, same) {
    const rows = list.filter((r) => !same || (r.clef === same.clef && r.range === same.range && r.acc === !!same.accidentals)).sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
    if (!rows.length) return null;
    const avg = (xs) => ({ n: xs.length, avgMs: xs.reduce((s, x) => s + x.avgMs, 0) / xs.length, percent: xs.reduce((s, x) => s + x.percent, 0) / xs.length });
    const k = Math.min(READ_TREND, Math.ceil(rows.length / 2)), recent = avg(rows.slice(-k)), older = rows.slice(Math.max(0, rows.length - k - READ_TREND), rows.length - k);
    const before = older.length ? avg(older) : null;
    return { recent, before, change: before && before.avgMs > 0 ? (recent.avgMs - before.avgMs) / before.avgMs : null };
  }

  // Punti del grafico dell'andamento: una lettura per punto { at, avgMs, percent, done, complete }, in ordine di data, solo con le stesse impostazioni (same = { clef, range, accidentals }; null = tutte), al massimo le ultime READ_CHART_MAX.
  const READ_CHART_MAX = 60;
  function readingSeries(list, same) {
    return list.filter((r) => !same || (r.clef === same.clef && r.range === same.range && r.acc === !!same.accidentals))
      .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0)).slice(-READ_CHART_MAX)
      .map((r) => ({ at: r.at, avgMs: r.avgMs, percent: r.percent, done: r.done, complete: r.complete }));
  }

  return {
    api: { READ_CHART_MAX, readingSeries, READ_RANGES, readingNotes, readingAnswerOk, readingKey, readingLabel, ReadSession, READ_MAX, READ_MIN_DONE, READ_WEIGHT_MAX, cleanReadRun, readRun, readingTrend, readingWeights },
    shared: {},
  };
});
