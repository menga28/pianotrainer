// Logica pura di Pianotrainer: nessun accesso a DOM, MIDI o audio, così si prova con node.
(function (root) {
  'use strict';

  const NAMES_IT = ['Do', 'Do#', 'Re', 'Re#', 'Mi', 'Fa', 'Fa#', 'Sol', 'Sol#', 'La', 'La#', 'Si'];
  const STEP = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
  const BEATS = { w: 4, h: 2, q: 1, '8': 0.5, '16': 0.25 };

  function noteName(midi) {
    return NAMES_IT[midi % 12] + (Math.floor(midi / 12) - 1);
  }

  // Token: "g4/q", "f#4/8", "bb3/h", "c4/q." (puntata), "r/q" (pausa).
  function parseToken(tok) {
    const [p, d] = tok.split('/');
    if (!d) throw new Error('durata mancante: ' + tok);
    const dotted = d.endsWith('.');
    const dur = dotted ? d.slice(0, -1) : d;
    if (!(dur in BEATS)) throw new Error('durata sconosciuta: ' + tok);
    const beats = BEATS[dur] * (dotted ? 1.5 : 1);
    if (p === 'r') return { rest: true, midi: null, key: 'b/4', dur, dotted, beats };
    const m = /^([a-g])(#|b)?(\d)$/.exec(p);
    if (!m) throw new Error('nota non valida: ' + tok);
    const acc = m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0;
    const midi = 12 * (Number(m[3]) + 1) + STEP[m[1]] + acc;
    return { rest: false, midi, key: m[1] + (m[2] || '') + '/' + m[3], acc: m[2] || '', dur, dotted, beats };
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

  // Modalità «aspetta»: il cursore avanza solo con la nota giusta.
  class WaitSession {
    constructor(targets) {
      this.targets = targets;
      this.index = 0;
      this.results = targets.map(() => ({ status: 'pending', offsetMs: null, wrong: [] }));
    }
    get finished() {
      return this.index >= this.targets.length;
    }
    tick() {
      return false;
    }
    press(midi) {
      if (this.finished) return { type: 'extra' };
      const exp = this.targets[this.index];
      if (midi !== exp.midi) {
        this.results[this.index].wrong.push(midi);
        return { type: 'wrong', index: this.index, expected: exp.midi };
      }
      this.results[this.index].status = 'ok';
      this.index++;
      return { type: 'ok', index: this.index - 1 };
    }
  }

  // Modalità «a tempo»: ogni nota ha un istante atteso (startMs = istante del primo battito dell'esercizio).
  // Gli istanti sono in millisecondi sullo stesso orologio di performance.now() / timeStamp MIDI.
  class TimedSession {
    constructor(targets, { bpm, startMs, tolMs }) {
      this.targets = targets;
      this.beatMs = 60000 / bpm;
      this.startMs = startMs;
      this.tolMs = tolMs;
      this.results = targets.map(() => ({ status: 'pending', offsetMs: null, wrong: [] }));
    }
    get finished() {
      return this.results.every((r) => r.status !== 'pending');
    }
    timeOf(i) {
      return this.startMs + this.targets[i].beat * this.beatMs;
    }
    // Oltre questo ritardo dalla nota attesa, la nota è considerata mancata.
    _expireMs(i) {
      const next = this.targets[i + 1];
      const gap = next ? next.beat - this.targets[i].beat : this.targets[i].beats;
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
        } else break;
      }
      return changed;
    }
    press(midi, now) {
      if (now < this.startMs - this.beatMs / 2) return { type: 'ignored' }; // conta iniziale
      this.tick(now);
      const i = this.results.findIndex((r) => r.status === 'pending');
      if (i < 0) return { type: 'extra' };
      const exp = this.targets[i];
      const r = this.results[i];
      if (midi !== exp.midi) {
        r.wrong.push(midi);
        return { type: 'wrong', index: i, expected: exp.midi };
      }
      r.offsetMs = now - this.timeOf(i);
      r.status = Math.abs(r.offsetMs) <= this.tolMs ? 'ok' : r.offsetMs < 0 ? 'early' : 'late';
      return { type: r.status, index: i, offsetMs: r.offsetMs };
    }
  }

  function summary(session) {
    const s = { total: session.results.length, ok: 0, early: 0, late: 0, missed: 0, pending: 0, wrong: 0, meanOffsetMs: null };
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
    return s;
  }

  const api = { noteName, parseToken, parseExercise, targetsOf, WaitSession, TimedSession, summary };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Trainer = api;
})(typeof window !== 'undefined' ? window : globalThis);
