// Logica pura di Pianotrainer: nessun accesso a DOM, MIDI o audio, così si prova con node.
(function (root) {
  'use strict';

  const NAMES_IT = ['Do', 'Do#', 'Re', 'Re#', 'Mi', 'Fa', 'Fa#', 'Sol', 'Sol#', 'La', 'La#', 'Si'];
  const NAMES_EN = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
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

  function noteName(midi) {
    return NAMES_EN[midi % 12] + (Math.floor(midi / 12) - 1);
  }

  function noteNameIt(midi) {
    return NAMES_IT[midi % 12] + (Math.floor(midi / 12) - 1);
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

  // Tipi di accordo riconosciuti, in stato fondamentale: intervalli in semitoni dalla tonica (la nota più grave) e suffisso della sigla.
  const CHORD_TYPES = [
    { id: 'maj', suffix: '', nameIt: 'maggiore', intervals: [0, 4, 7] },
    { id: 'min', suffix: 'm', nameIt: 'minore', intervals: [0, 3, 7] },
    { id: 'dim', suffix: 'dim', nameIt: 'diminuito', intervals: [0, 3, 6] },
    { id: 'aug', suffix: 'aug', nameIt: 'aumentato', intervals: [0, 4, 8] },
    { id: 'sus2', suffix: 'sus2', nameIt: 'sospeso 2', intervals: [0, 2, 7] },
    { id: 'sus4', suffix: 'sus4', nameIt: 'sospeso 4', intervals: [0, 5, 7] },
    { id: '7', suffix: '7', nameIt: 'di settima (dominante)', intervals: [0, 4, 7, 10] },
    { id: 'maj7', suffix: 'maj7', nameIt: 'settima maggiore', intervals: [0, 4, 7, 11] },
    { id: 'm7', suffix: 'm7', nameIt: 'minore con settima', intervals: [0, 3, 7, 10] },
  ];

  // Sigla di un accordo in stato fondamentale ("C", "Am", "G7"); null per tutto il resto (rivolti, note raddoppiate, altri tipi), meglio nessun nome che uno sbagliato.
  function chordSymbol(midis) {
    if (midis.length < 3) return null;
    const s = midis.slice().sort((x, y) => x - y);
    const iv = s.map((m) => m - s[0]).join();
    const type = CHORD_TYPES.find((c) => c.intervals.join() === iv);
    return type ? NAMES_EN[s[0] % 12] + type.suffix : null;
  }

  // Le note di un accordo di quel tipo con la tonica data (MIDI); null se il tipo non esiste.
  function chordMidis(rootMidi, id) {
    const type = CHORD_TYPES.find((c) => c.id === id);
    return type ? type.intervals.map((v) => rootMidi + v) : null;
  }

  // Per la scheda Teoria: sigla, nome in italiano, note (lettere e sillabe, senza ottava) e MIDI; pc = tonica 0-11 (0 = C), base = MIDI del Do da cui parte la tonica (default 60 = Do centrale, 48 = ottava del basso).
  function chordInfo(pc, id, base = 60) {
    const midis = chordMidis(base + pc, id);
    if (!midis) return null;
    const type = CHORD_TYPES.find((c) => c.id === id);
    const strip = (n) => n.replace(/\d+$/, '');
    return {
      symbol: NAMES_EN[pc] + type.suffix, nameIt: NAMES_IT[pc] + ' ' + type.nameIt, midis,
      notes: midis.map((m) => strip(noteName(m))), notesIt: midis.map((m) => strip(noteNameIt(m))),
    };
  }

  // "C3+E3+G3": i nomi delle note da suonare insieme.
  function labelOf(midis) {
    return midis.map(noteName).join('+');
  }

  // Il gruppo da suonare ora: gli indici dei bersagli ancora pending sul primo battito rimasto (accordo e melodia insieme).
  function focusOf(targets, results) {
    const first = results.findIndex((r) => r.status === 'pending');
    if (first < 0) return [];
    return results.map((_, i) => i).filter((i) => results[i].status === 'pending' && targets[i].beat === targets[first].beat);
  }

  // Finestra entro cui le note di un accordo devono arrivare per contare «insieme» (ms).
  const CHORD_WINDOW_MS = 80;

  // Note lunghe (a tempo): da HOLD_MIN_BEATS battiti in su vanno tenute premute almeno HOLD_FRACTION della loro durata, dall'istante atteso; rilasciate prima non valgono.
  const HOLD_MIN_BEATS = 2;
  const HOLD_FRACTION = 0.75;

  // Toglie dalle note già premute di un bersaglio quelle più vecchie della finestra (senza istante non c'è finestra).
  function dropStale(r, now, windowMs) {
    if (!r.got || now === undefined) return;
    for (const [m, t] of r.got) if (now - t > windowMs) r.got.delete(m);
  }

  // Registra `midi` sul bersaglio (che lo contiene); ritorna true se ora ha tutte le sue note.
  function collect(target, r, midi, now) {
    if (target.midis.length === 1) return true;
    if (!r.got) r.got = new Map();
    r.got.set(midi, now === undefined ? 0 : now);
    return target.midis.every((m) => r.got.has(m));
  }

  // Le note ancora da suonare per completare il gruppo, senza doppioni.
  function missingOf(targets, results, group) {
    const out = [];
    group.forEach((i) => targets[i].midis.forEach((m) => { if (!(results[i].got && results[i].got.has(m)) && !out.includes(m)) out.push(m); }));
    return out;
  }

  // Risultati iniziali: le note prima di fromBeat (ripartenza da un punto) e da toBeat in poi (fine di un intervallo, esclusivo) sono 'skipped' e non contano.
  function initialResults(targets, fromBeat, toBeat = Infinity) {
    return targets.map((t) => ({ status: t.beat < fromBeat || t.beat >= toBeat ? 'skipped' : 'pending', offsetMs: null, wrong: [] }));
  }

  // Modalità «aspetta»: il cursore avanza solo con la nota giusta.
  // Un bersaglio può avere più note (accordo): conta quando le ha tutte entro chordMs; accordo e melodia dello stesso battito si risolvono in qualsiasi ordine.
  class WaitSession {
    constructor(targets, { chordMs = CHORD_WINDOW_MS, fromBeat = 0, toBeat = Infinity } = {}) {
      this.targets = targets;
      this.chordMs = chordMs;
      this.fromBeat = fromBeat;
      this.toBeat = toBeat;
      this.results = initialResults(targets, fromBeat, toBeat);
    }
    get index() {
      const i = this.results.findIndex((r) => r.status === 'pending');
      return i < 0 ? this.targets.length : i;
    }
    get finished() {
      return this.index >= this.targets.length;
    }
    tick() {
      return false;
    }
    release() {
      return null;
    }
    press(midi, now) {
      const group = focusOf(this.targets, this.results);
      if (!group.length) return { type: 'extra' };
      group.forEach((i) => dropStale(this.results[i], now, this.chordMs));
      const i = group.find((k) => this.targets[k].midis.includes(midi));
      if (i === undefined) {
        this.results[group[0]].wrong.push(midi);
        return { type: 'wrong', index: group[0], expected: missingOf(this.targets, this.results, group) };
      }
      if (!collect(this.targets[i], this.results[i], midi, now)) return { type: 'partial', index: i, missing: missingOf(this.targets, this.results, group) };
      this.results[i].status = 'ok';
      return { type: 'ok', index: i };
    }
  }

  // Modalità «a tempo»: ogni nota ha un istante atteso (startMs = istante del primo battito dell'esercizio).
  // Gli istanti sono in millisecondi sullo stesso orologio di performance.now() / timeStamp MIDI.
  // Per un accordo l'istante valutato è quello dell'ultima nota, quella che lo completa.
  // Ripartendo da un punto (fromBeat) startMs resta l'istante del battito 0 e goMs è quello del battito fromBeat, dove finisce la conta iniziale.
  // toBeat (esclusivo) è la fine di un intervallo di battute: le note da lì in poi non si valutano e non diventano mai «mancate».
  class TimedSession {
    constructor(targets, { bpm, startMs, tolMs, chordMs = CHORD_WINDOW_MS, fromBeat = 0, toBeat = Infinity, holdFraction = HOLD_FRACTION }) {
      this.targets = targets;
      this.holdFraction = holdFraction;
      this.beatMs = 60000 / bpm;
      this.startMs = startMs;
      this.tolMs = tolMs;
      this.chordMs = chordMs;
      this.fromBeat = fromBeat;
      this.toBeat = toBeat;
      this.results = initialResults(targets, fromBeat, toBeat);
    }
    get goMs() {
      return this.startMs + this.fromBeat * this.beatMs;
    }
    // Finita quando nulla è pending e nessuna nota lunga è ancora da tenere.
    get finished() {
      return this.results.every((r) => r.status !== 'pending' && !(r.holdUntil !== undefined && !r.holdDone));
    }
    timeOf(i) {
      return this.startMs + this.targets[i].beat * this.beatMs;
    }
    // Oltre questo ritardo dalla nota attesa, la nota è considerata mancata.
    // La distanza è dal battito successivo diverso (dentro l'intervallo): accordo e melodia sullo stesso battito scadono insieme.
    _expireMs(i) {
      const t = this.targets[i];
      const next = this.targets.find((x) => x.beat > t.beat && x.beat < this.toBeat);
      const gap = next ? next.beat - t.beat : t.beats;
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
        }
      }
      this.results.forEach((r) => { if (r.holdUntil !== undefined && now >= r.holdUntil) r.holdDone = true; });
      return changed;
    }
    // Fine del giro (l'intervallo è scaduto): le note ancora in attesa diventano mancate e le tenute si chiudono. Ritorna true se qualcosa è cambiato.
    expireAll() {
      let changed = false;
      this.results.forEach((r) => {
        if (r.status === 'pending') { r.status = 'missed'; changed = true; }
        if (r.holdUntil !== undefined && !r.holdDone) { r.holdDone = true; changed = true; }
      });
      return changed;
    }
    // Rilascio di un tasto. Una nota già presa ma lunga, lasciata prima del dovuto, diventa 'short' (ritorna {type, index, heldMs, neededMs});
    // una nota di accordo lasciata prima che l'accordo sia completo non conta più. Altrimenti null.
    release(midi, now) {
      for (let i = 0; i < this.results.length; i++) {
        const r = this.results[i];
        if (r.status === 'pending') { if (r.got) r.got.delete(midi); continue; }
        if (r.holdUntil === undefined || r.holdDone || !this.targets[i].midis.includes(midi)) continue;
        r.holdDone = true;
        if (now >= r.holdUntil) continue;
        r.status = 'short';
        return { type: 'short', index: i, heldMs: now - this.timeOf(i), neededMs: this.holdFraction * this.targets[i].beats * this.beatMs };
      }
      return null;
    }
    press(midi, now) {
      if (now < this.goMs - this.beatMs / 2) return { type: 'ignored' }; // conta iniziale
      this.tick(now);
      const group = focusOf(this.targets, this.results);
      if (!group.length) return { type: 'extra' };
      group.forEach((k) => dropStale(this.results[k], now, this.chordMs));
      const i = group.find((k) => this.targets[k].midis.includes(midi));
      if (i === undefined) {
        this.results[group[0]].wrong.push(midi);
        return { type: 'wrong', index: group[0], expected: missingOf(this.targets, this.results, group) };
      }
      const r = this.results[i];
      if (!collect(this.targets[i], r, midi, now)) return { type: 'partial', index: i, missing: missingOf(this.targets, this.results, group) };
      r.offsetMs = now - this.timeOf(i);
      r.status = Math.abs(r.offsetMs) <= this.tolMs ? 'ok' : r.offsetMs < 0 ? 'early' : 'late';
      if (this.holdFraction > 0 && this.targets[i].beats >= HOLD_MIN_BEATS) { r.holdUntil = this.timeOf(i) + this.holdFraction * this.targets[i].beats * this.beatMs; r.holdDone = false; }
      return { type: r.status, index: i, offsetMs: r.offsetMs };
    }
  }

  function summary(session) {
    const s = { total: 0, ok: 0, early: 0, late: 0, short: 0, missed: 0, pending: 0, skipped: 0, wrong: 0, meanOffsetMs: null };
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
    s.total = session.results.length - s.skipped;
    return s;
  }

  // Punteggio di fine prova. A tempo: nota a tempo = 1 punto, presto/tardi/rilasciata troppo presto = PARTIAL_WEIGHT, mancata = 0, ogni nota sbagliata toglie WRONG_PENALTY; percentuale sul totale (mai sotto 0). Stelle a STAR_MIN[0..2] %.
  // «Aspetta» non ha tempo e tutte le note finiscono giuste, quindi conta solo quante volte hai sbagliato: percentuale = giuste/(giuste+sbagliate); 3 stelle senza errori, 2 con al massimo WAIT_STAR2_MAX_WRONG, 1 con più errori.
  //TODO: pesi e soglie scelti a tavolino, da tarare provando con la pianola vera.
  const GRADE = { PARTIAL_WEIGHT: 0.5, WRONG_PENALTY: 0.25, STAR_MIN: [60, 85, 95], WAIT_STAR2_MAX_WRONG: 2 };

  function grade(sum, mode) {
    if (!sum.total) return { percent: 0, stars: 0 };
    if (mode === 'wait') {
      return {
        percent: Math.round(100 * sum.total / (sum.total + sum.wrong)),
        stars: sum.wrong === 0 ? 3 : sum.wrong <= GRADE.WAIT_STAR2_MAX_WRONG ? 2 : 1,
      };
    }
    const points = sum.ok + GRADE.PARTIAL_WEIGHT * (sum.early + sum.late + sum.short) - GRADE.WRONG_PENALTY * sum.wrong;
    const percent = Math.round(100 * Math.max(0, points) / sum.total);
    return { percent, stars: GRADE.STAR_MIN.filter((m) => percent >= m).length };
  }

  // Le note del primo battito da suonare a partire da fromBeat e prima di toBeat (targets è ordinato per battito); vuoto se non ce ne sono.
  function firstGroup(targets, fromBeat = 0, toBeat = Infinity) {
    const rest = targets.filter((t) => t.beat >= fromBeat && t.beat < toBeat);
    return rest.length ? rest.filter((t) => t.beat === rest[0].beat) : [];
  }

  // La prima nota dell'esercizio (o del punto da cui si riparte) avvia la prova se non ce n'è una in corso (mai partita, fermata o finita).
  function startsOn(session, targets, midi, fromBeat = 0, toBeat = Infinity) {
    return (!session || session.finished) && firstGroup(targets, fromBeat, toBeat).some((t) => t.midis.includes(midi));
  }

  // Battito di inizio della battuta n (da 1); bars = battito di inizio di ciascuna. Fuori misura o non numerico: la prima/l'ultima.
  function beatOfBar(bars, n) {
    if (!bars.length) return 0;
    const i = Number.isFinite(n) ? Math.min(bars.length, Math.max(1, Math.floor(n))) : 1;
    return bars[i - 1];
  }

  // Fine (in battiti, esclusiva) di un intervallo che finisce con la battuta n (da 1): l'inizio della battuta dopo, o la fine del brano se n è l'ultima o fuori misura.
  function endBeatOfBar(bars, totalBeats, n) {
    if (!bars.length) return totalBeats;
    const i = Number.isFinite(n) ? Math.max(1, Math.floor(n)) : bars.length;
    return i >= bars.length ? totalBeats : bars[i];
  }

  // Intervallo di battute scelto dall'utente: interi tra 1 e nBars con from <= to (un trascinamento all'indietro si inverte); la fine mancante o non numerica = l'ultima battuta, l'inizio non numerico = la prima.
  function normalizeRange(from, to, nBars) {
    const n = Math.max(1, Math.floor(nBars) || 1), clamp = (v) => Math.min(n, Math.max(1, Math.floor(v)));
    const a = Number.isFinite(from) ? clamp(from) : 1, b = Number.isFinite(to) ? clamp(to) : n;
    return { from: Math.min(a, b), to: Math.max(a, b) };
  }

  // Giri di un intervallo a tempo. p = { firstMs (istante del primo click della conta), beatMs, countBeats (conta iniziale), gapBeats (respiro tra i giri, 0 = nessuno), fromBeat, toBeat }.
  // Sull'asse dei battiti dal primo click: il giro 0 parte (goK) dopo countBeats battiti; ogni giro dura L = toBeat - fromBeat battiti e il successivo parte L + gapBeats battiti dopo. Il respiro è una mini-conta di gapBeats click, l'ultimo prima del «Via!».
  const lapGoK = (n, p) => p.countBeats + n * (p.toBeat - p.fromBeat + p.gapBeats);
  // Tempi del giro n (da 0): goMs = «Via!» (la prima nota è attesa lì), startMs = istante del battito 0 (come nelle sessioni), endMs = fine dell'intervallo (lì comincia il respiro del giro dopo), cueFirstMs/cueBeats = conta o respiro che lo precede.
  function lapTiming(n, p) {
    const goMs = p.firstMs + lapGoK(n, p) * p.beatMs, L = p.toBeat - p.fromBeat, cueBeats = n === 0 ? p.countBeats : p.gapBeats;
    return { goMs, startMs: goMs - p.fromBeat * p.beatMs, endMs: goMs + L * p.beatMs, cueFirstMs: goMs - cueBeats * p.beatMs, cueBeats };
  }
  // Il giro in corso all'istante now: fino alla fine dell'intervallo n è il giro n, poi (respiro compreso) il giro n + 1; prima della conta, il giro 0.
  function lapAt(now, p) {
    const L = p.toBeat - p.fromBeat, k = (now - p.firstMs) / p.beatMs;
    return Math.max(0, Math.floor((k - p.countBeats - L) / (L + p.gapBeats)) + 1);
  }
  // I segnali sonori del giro n: [{ k (battiti dal primo click), kind: 'cue' | 'via' | 'click', freq, dur (cue e via, come countInCue), accent (click: primo battito della battuta) }].
  function lapClicks(n, p, beatsPerBar) {
    const out = [], goK = lapGoK(n, p), cue = n === 0 ? p.countBeats : p.gapBeats;
    for (let k = goK - cue; k < goK; k++) out.push({ kind: 'cue', k, ...countInCue(k - (goK - cue), cue) });
    if (cue > 0) out.push({ kind: 'via', k: goK, ...countInCue(cue, cue) });
    for (let j = 0; j < Math.ceil(p.toBeat - p.fromBeat); j++) out.push({ kind: 'click', k: goK + j, accent: beatInBar(p.fromBeat + j, beatsPerBar) === 0 });
    return out;
  }
  // Riepilogo dei punteggi (percentuali) dei giri fatti: quanti, migliore, ultimo e media arrotondata; null se non ce n'è.
  function loopSummary(percents) {
    if (!percents.length) return { laps: 0, best: null, last: null, mean: null };
    return { laps: percents.length, best: Math.max(...percents), last: percents[percents.length - 1], mean: Math.round(percents.reduce((a, b) => a + b, 0) / percents.length) };
  }

  // Numero da mostrare nella conta iniziale: countBeats, ..., 1 (un click per battito dal primo, a firstMs); 0 = via, la nota va suonata ora.
  function countdownAt(now, firstMs, beatMs, countBeats) {
    const elapsed = Math.max(0, Math.floor((now - firstMs) / beatMs));
    return Math.max(0, countBeats - elapsed);
  }

  // Tono sonoro del battito k (da 0) nella conta di countBeats battiti: uguale per tutti i battiti della conta, più acuto e lungo sul «Via!» (k = countBeats), null dopo.
  function countInCue(k, countBeats) {
    if (k < countBeats) return { freq: 880, dur: 0.12 };
    if (k === countBeats) return { freq: 1760, dur: 0.35 };
    return null;
  }

  // Indice della battuta sotto il punto (x, y) dello SVG, o -1. bars = [{left, right, top, bottom}]; margin allarga in verticale (le note e i nomi stanno fuori dal rigo).
  function barAt(bars, x, y, margin = 0) {
    if (!bars) return -1;
    return bars.findIndex((b) => x >= b.left && x <= b.right && y >= b.top - margin && y <= b.bottom + margin);
  }

  // Battito (frazionario) all'istante now; negativo durante la conta iniziale.
  function beatAt(now, startMs, beatMs) {
    return (now - startMs) / beatMs;
  }

  // Posizione nella battuta (0 = primo battito, quello accentato), anche per battiti negativi.
  function beatInBar(beat, beatsPerBar) {
    return ((Math.floor(beat) % beatsPerBar) + beatsPerBar) % beatsPerBar;
  }

  // anchors: per ogni battuta [{beat, x}] in ordine (le note, poi la stanghetta di fine). Ritorna {m, x}:
  // battuta e ascissa del cursore al battito dato. Tra le note l'interpolazione è liscia (cubica monotona, Fritsch-Carlson):
  // passa esattamente dalle note, non torna mai indietro e la velocità cambia gradualmente invece che a scatti
  // (OSMD spazia le crome più larghe del dovuto). Le battute collegate da bridgeAnchors formano un'unica curva;
  // a capo di riga (la stanghetta non coincide con la prima nota dopo) la curva si interrompe. Fuori dall'esercizio resta agli estremi.
  const slopeCache = new WeakMap();
  function anchorSlopes(anchors) {
    if (slopeCache.has(anchors)) return slopeCache.get(anchors);
    // catene di punti: due battute consecutive sono collegate se l'ultimo punto della prima coincide con il primo della seconda (punto condiviso)
    const chains = [];
    let cur = null;
    anchors.forEach((a, m) => {
      const last = cur && cur[cur.length - 1];
      const linked = last && a[0].beat === last.beat && a[0].x === last.x;
      if (!linked) { cur = []; chains.push(cur); }
      a.forEach((p, k) => {
        if (linked && k === 0) last.refs.push([m, 0]);
        else cur.push({ beat: p.beat, x: p.x, refs: [[m, k]] });
      });
    });
    const slopes = anchors.map((a) => a.map(() => 0));
    chains.forEach((pts) => {
      const n = pts.length, h = [], d = [];
      for (let i = 0; i < n - 1; i++) {
        h.push(pts[i + 1].beat - pts[i].beat);
        d.push(h[i] > 0 ? (pts[i + 1].x - pts[i].x) / h[i] : 0);
      }
      const t = new Array(n).fill(0);
      if (n > 1) {
        t[0] = d[0]; t[n - 1] = d[n - 2];
        for (let i = 1; i < n - 1; i++) {
          if (d[i - 1] * d[i] <= 0) t[i] = 0;
          else {
            const w1 = 2 * h[i] + h[i - 1], w2 = h[i] + 2 * h[i - 1];
            t[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i]);
          }
        }
      }
      pts.forEach((p, i) => p.refs.forEach(([m, k]) => { slopes[m][k] = t[i]; }));
    });
    slopeCache.set(anchors, slopes);
    return slopes;
  }

  function playheadAt(beat, anchors) {
    const slopes = anchorSlopes(anchors);
    for (let m = 0; m < anchors.length; m++) {
      const a = anchors[m];
      if (m < anchors.length - 1 && beat >= a[a.length - 1].beat) continue;
      if (beat <= a[0].beat) return { m, x: a[0].x };
      for (let i = 0; i < a.length - 1; i++) {
        if (beat <= a[i + 1].beat) {
          const h = a[i + 1].beat - a[i].beat, u = (beat - a[i].beat) / h, u2 = u * u, u3 = u2 * u;
          const x = (2 * u3 - 3 * u2 + 1) * a[i].x + (u3 - 2 * u2 + u) * h * slopes[m][i] + (-2 * u3 + 3 * u2) * a[i + 1].x + (u3 - u2) * h * slopes[m][i + 1];
          return { m, x };
        }
      }
      return { m, x: a[a.length - 1].x };
    }
    return null;
  }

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

  // Categorie degli spartiti, dal più semplice al più difficile: l'ordine qui è quello mostrato nella pagina.
  const SCORE_CATEGORIES = ['Esercizi', 'Principiante', 'Intermedio', 'Avanzato'];

  // Raggruppa gli spartiti per categoria: [{ category, items: [{ score, index }] }], categorie vuote omesse, index = posizione nella lista originale.
  function groupByCategory(list) {
    list.forEach((s) => {
      if (!SCORE_CATEGORIES.includes(s.category)) throw new Error(`Spartito «${s.name}»: categoria «${s.category}» non valida (ammesse: ${SCORE_CATEGORIES.join(', ')})`);
    });
    return SCORE_CATEGORIES
      .map((category) => ({ category, items: list.map((score, index) => ({ score, index })).filter((x) => x.score.category === category) }))
      .filter((g) => g.items.length);
  }

  // Progressi: { version, records: { "<modalità>|<spartito>": { percent, stars, bpm, at } }, history: [{ score, mode, percent, stars, bpm, at }], deleted: [id di prova] }.
  // Il record è la prova con la percentuale più alta per spartito e modalità (a parità, la più vecchia); lo storico tiene le ultime HISTORY_MAX prove. Le funzioni non modificano i dati che ricevono.
  // deleted = «lapidi» delle prove cancellate (runId): l'unione dei progressi di due macchine è per somma, quindi senza lapide una prova tolta su una macchina tornerebbe dall'altra.
  //TODO: le lapidi più vecchie di DELETED_MAX cancellazioni si perdono: una macchina ferma da molto, con la prova ancora nello storico, potrebbe riportarla indietro
  const HISTORY_MAX = 1000, DELETED_MAX = 5000;
  const emptyProgress = () => ({ version: 1, records: {}, history: [], deleted: [] });
  const recordKey = (name, mode) => `${mode}|${name}`;

  const okMode = (m) => m === 'wait' || m === 'timed';
  const okPercent = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100;
  const okStars = (v) => Number.isInteger(v) && v >= 0 && v <= 3;
  const okAt = (v) => typeof v === 'string' && v.length <= 40 && !Number.isNaN(Date.parse(v));
  const cleanBpm = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 20 && v <= 300 ? v : null);
  const cleanRecord = (r) => (r && typeof r === 'object' && okPercent(r.percent) && okStars(r.stars) && okAt(r.at) ? { percent: r.percent, stars: r.stars, bpm: cleanBpm(r.bpm), at: r.at } : null);
  const cleanRun = (h) => (h && typeof h === 'object' && typeof h.score === 'string' && h.score && h.score.length <= 200 && okMode(h.mode) && cleanRecord(h) ? { score: h.score, mode: h.mode, ...cleanRecord(h) } : null);

  // Dettaglio di ogni prova (archivio a parte dai progressi: IndexedDB nel browser, data/runs/<id>.json sul server): come è andata ogni nota, ogni tasto premuto/rilasciato, le impostazioni e le righe del registro.
  // { score, mode, percent, stars, bpm, at, fromBeat, beatsPerBar, settings, notes: [{ i, beat, midis, status, offsetMs, wrong }], events: [{ t, kind, midi, src, type, index?, offsetMs? }], log: [riga] }
  // t degli eventi in ms: a tempo dal «Via!» (negativo durante la conta), in «aspetta» dalla partenza. Le note non valide invalidano tutta la prova; eventi, impostazioni e righe di registro rotti si scartano uno a uno.
  const RUN_MAX = { notes: 500, events: 2000, log: 300, line: 200 };
  const NOTE_STATUS = ['ok', 'early', 'late', 'short', 'missed', 'pending'];
  const isInt = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
  const isNum = (v, lo, hi) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
  const okMidi = (v) => isInt(v, 0, 127);
  function cleanNote(n) {
    if (!n || typeof n !== 'object' || !isInt(n.i, 0, 9999) || !isNum(n.beat, 0, 100000) || !NOTE_STATUS.includes(n.status)) return null;
    if (!Array.isArray(n.midis) || !n.midis.length || n.midis.length > 12 || !n.midis.every(okMidi)) return null;
    if (n.offsetMs !== null && !isNum(n.offsetMs, -1e6, 1e6)) return null;
    return { i: n.i, beat: n.beat, midis: n.midis.slice(), status: n.status, offsetMs: n.offsetMs, wrong: Array.isArray(n.wrong) ? n.wrong.filter(okMidi).slice(0, 200) : [] };
  }
  function cleanEvent(e) {
    if (!e || typeof e !== 'object' || !isNum(e.t, -1e7, 1e7) || (e.kind !== 'on' && e.kind !== 'off') || !okMidi(e.midi)) return null;
    if ((e.src !== 'MIDI' && e.src !== 'Tastiera') || typeof e.type !== 'string' || !e.type || e.type.length > 24) return null;
    const out = { t: e.t, kind: e.kind, midi: e.midi, src: e.src, type: e.type };
    if (isInt(e.index, 0, 9999)) out.index = e.index;
    if (isNum(e.offsetMs, -1e6, 1e6)) out.offsetMs = e.offsetMs;
    return out;
  }
  function cleanSettings(s) {
    const out = {};
    if (!s || typeof s !== 'object') return out;
    if (isNum(s.tolMs, 0, 5000)) out.tolMs = s.tolMs;
    if (isNum(s.calibMs, -2000, 2000)) out.calibMs = s.calibMs;
    if (isNum(s.outLatMs, 0, 5000)) out.outLatMs = s.outLatMs;
    if (isInt(s.countBeats, 1, 8)) out.countBeats = s.countBeats;
    if (typeof s.metro === 'boolean') out.metro = s.metro;
    if (typeof s.sound === 'boolean') out.sound = s.sound;
    return out;
  }
  function cleanRunDetail(l) {
    const run = cleanRun(l);
    if (!run || !isNum(l.fromBeat, 0, 100000) || !isInt(l.beatsPerBar, 1, 16)) return null;
    if (!Array.isArray(l.notes) || !l.notes.length || l.notes.length > RUN_MAX.notes) return null;
    const notes = l.notes.map(cleanNote);
    if (notes.includes(null)) return null;
    const events = (Array.isArray(l.events) ? l.events : []).map(cleanEvent).filter(Boolean).slice(0, RUN_MAX.events);
    const log = (Array.isArray(l.log) ? l.log : []).filter((x) => typeof x === 'string').map((x) => x.slice(0, RUN_MAX.line)).slice(-RUN_MAX.log);
    return { ...run, fromBeat: l.fromBeat, beatsPerBar: l.beatsPerBar, settings: cleanSettings(l.settings), notes, events, log };
  }

  // Identificativo di una prova: millisecondi della data, modalità e un hash (FNV-1a) del nome dello spartito. Con la stessa lunghezza si ordina per data anche come testo; è il nome del file sul server (data/runs/<id>.json).
  const RUN_ID_RE = /^\d{10,14}-(wait|timed)-[0-9a-f]{8}$/;
  const isRunId = (v) => typeof v === 'string' && RUN_ID_RE.test(v);
  function runId(run) {
    let h = 0x811c9dc5;
    for (let i = 0; i < run.score.length; i++) h = Math.imul(h ^ run.score.charCodeAt(i), 0x01000193) >>> 0;
    return `${Date.parse(run.at)}-${run.mode}-${h.toString(16).padStart(8, '0')}`;
  }

  // Le note giocate di una sessione, per salvarle in progress.last (le saltate, prima di fromBeat, non ci sono; i = indice vero del bersaglio).
  function runNotes(session) {
    const out = [];
    session.results.forEach((r, i) => {
      if (r.status === 'skipped') return;
      const t = session.targets[i];
      out.push({ i, beat: t.beat, midis: t.midis.slice(), status: r.status, offsetMs: r.offsetMs === null ? null : Math.round(r.offsetMs * 10) / 10, wrong: r.wrong.slice() });
    });
    return out;
  }

  const histKey = (h) => `${h.at}|${h.mode}|${h.score}`;

  // Tiene solo ciò che è valido (voci rotte scartate una a una), qualunque cosa arrivi: dal server, dalla memoria locale o da un file modificato a mano.
  function sanitizeProgress(raw) {
    const out = emptyProgress();
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || raw.version !== 1) return out;
    if (raw.records && typeof raw.records === 'object' && !Array.isArray(raw.records)) {
      for (const k of Object.keys(raw.records).sort()) {
        const m = /^(wait|timed)\|(.+)$/.exec(k), r = cleanRecord(raw.records[k]);
        if (m && k.length <= 250 && r) out.records[k] = r;
      }
    }
    if (Array.isArray(raw.history)) out.history = raw.history.map(cleanRun).filter(Boolean).slice(-HISTORY_MAX);
    if (Array.isArray(raw.deleted)) out.deleted = [...new Set(raw.deleted.filter(isRunId))].sort().slice(-DELETED_MAX);
    return out;
  }

  // Tra due record dello stesso spartito e modalità: la percentuale più alta; a parità la più vecchia (e, se identica anche quella, l'ordine del testo), così l'unione non dipende dall'ordine.
  function betterRecord(a, b) {
    if (a.percent !== b.percent) return a.percent > b.percent ? a : b;
    if (a.at !== b.at) return a.at < b.at ? a : b;
    return JSON.stringify(a) <= JSON.stringify(b) ? a : b;
  }

  // Unione per somma di record, storico e lapidi; poi le prove con la lapide escono dallo storico e un record che veniva da una di esse si ricalcola dallo storico rimasto (nessuno storico = nessun record).
  function mergeProgress(a, b) {
    const A = sanitizeProgress(a), B = sanitizeProgress(b), out = emptyProgress();
    out.deleted = [...new Set([...A.deleted, ...B.deleted])].sort().slice(-DELETED_MAX);
    const gone = new Set(out.deleted);
    for (const k of [...new Set([...Object.keys(A.records), ...Object.keys(B.records)])].sort()) {
      out.records[k] = A.records[k] && B.records[k] ? betterRecord(A.records[k], B.records[k]) : A.records[k] || B.records[k];
    }
    const seen = new Map();
    for (const h of [...A.history, ...B.history]) if (!gone.has(runId(h)) && !seen.has(histKey(h))) seen.set(histKey(h), h);
    out.history = [...seen.values()].sort((x, y) => (histKey(x) < histKey(y) ? -1 : 1)).slice(-HISTORY_MAX);
    for (const k of Object.keys(out.records)) {
      const [, mode, score] = /^(wait|timed)\|(.+)$/.exec(k);
      if (!gone.has(runId({ score, mode, at: out.records[k].at }))) continue;
      const left = out.history.filter((h) => h.mode === mode && h.score === score).map(cleanRecord);
      if (left.length) out.records[k] = left.reduce(betterRecord); else delete out.records[k];
    }
    return out;
  }

  // Toglie una prova (id = runId) da storico e record e ne lascia la lapide. Un id mai visto lascia solo la lapide (es. prova parziale, che non entra nei progressi).
  function removeRun(progress, id) {
    if (!isRunId(id)) throw new Error('id prova non valido: ' + id);
    return mergeProgress(progress, { version: 1, deleted: [id] });
  }

  const sameProgress = (a, b) => JSON.stringify(mergeProgress(a, emptyProgress())) === JSON.stringify(mergeProgress(b, emptyProgress()));

  // Registra una prova: { score, mode, percent, stars, bpm, at }. kind: 'first' (primo risultato), 'record' (migliora il precedente), 'none'; previous = record prima di questa prova.
  function addRun(progress, run) {
    const p = sanitizeProgress(progress), key = recordKey(run.score, run.mode);
    const rec = cleanRecord(run), h = cleanRun(run);
    if (!rec || !h) throw new Error('Prova non valida: ' + JSON.stringify(run));
    const previous = p.records[key] || null;
    const kind = !previous ? 'first' : rec.percent > previous.percent ? 'record' : 'none';
    const next = { version: 1, records: { ...p.records }, history: [...p.history, h].slice(-HISTORY_MAX), deleted: p.deleted };
    if (kind !== 'none') next.records[key] = rec;
    return { progress: next, kind, previous };
  }

  // Statistiche per nota dal dettaglio di tutte le prove (runs = prove già validate da cleanRunDetail, in qualunque ordine) di uno spartito e, se dato, di una modalità.
  // Una nota è «sbagliata» in una prova se non è 'ok' o se hai premuto note sbagliate prima di quella giusta. Una nota è identificata da battito e altezze, non dall'indice.
  // Per nota: prove, errori, tasso, tipi, scarto medio, note suonate al suo posto (confusions) e andamento (ultime RECENT_RUNS prove contro le precedenti, con almeno TREND_MIN per parte, ±TREND_DELTA).
  // Totali: kinds (missed, late, early, short, wrong = tasti sbagliati), common = il tipo più frequente (a pari merito l'ordine di ERROR_KINDS), pairs = scambi nota attesa → suonata (solo note singole), bars = battute dalla più sbagliata.
  const ERROR_KINDS = ['missed', 'late', 'early', 'short', 'wrong'];
  const RECENT_RUNS = 5, TREND_MIN = 3, TREND_DELTA = 0.2;
  function noteStats(runs, score, mode) {
    const sel = runs.filter((r) => r && r.score === score && (!mode || r.mode === mode) && Array.isArray(r.notes)).sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
    const kinds = { missed: 0, late: 0, early: 0, short: 0, wrong: 0 };
    const byKey = new Map(), pairs = new Map(), bars = new Map();
    for (const run of sel) {
      for (const n of run.notes) {
        if (n.status === 'pending') continue;
        const key = `${n.beat}|${n.midis.join('+')}`;
        let a = byKey.get(key);
        if (!a) byKey.set(key, a = { key, beat: n.beat, midis: n.midis.slice(), runs: 0, errors: 0, counts: { ok: 0, early: 0, late: 0, short: 0, missed: 0 }, wrong: 0, offSum: 0, offN: 0, conf: new Map(), hist: [] });
        const bad = n.status !== 'ok' || n.wrong.length > 0;
        a.runs++; a.errors += bad ? 1 : 0; a.counts[n.status]++; a.wrong += n.wrong.length; a.hist.push(bad ? 1 : 0);
        if (n.offsetMs !== null) { a.offSum += n.offsetMs; a.offN++; }
        if (n.status !== 'ok') kinds[n.status]++;
        kinds.wrong += n.wrong.length;
        for (const w of n.wrong) {
          a.conf.set(w, (a.conf.get(w) || 0) + 1);
          if (n.midis.length === 1) { const pk = `${n.midis[0]}>${w}`; pairs.set(pk, (pairs.get(pk) || 0) + 1); }
        }
        const bar = Math.floor(n.beat / run.beatsPerBar) + 1;
        const b = bars.get(bar) || { bar, attempts: 0, errors: 0 };
        b.attempts++; b.errors += bad ? 1 : 0;
        bars.set(bar, b);
      }
    }
    const mean = (xs) => xs.reduce((x, y) => x + y, 0) / xs.length;
    const notes = [...byKey.values()].map((a) => {
      const recent = a.hist.slice(-RECENT_RUNS), before = a.hist.slice(0, -RECENT_RUNS);
      let trend = null;
      if (recent.length >= TREND_MIN && before.length >= TREND_MIN) {
        const d = mean(recent) - mean(before);
        trend = d <= -TREND_DELTA ? 'better' : d >= TREND_DELTA ? 'worse' : 'same';
      }
      return {
        key: a.key, beat: a.beat, midis: a.midis, runs: a.runs, errors: a.errors, rate: a.errors / a.runs, counts: a.counts, wrong: a.wrong,
        meanOffsetMs: a.offN ? a.offSum / a.offN : null,
        confusions: [...a.conf].map(([midi, count]) => ({ midi, count })).sort((x, y) => y.count - x.count || x.midi - y.midi), trend,
      };
    }).sort((x, y) => y.rate - x.rate || y.errors - x.errors || x.beat - y.beat);
    const top = ERROR_KINDS.reduce((best, k) => (kinds[k] > (best ? kinds[best] : 0) ? k : best), null);
    return {
      runs: sel.length, notes, kinds, common: top,
      pairs: [...pairs].map(([k, count]) => { const [e, p] = k.split('>').map(Number); return { expected: e, played: p, count }; }).sort((x, y) => y.count - x.count || x.expected - y.expected || x.played - y.played),
      bars: [...bars.values()].map((b) => ({ ...b, rate: b.errors / b.attempts })).sort((x, y) => y.rate - x.rate || x.bar - y.bar),
    };
  }

  // Massimo di stelle di uno spartito tra le modalità; null se non l'hai mai provato.
  function bestStars(progress, name) {
    const rs = ['wait', 'timed'].map((m) => progress.records[recordKey(name, m)]).filter(Boolean);
    return rs.length ? Math.max(...rs.map((r) => r.stars)) : null;
  }

  // Statistiche dallo storico (history di progress). I giorni e la settimana sono in ora locale (le date dello storico sono ISO in UTC); le prove con data futura non contano.
  const WEEK_GOAL = { minPercent: 85, runs: 5 };
  const pad2 = (n) => String(n).padStart(2, '0');
  const dayKey = (iso) => { const d = new Date(iso); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; };

  // Le prove di uno spartito in ordine di data (ultime `last`, di default tutte), per il grafico.
  function seriesFor(history, score, last = Infinity) {
    return history.filter((h) => h.score === score).sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0)).slice(-last);
  }

  // Minimo dell'asse del grafico (percentuali): sotto il valore più basso, a multipli di 10 con almeno 5 punti di margine; altezza minima 20 punti, mai sotto 0. Senza valori: 0.
  function chartFloor(percents) {
    if (!percents.length) return 0;
    return Math.max(0, Math.min(80, Math.floor((Math.min(...percents) - 5) / 10) * 10));
  }

  // Giorni consecutivi con almeno una prova, fino a oggi; se oggi non hai ancora suonato la serie resta viva fino a ieri.
  function streak(history, now) {
    const days = new Set(history.filter((h) => Date.parse(h.at) <= now.getTime()).map((h) => dayKey(h.at)));
    const cur = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    if (!days.has(dayKey(cur))) cur.setDate(cur.getDate() - 1);
    let n = 0;
    while (days.has(dayKey(cur))) { n++; cur.setDate(cur.getDate() - 1); }
    return n;
  }

  // Lunedì 00:00 (ora locale) della settimana di `now`.
  function weekStart(now) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    return d;
  }

  // Obiettivo della settimana: WEEK_GOAL.runs prove con almeno WEEK_GOAL.minPercent %. runs = tutte le prove della settimana, good = quelle sopra soglia.
  //TODO: obiettivo fisso (5 prove sopra l'85%), non modificabile dall'utente
  function weekGoal(history, now) {
    const from = weekStart(now).getTime(), to = now.getTime();
    const mine = history.filter((h) => { const t = Date.parse(h.at); return t >= from && t <= to; });
    const good = mine.filter((h) => h.percent >= WEEK_GOAL.minPercent).length;
    return { runs: mine.length, good, target: WEEK_GOAL.runs, minPercent: WEEK_GOAL.minPercent, done: good >= WEEK_GOAL.runs };
  }

  // Impostazioni salvate nel browser (testo JSON): si tiene solo ciò che è valido e nei limiti, il resto si scarta.
  function sanitizeSettings(raw) {
    let o;
    try { o = JSON.parse(raw); } catch (e) { return {}; }
    if (!o || typeof o !== 'object' || Array.isArray(o)) return {};
    const out = {};
    const inRange = (v, lo, hi) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
    if (typeof o.exercise === 'string' && o.exercise) out.exercise = o.exercise;
    if (o.mode === 'wait' || o.mode === 'timed') out.mode = o.mode;
    if (inRange(o.bpm, 40, 160)) out.bpm = o.bpm;
    if (inRange(o.tol, 30, 250)) out.tol = o.tol;
    if (inRange(o.calib, -1000, 1000)) out.calib = o.calib;
    if (inRange(o.count, 1, 8) && Number.isInteger(o.count)) out.count = o.count;
    ['metro', 'sound', 'guide'].forEach((k) => { if (typeof o[k] === 'boolean') out[k] = o[k]; });
    if (KEYBOARD_SIZES.includes(o.keys)) out.keys = o.keys;
    if (typeof o.topic === 'string' && o.topic && o.topic.length <= 40) out.topic = o.topic;
    if (o.tab === 'pratica' || o.tab === 'teoria') out.tab = o.tab;
    // intervallo di battute (da 1), «Ripeti» con il suo respiro in battiti e la modalità informazioni; la fine prima dell'inizio si scarta
    if (isInt(o.fromBar, 1, 999)) out.fromBar = o.fromBar;
    if (isInt(o.toBar, 1, 999) && !(out.fromBar !== undefined && o.toBar < out.fromBar)) out.toBar = o.toBar;
    if (isInt(o.loopGap, 0, 4)) out.loopGap = o.loopGap;
    ['loop', 'info'].forEach((k) => { if (typeof o[k] === 'boolean') out[k] = o[k]; });
    if (o.open && typeof o.open === 'object' && !Array.isArray(o.open)) {
      out.open = {};
      Object.keys(o.open).forEach((k) => { if (typeof o.open[k] === 'boolean') out.open[k] = o.open[k]; });
    }
    return out;
  }

  // ---------- «Più informazioni» sullo spartito: cosa dire di una nota, un accordo, una battuta, un simbolo (tutto testo in italiano, nessun accesso a DOM o OSMD).
  // Le ottave seguono la notazione scientifica (C4 = Do centrale = MIDI 60); i nomi delle note usano i diesis (C#), come il resto dell'app, anche se l'armatura è a bemolli.
  const mod12 = (x) => ((x % 12) + 12) % 12;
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
  function keyInfo(fifths, mode) {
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
    const k = keyInfo(fifths, mode);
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
  const DYNAMICS = {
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
  const dynamicInfo = (id) => { const d = DYNAMICS[String(id).toLowerCase()]; return d ? { id: String(id).toLowerCase(), name: d[0], level: d[1], text: `${d[0]}: ${d[2]}` } : null; };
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

  // Cosa dire di una nota singola. t = bersaglio ({ midi, midis, beat, beats, part, staff }); ctx = { prev ({midi} della nota prima nello stesso rigo, assente = prima nota), fifths, mode, beatsPerBar, barStarts, keys (n. di tasti), finger, clef ('G' | 'F' | 'C'), articulations: [id], dynamic: id }.
  // Ritorna i dati (name, interval, degree...) e rows = [[etichetta, testo]] già pronte da mostrare; le righe senza dato (dito, tonalità, tasto) mancano.
  function noteInfo(t, ctx = {}) {
    const midi = t.midi, name = noteName(midi), nameIt = noteNameIt(midi), m = /^([A-G])(#?)(-?\d+)$/.exec(name), octave = Number(m[3]);
    const black = BLACK_PC.includes(midi % 12), c = commonRows(t, ctx), kt = keyText(midi, ctx.keys);
    const interval = ctx.prev ? { ...intervalInfo(midi - ctx.prev.midi), from: noteName(ctx.prev.midi) } : null;
    const degree = scaleDegree(midi, ctx.fifths, ctx.mode), finger = ctx.finger ? String(ctx.finger) : null;
    const articulations = (ctx.articulations || []).map(articulationInfo).filter(Boolean), dynamic = ctx.dynamic ? dynamicInfo(ctx.dynamic) : null;
    const rows = [['Nota', `${nameIt} (${name}) · ottava ${octave} (C4 = Do centrale) · MIDI ${midi}${black ? ' · alterata (diesis)' : ''}`], ...c.rows];
    if (finger) rows.push(['Dito', `${finger} (come scritto nello spartito)`]);
    rows.push(['Dalla nota precedente', interval ? (interval.semitones === 0 ? `${interval.text}: stessa nota di ${interval.from}` : `${interval.text}, ${interval.direction} da ${interval.from}`) : 'prima nota di questo rigo']);
    if (degree) rows.push(['Nella tonalità', degree.text]);
    if (kt.text) rows.push(['Tasto', kt.text]);
    if (articulations.length) rows.push(['Articolazione', articulations.map((a) => a.text).join('; ')]);
    if (dynamic) rows.push(['Dinamica', dynamic.text]);
    return { title: `${name} · ${nameIt}`, midi, name, nameIt, letter: m[1], syllable: stripOctave(nameIt).replace('#', ''), accidental: m[2], octave, black, duration: c.dur, position: c.pos, hand: c.hand, finger, interval, degree, keyPos: kt.keyPos, articulations, dynamic, rows };
  }

  // Ruolo di una nota nell'accordo, dai semitoni sopra la fondamentale.
  const CHORD_ROLE = { 0: 'fondamentale', 2: 'seconda', 3: 'terza minore', 4: 'terza maggiore', 5: 'quarta', 6: 'quinta diminuita', 7: 'quinta giusta', 8: 'quinta aumentata', 10: 'settima minore', 11: 'settima maggiore' };
  const INVERSIONS = ['stato fondamentale', 'primo rivolto', 'secondo rivolto', 'terzo rivolto'];
  // Riconosce un accordo di CHORD_TYPES anche rivoltato (la nota più grave non è la fondamentale) e con note raddoppiate; null se non è uno di quelli (meno di tre note diverse, altri tipi).
  // Con più letture possibili (Csus4 rivoltato = Fsus2) vince quella con il basso come fondamentale. chordSymbol resta prudente e non dà sigle ai rivolti.
  function chordAnalysis(midis) {
    const sorted = midis.slice().sort((a, b) => a - b), pcs = [...new Set(sorted.map((x) => x % 12))];
    if (pcs.length < 3) return null;
    const bass = sorted[0] % 12;
    for (const root of [bass, ...pcs.filter((p) => p !== bass)]) {
      const iv = pcs.map((p) => mod12(p - root)).sort((a, b) => a - b).join();
      const type = CHORD_TYPES.find((c) => c.intervals.join() === iv);
      if (!type) continue;
      const inversion = type.intervals.indexOf(mod12(bass - root)), symbol = NAMES_EN[root] + type.suffix;
      return {
        type: type.id, typeIt: type.nameIt, root, rootName: NAMES_EN[root], rootIt: NAMES_IT[root], inversion, inversionText: INVERSIONS[inversion] || `${inversion}° rivolto`,
        symbol, slash: inversion ? symbol + '/' + NAMES_EN[bass] : symbol,
        notes: sorted.map((m) => ({ midi: m, name: noteName(m), nameIt: noteNameIt(m), role: CHORD_ROLE[mod12(m - root)] })),
      };
    }
    return null;
  }
  // Cosa dire di un accordo (bersaglio con più note): stessi parametri di noteInfo (senza prev e dito). Ritorna { symbol (sigla dello stato fondamentale o null), analysis, keys: [{ midi, keyPos }], title, rows }.
  function chordDetail(t, ctx = {}) {
    const a = chordAnalysis(t.midis), c = commonRows(t, ctx), names = t.midis.map(noteName), namesIt = t.midis.map(noteNameIt);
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
    if (ctx.keys) rows.push(['Tasti', out.length ? `${out.map((k) => noteName(k.midi)).join(', ')} fuori dalla tastiera da ${ctx.keys} tasti` : `${t.midis.length} tasti illuminati sulla tastiera`]);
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
      p.names.push(t.midis.map(noteName).join('+'));
    });
    const all = items.flatMap((t) => t.midis), beats = endBeat - startBeat;
    const low = all.length ? { midi: Math.min(...all), name: noteName(Math.min(...all)) } : null, high = all.length ? { midi: Math.max(...all), name: noteName(Math.max(...all)) } : null;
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
      const k = keyInfo(ctx.fifths, ctx.mode);
      if (!k) return null;
      const maj = keyInfo(ctx.fifths, 'major'), min = keyInfo(ctx.fifths, 'minor');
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

  const api = { DURATIONS, SCORE_CATEGORIES, groupByCategory, noteName, noteNameIt, parseToken, parseExercise, targetsOf, buildTargets, targetsFromSteps, CHORD_TYPES, chordSymbol, chordMidis, chordInfo, labelOf, focusOf, CHORD_WINDOW_MS, HOLD_MIN_BEATS, HOLD_FRACTION, WaitSession, TimedSession, summary, GRADE, grade, HISTORY_MAX, emptyProgress, recordKey, sanitizeProgress, mergeProgress, sameProgress, addRun, removeRun, DELETED_MAX, RUN_MAX, runNotes, runId, cleanRunDetail, noteStats, bestStars, WEEK_GOAL, dayKey, seriesFor, chartFloor, streak, weekStart, weekGoal, startsOn, firstGroup, beatOfBar, endBeatOfBar, normalizeRange, lapTiming, lapAt, lapClicks, loopSummary, countdownAt, countInCue, barAt, beatAt, beatInBar, playheadAt, bridgeAnchors, KEYBOARD_SIZES, keyboardLayout, keyPosition, RESTART_WINDOW_MS, restartKeys, restartAvailable, RestartGesture, outOfRange, keyGuide, sanitizeSettings, durationName, beatsText, beatPosition, intervalInfo, keyInfo, scaleDegree, noteInfo, chordAnalysis, chordDetail, barInfo, symbolInfo, dynamicInfo, articulationInfo, dynamicAt };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Trainer = api;
})(typeof window !== 'undefined' ? window : globalThis);
