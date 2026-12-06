// «Batti il ritmo» (scheda Ripasso): un ritmo scritto su un rigo, da battere su un tasto qualunque (pianola o tastiera del PC) a tempo col click, senza pensare alle note.
// Parte di trainer.js (logica pura, nessun accesso a DOM, MIDI o audio): non dipende da altre parti.
(function (factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else { const P = (window.TrainerParts = window.TrainerParts || {}); P['ritmo'] = factory(); }
})(function () {
  'use strict';

  // Durate (in quarti) ammesse per livello: 1 = semibrevi, minime, semiminime e pause; 2 = anche crome a coppie; 3 = anche semiminime col punto, sincopi e pause di croma.
  const RHYTHM_LEVELS = { 1: [1, 2, 4], 2: [0.5, 1, 2, 4], 3: [0.5, 1, 1.5, 2, 4] };
  const VEX = { 4: 'w', 2: 'h', 1: 'q', 0.5: '8', 1.5: 'qd', 3: 'hd' };
  const rhythmVex = (beats) => { if (!VEX[beats]) throw new Error('durata senza figura: ' + beats); return VEX[beats]; };
  const BAR = 4;

  // Gruppi di figure da mettere in una battuta: [durata, pausa?]. «at» dice dove (in quarti dall'inizio della battuta) può cominciare il gruppo: 'any' o 'even' (battiti 1 e 3).
  const TOKENS = {
    1: [{ at: 'any', w: 6, f: [[1, 0]] }, { at: 'any', w: 3, f: [[1, 1]] }, { at: 'even', w: 3, f: [[2, 0]] }, { at: 'even', w: 1, f: [[2, 1]] }, { at: 'start', w: 1, f: [[4, 0]] }],
    2: [{ at: 'any', w: 4, f: [[1, 0]] }, { at: 'any', w: 2, f: [[1, 1]] }, { at: 'any', w: 4, f: [[0.5, 0], [0.5, 0]] }, { at: 'even', w: 3, f: [[2, 0]] }, { at: 'even', w: 1, f: [[2, 1]] }, { at: 'start', w: 1, f: [[4, 0]] }],
    3: [{ at: 'any', w: 4, f: [[1, 0]] }, { at: 'any', w: 2, f: [[1, 1]] }, { at: 'any', w: 3, f: [[0.5, 0], [0.5, 0]] }, { at: 'any', w: 3, f: [[1.5, 0], [0.5, 0]] },
      { at: 'any', w: 3, f: [[0.5, 0], [1, 0], [0.5, 0]] }, { at: 'any', w: 2, f: [[0.5, 1], [0.5, 0]] }, { at: 'any', w: 2, f: [[2, 0]] }, { at: 'any', w: 1, f: [[2, 1]] }, { at: 'start', w: 1, f: [[4, 0]] }],
  };

  // `bars` battute da 4 quarti. Ogni battuta ha almeno una nota da battere e si comincia sempre con una nota. rng: funzione in [0,1) (default Math.random).
  // Ritorna [{ beat, beats, rest, vex }] in ordine, `beat` in quarti dall'inizio.
  function rhythmPattern({ bars, level, rng = Math.random }) {
    if (!TOKENS[level]) throw new Error('livello non valido: ' + level);
    if (!Number.isInteger(bars) || bars < 1 || bars > 64) throw new Error('battute non valide: ' + bars);
    const out = [];
    for (let b = 0; b < bars; b++) {
      const bar = [];
      let pos = 0;
      while (pos < BAR) {
        const fits = TOKENS[level].filter((t) => {
          const len = t.f.reduce((s, x) => s + x[0], 0);
          return pos + len <= BAR && (t.at === 'any' || (t.at === 'even' && pos % 2 === 0) || (t.at === 'start' && pos === 0)) && !(b === 0 && pos === 0 && t.f[0][1]);
        });
        let r = rng() * fits.reduce((s, t) => s + t.w, 0), pick = fits[fits.length - 1];
        for (const t of fits) { r -= t.w; if (r < 0) { pick = t; break; } }
        for (const [beats, rest] of pick.f) { bar.push({ beat: b * BAR + pos, beats, rest: !!rest, vex: rhythmVex(beats) }); pos += beats; }
      }
      if (bar.every((e) => e.rest)) bar[0].rest = false;
      out.push(...bar);
    }
    return out;
  }

  // Una prova: ogni colpo (t in ms, stesso orologio di startMs = istante del primo battito del ritmo, dopo la conta) va alla figura da battere più vicina ancora in attesa, se sta entro la finestra (metà della distanza minima tra due figure, almeno tolMs);
  // altrimenti è «extra». ok = entro tolMs, early/late oltre. Le figure non battute entro la finestra sono missed. Le pause non si battono.
  class RhythmSession {
    constructor(events, { beatMs, startMs, tolMs }) {
      this.targets = events.filter((e) => !e.rest);
      if (!this.targets.length) throw new Error('serve almeno una figura da battere');
      this.beatMs = beatMs; this.startMs = startMs; this.tolMs = tolMs; this.extras = 0;
      let gap = Infinity;
      for (let i = 1; i < this.targets.length; i++) gap = Math.min(gap, (this.targets[i].beat - this.targets[i - 1].beat) * beatMs);
      this.windowMs = Math.max(tolMs, gap === Infinity ? beatMs / 2 : gap / 2);
      this.results = this.targets.map(() => ({ status: 'pending', offsetMs: null }));
    }
    timeOf(i) { return this.startMs + this.targets[i].beat * this.beatMs; }
    get finished() { return this.results.every((r) => r.status !== 'pending'); }
    tick(now) {
      let changed = false;
      this.results.forEach((r, i) => { if (r.status === 'pending' && now > this.timeOf(i) + this.windowMs) { r.status = 'missed'; changed = true; } });
      return changed;
    }
    press(now) {
      if (now < this.startMs - this.beatMs / 2) return { type: 'ignored' };
      this.tick(now);
      let best = -1;
      this.results.forEach((r, i) => { if (r.status === 'pending' && Math.abs(now - this.timeOf(i)) <= this.windowMs && (best < 0 || Math.abs(now - this.timeOf(i)) < Math.abs(now - this.timeOf(best)))) best = i; });
      if (best < 0) { this.extras++; return { type: 'extra' }; }
      const r = this.results[best];
      r.offsetMs = now - this.timeOf(best);
      r.status = Math.abs(r.offsetMs) <= this.tolMs ? 'ok' : r.offsetMs < 0 ? 'early' : 'late';
      return { type: r.status, index: best, offsetMs: r.offsetMs };
    }
  }

  // Riepilogo: conteggi per stato, colpi in più, scarto medio (negativo = in anticipo) e dispersione (deviazione standard degli scarti: quanto sei regolare); null se non c'è nessun colpo preso.
  function rhythmSummary(session) {
    const s = { total: session.results.length, ok: 0, early: 0, late: 0, missed: 0, pending: 0, extra: session.extras, meanOffsetMs: null, spreadMs: null };
    const offs = [];
    for (const r of session.results) { s[r.status]++; if (r.offsetMs !== null) offs.push(r.offsetMs); }
    if (offs.length) {
      s.meanOffsetMs = offs.reduce((a, x) => a + x, 0) / offs.length;
      s.spreadMs = Math.sqrt(offs.reduce((a, x) => a + (x - s.meanOffsetMs) ** 2, 0) / offs.length);
    }
    return s;
  }
  // Punteggio: a tempo = 1, presto o tardi = 0,5, mancata = 0, ogni colpo in più toglie 0,25; mai sotto 0 né sopra 100.
  const RHYTHM_GRADE = { PARTIAL: 0.5, EXTRA: 0.25 };
  function rhythmGrade(sum) {
    if (!sum.total) return { percent: 0 };
    const pts = sum.ok + RHYTHM_GRADE.PARTIAL * (sum.early + sum.late) - RHYTHM_GRADE.EXTRA * sum.extra;
    return { percent: Math.max(0, Math.min(100, Math.round((100 * pts) / sum.total))) };
  }

  return {
    api: { RHYTHM_LEVELS, rhythmVex, rhythmPattern, RhythmSession, rhythmSummary, rhythmGrade },
    shared: {},
  };
});
