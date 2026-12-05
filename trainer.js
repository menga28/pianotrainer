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

  // Tipi di accordo riconosciuti, in stato fondamentale: intervalli in semitoni dalla tonica (la nota più grave, anche oltre l'ottava per la nona), suffisso della sigla,
  // formula in gradi (degrees, in ordine: deve dare gli stessi semitoni di intervals) e nota di colore (come suona). L'ORDINE conta: è la priorità del riconoscimento dei rivolti ambigui (vedi chordAnalyze).
  const CHORD_TYPES = [
    { id: 'maj', suffix: '', nameIt: 'maggiore', intervals: [0, 4, 7], degrees: '1 3 5', color: 'Stabile e luminoso: è l\'accordo «di casa», allegro e risolto.' },
    { id: 'min', suffix: 'm', nameIt: 'minore', intervals: [0, 3, 7], degrees: '1 b3 5', color: 'Stabile ma più scuro e malinconico: la terza più bassa cambia il carattere.' },
    { id: 'dim', suffix: 'dim', nameIt: 'diminuito', intervals: [0, 3, 6], degrees: '1 b3 b5', color: 'Teso e instabile, vuole risolvere: due terze minori impilate.' },
    { id: 'aug', suffix: 'aug', nameIt: 'aumentato', intervals: [0, 4, 8], degrees: '1 3 #5', color: 'Sospeso e sognante, senza una direzione: due terze maggiori impilate. Si scrive anche C+.' },
    { id: 'sus2', suffix: 'sus2', nameIt: 'sospeso 2', intervals: [0, 2, 7], degrees: '1 2 5', color: 'Aperto e leggero: la seconda prende il posto della terza, quindi non è né maggiore né minore.' },
    { id: 'sus4', suffix: 'sus4', nameIt: 'sospeso 4', intervals: [0, 5, 7], degrees: '1 4 5', color: 'In attesa: la quarta spinge a tornare sulla terza (sus = sospeso).' },
    { id: '7', suffix: '7', nameIt: 'di settima (dominante)', intervals: [0, 4, 7, 10], degrees: '1 3 5 b7', color: 'Tensione che chiede di risolvere: è l\'accordo del blues e del rock\'n\'roll.' },
    { id: 'maj7', suffix: 'maj7', nameIt: 'settima maggiore', intervals: [0, 4, 7, 11], degrees: '1 3 5 7', color: 'Morbido, elegante e un po\' jazz: stabile, con la settima che brilla sopra.' },
    { id: 'm7', suffix: 'm7', nameIt: 'minore con settima', intervals: [0, 3, 7, 10], degrees: '1 b3 5 b7', color: 'Minore dolce e rilassato, più morbido del semplice minore.' },
    { id: 'm7b5', suffix: 'm7b5', nameIt: 'semidiminuito', intervals: [0, 3, 6, 10], degrees: '1 b3 b5 b7', color: 'Cupo e inquieto, ma meno del diminuito: nel jazz porta verso un accordo minore (si scrive anche ø).' },
    { id: 'dim7', suffix: 'dim7', nameIt: 'diminuito di settima', intervals: [0, 3, 6, 9], degrees: '1 b3 b5 bb7', color: 'Il più teso: quattro note a distanza di terza minore, come in un film del terrore. Simmetrico: ogni rivolto è un altro dim7.' },
    { id: '6', suffix: '6', nameIt: 'maggiore con sesta', intervals: [0, 4, 7, 9], degrees: '1 3 5 6', color: 'Maggiore caldo e rilassato, di chiusura: la sesta aggiunge dolcezza senza tensione.' },
    { id: 'm6', suffix: 'm6', nameIt: 'minore con sesta', intervals: [0, 3, 7, 9], degrees: '1 b3 5 6', color: 'Minore con una luce dentro: un po\' misterioso, da colonna sonora.' },
    { id: '7sus4', suffix: '7sus4', nameIt: 'sospeso 4 con settima', intervals: [0, 5, 7, 10], degrees: '1 4 5 b7', color: 'Come il 7, ma senza la terza: aperto e fluttuante, con la tensione della settima.' },
    { id: 'add9', suffix: 'add9', nameIt: 'maggiore con nona aggiunta', intervals: [0, 4, 7, 14], degrees: '1 3 5 9', color: 'Brillante e moderno, tipico del pop: la nona (la seconda un\'ottava sopra) colora la triade senza la settima.' },
    { id: '9', suffix: '9', nameIt: 'di nona (dominante)', intervals: [0, 4, 7, 10, 14], degrees: '1 3 5 b7 9', color: 'Un 7 più ricco e grasso: groove di funk, soul e blues.' },
    { id: '6/9', suffix: '6/9', nameIt: 'sesta e nona', intervals: [0, 4, 7, 9, 14], degrees: '1 3 5 6 9', color: 'Maggiore pieno e disteso, senza tensione: finale tipico del jazz.' },
  ];

  const INVERSIONS_IT = ['stato fondamentale', 'primo rivolto', 'secondo rivolto', 'terzo rivolto'];
  const typeOf = (id) => CHORD_TYPES.find((c) => c.id === id);

  // Il rivolto più alto che si propone per un tipo: una nota in meno dell'accordo, al massimo 3; la nona (oltre l'ottava) non va mai al basso,
  // quindi add9 arriva al 2° rivolto; null se il tipo non esiste.
  function maxInversion(id) {
    const type = typeOf(id);
    return type ? Math.min(type.intervals.filter((v) => v < 12).length - 1, 3) : null;
  }

  // Legge un insieme di note (MIDI, in qualunque ordine) come accordo: {pc, id, inversion, bass, symbol} oppure null. Regole, in quest'ordine:
  //  1. servono almeno 3 note con classi di nota tutte diverse (una nota raddoppiata all'ottava: nessun nome);
  //  2. se la nota più grave è la tonica di un tipo, è lo stato fondamentale (C E G A = C6, non Am7/C; C Eb Gb A = Cdim7);
  //  3. altrimenti è un rivolto con basso slash: tra le letture possibili vince il tipo che sta prima in CHORD_TYPES (E G A C = Am7/E, non C6/E).
  // Perciò dim7 e aug (simmetrici) si leggono sempre in stato fondamentale sul basso (Eb Gb A C = D#dim7). Le sigle usano i diesis, come noteName.
  //TODO: ortografia solo con i diesis (D#dim7, non Ebdim7; C/D# e non C/Eb): coerente con noteName ma non quella musicalmente corretta per le tonalità con i bemolli; servirebbe scegliere diesis o bemolli per tonalità.
  function chordAnalyze(midis) {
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
    const inversion = type.intervals.map((v) => (root + v) % 12).indexOf(bass);
    return { pc: root, id: type.id, inversion, bass, symbol: NAMES_EN[root] + type.suffix + (inversion ? '/' + NAMES_EN[bass] : '') };
  }

  // Sigla di un accordo ("C", "Am", "G7", "C/E"); null se non è un accordo del catalogo (vedi chordAnalyze per le regole), meglio nessun nome che uno sbagliato.
  function chordSymbol(midis) {
    const a = chordAnalyze(midis);
    return a ? a.symbol : null;
  }

  // Le note di un accordo di quel tipo con la tonica data (MIDI), dal basso; rivolto 0 = stato fondamentale, n = le prime n note alzate di un'ottava (il basso resta dov'è, nella sua ottava).
  // null se il tipo non esiste o il rivolto non è un intero tra 0 e maxInversion.
  function chordMidis(rootMidi, id, inversion = 0) {
    const type = typeOf(id);
    if (!type || !Number.isInteger(inversion) || inversion < 0 || inversion > maxInversion(id)) return null;
    return type.intervals.map((v, i) => rootMidi + v + (i < inversion ? 12 : 0)).sort((x, y) => x - y);
  }

  // Per la scheda Teoria: sigla scelta (con basso slash se è un rivolto), nome in italiano, note dal basso (lettere e sillabe, senza ottava) e MIDI; pc = tonica 0-11 (0 = C),
  // base = MIDI del Do da cui parte la tonica (default 60 = Do centrale, 48 = ottava del basso), inversion = rivolto (0-3).
  // readAs = come la leggerebbe chordSymbol se diverso da symbol (rivolti ambigui, es. C6/E = Am7/E), altrimenti null.
  function chordInfo(pc, id, base = 60, inversion = 0) {
    const midis = chordMidis(base + pc, id, inversion);
    if (!midis) return null;
    const type = typeOf(id);
    const strip = (n) => n.replace(/\d+$/, '');
    const symbol = NAMES_EN[pc] + type.suffix + (inversion ? '/' + NAMES_EN[midis[0] % 12] : '');
    const read = chordSymbol(midis);
    return {
      symbol, nameIt: NAMES_IT[pc] + ' ' + type.nameIt, midis,
      notes: midis.map((m) => strip(noteName(m))), notesIt: midis.map((m) => strip(noteNameIt(m))),
      inversion, inversionIt: INVERSIONS_IT[inversion], readAs: read === symbol ? null : read,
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

  // Note tenute (a tempo): da HOLD_MIN_BEATS battiti in su (semiminima compresa, croma no) vanno tenute premute almeno HOLD_FRACTION della loro durata, dall'istante atteso; rilasciate prima non valgono.
  const HOLD_MIN_BEATS = 1;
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

  // Risultati iniziali: le note prima di fromBeat (ripartenza da un punto) sono 'skipped' e non contano.
  function initialResults(targets, fromBeat) {
    return targets.map((t) => ({ status: t.beat < fromBeat ? 'skipped' : 'pending', offsetMs: null, wrong: [] }));
  }

  // Modalità «aspetta»: il cursore avanza solo con la nota giusta.
  // Un bersaglio può avere più note (accordo): conta quando le ha tutte entro chordMs; accordo e melodia dello stesso battito si risolvono in qualsiasi ordine.
  class WaitSession {
    constructor(targets, { chordMs = CHORD_WINDOW_MS, fromBeat = 0 } = {}) {
      this.targets = targets;
      this.chordMs = chordMs;
      this.fromBeat = fromBeat;
      this.results = initialResults(targets, fromBeat);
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
  class TimedSession {
    constructor(targets, { bpm, startMs, tolMs, chordMs = CHORD_WINDOW_MS, fromBeat = 0, holdFraction = HOLD_FRACTION }) {
      this.targets = targets;
      this.holdFraction = holdFraction;
      this.beatMs = 60000 / bpm;
      this.startMs = startMs;
      this.tolMs = tolMs;
      this.chordMs = chordMs;
      this.fromBeat = fromBeat;
      this.results = initialResults(targets, fromBeat);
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
    // La distanza è dal battito successivo diverso: accordo e melodia sullo stesso battito scadono insieme.
    _expireMs(i) {
      const t = this.targets[i];
      const next = this.targets.find((x) => x.beat > t.beat);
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

  // Le note del primo battito da suonare a partire da fromBeat (targets è ordinato per battito); vuoto se non ce ne sono.
  function firstGroup(targets, fromBeat = 0) {
    const rest = targets.filter((t) => t.beat >= fromBeat);
    return rest.length ? rest.filter((t) => t.beat === rest[0].beat) : [];
  }

  // La prima nota dell'esercizio (o del punto da cui si riparte) avvia la prova se non ce n'è una in corso (mai partita, fermata o finita).
  function startsOn(session, targets, midi, fromBeat = 0) {
    return (!session || session.finished) && firstGroup(targets, fromBeat).some((t) => t.midis.includes(midi));
  }

  // Battito di inizio della battuta n (da 1); bars = battito di inizio di ciascuna. Fuori misura o non numerico: la prima/l'ultima.
  function beatOfBar(bars, n) {
    if (!bars.length) return 0;
    const i = Number.isFinite(n) ? Math.min(bars.length, Math.max(1, Math.floor(n))) : 1;
    return bars[i - 1];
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

  // Dopo l'avvio del dispositivo audio outputLatency non è subito quella vera: misurato in Chromium (0 -> 0,24 s a gradini in ~0,4 s dopo il primo currentTime > 0), mentre il codice lo legge una volta sola per fissare gli istanti della conta.
  // samples = [{t: ms, lat: secondi}] in ordine di tempo. Stabile quando le misure coprono almeno LATENCY_SETTLE_MS e differiscono meno di LATENCY_TOL_MS; se il browser non la espone (lat non finito) non c'è nulla da aspettare.
  const LATENCY_SETTLE_MS = 250, LATENCY_TOL_MS = 2;
  function latencySettled(samples) {
    if (!samples.length) return false;
    const last = samples[samples.length - 1];
    if (!Number.isFinite(last.lat)) return true;
    if (samples[0].t > last.t - LATENCY_SETTLE_MS) return false;
    const recent = samples.filter((s) => last.t - s.t <= LATENCY_SETTLE_MS).map((s) => s.lat * 1000);
    return recent.every(Number.isFinite) && Math.max(...recent) - Math.min(...recent) <= LATENCY_TOL_MS;
  }

  // performance.now() (ms) a cui si sente l'istante whenSec del contesto audio, da ts = audioContext.getOutputTimestamp(): contextTime è ciò che esce ora dalle casse, performanceTime il momento della misura.
  // Più esatto di currentTime + outputLatency: currentTime avanza a scatti di un buffer (~10 ms) e letto in un momento qualsiasi ritarda in media di mezzo scatto (misurato: 8-12 ms). null se la misura non c'è o non è ancora valida.
  function audibleMs(whenSec, ts) {
    if (!ts || !Number.isFinite(ts.contextTime) || !Number.isFinite(ts.performanceTime) || ts.performanceTime <= 0) return null;
    return ts.performanceTime + (whenSec - ts.contextTime) * 1000;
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

  // Dettaglio di ogni prova (archivio a parte dai progressi: IndexedDB nel browser, tabella runs del DB SQLite sul server): come è andata ogni nota, ogni tasto premuto/rilasciato, le impostazioni e le righe del registro.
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

  // Identificativo di una prova: millisecondi della data, modalità e un hash (FNV-1a) del nome dello spartito. Con la stessa lunghezza si ordina per data anche come testo; è la chiave della prova nell'archivio del browser e nel DB del server.
  const RUN_ID_RE = /^\d{10,14}-(wait|timed)-[0-9a-f]{8}$/;
  const isRunId = (v) => typeof v === 'string' && RUN_ID_RE.test(v);
  function runId(run) {
    let h = 0x811c9dc5;
    for (let i = 0; i < run.score.length; i++) h = Math.imul(h ^ run.score.charCodeAt(i), 0x01000193) >>> 0;
    return `${Date.parse(run.at)}-${run.mode}-${h.toString(16).padStart(8, '0')}`;
  }

  // Riepilogo di una prova per l'elenco e le statistiche, senza tasti, registro e impostazioni (che pesano molto di più): la prova validata e il suo id. null se la prova non è valida.
  function runDigest(run) {
    const l = cleanRunDetail(run);
    if (!l) return null;
    return { id: runId(l), score: l.score, mode: l.mode, percent: l.percent, stars: l.stars, bpm: l.bpm, at: l.at, fromBeat: l.fromBeat, beatsPerBar: l.beatsPerBar, notes: l.notes };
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
  // Lo stesso calcolo una prova alla volta: add(prova) in ordine di data (dalla più vecchia), result() quando si vuole (anche tra un add e l'altro). Non tiene le prove: per nota solo contatori e le ultime RECENT_RUNS prove,
  // così con migliaia di prove la memoria resta quella delle note. Le prove di altri spartiti o modalità e quelle senza note sono ignorate.
  function noteStatsAcc(score, mode) {
    let nRuns = 0;
    const kinds = { missed: 0, late: 0, early: 0, short: 0, wrong: 0 };
    const byKey = new Map(), pairs = new Map(), bars = new Map();
    function add(run) {
      if (!run || run.score !== score || (mode && run.mode !== mode) || !Array.isArray(run.notes)) return;
      nRuns++;
      for (const n of run.notes) {
        if (n.status === 'pending') continue;
        const key = `${n.beat}|${n.midis.join('+')}`;
        let a = byKey.get(key);
        if (!a) byKey.set(key, a = { key, beat: n.beat, midis: n.midis.slice(), runs: 0, errors: 0, counts: { ok: 0, early: 0, late: 0, short: 0, missed: 0 }, wrong: 0, offSum: 0, offN: 0, conf: new Map(), recent: [], beforeSum: 0, beforeN: 0 });
        const bad = n.status !== 'ok' || n.wrong.length > 0;
        a.runs++; a.errors += bad ? 1 : 0; a.counts[n.status]++; a.wrong += n.wrong.length;
        a.recent.push(bad ? 1 : 0);
        if (a.recent.length > RECENT_RUNS) { a.beforeSum += a.recent.shift(); a.beforeN++; }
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
    function result() {
      const mean = (xs) => xs.reduce((x, y) => x + y, 0) / xs.length;
      const notes = [...byKey.values()].map((a) => {
        let trend = null;
        if (a.recent.length >= TREND_MIN && a.beforeN >= TREND_MIN) {
          const d = mean(a.recent) - a.beforeSum / a.beforeN;
          trend = d <= -TREND_DELTA ? 'better' : d >= TREND_DELTA ? 'worse' : 'same';
        }
        return {
          key: a.key, beat: a.beat, midis: a.midis.slice(), runs: a.runs, errors: a.errors, rate: a.errors / a.runs, counts: { ...a.counts }, wrong: a.wrong,
          meanOffsetMs: a.offN ? a.offSum / a.offN : null,
          confusions: [...a.conf].map(([midi, count]) => ({ midi, count })).sort((x, y) => y.count - x.count || x.midi - y.midi), trend,
        };
      }).sort((x, y) => y.rate - x.rate || y.errors - x.errors || x.beat - y.beat);
      const top = ERROR_KINDS.reduce((best, k) => (kinds[k] > (best ? kinds[best] : 0) ? k : best), null);
      return {
        runs: nRuns, notes, kinds: { ...kinds }, common: top,
        pairs: [...pairs].map(([k, count]) => { const [e, p] = k.split('>').map(Number); return { expected: e, played: p, count }; }).sort((x, y) => y.count - x.count || x.expected - y.expected || x.played - y.played),
        bars: [...bars.values()].map((b) => ({ ...b, rate: b.errors / b.attempts })).sort((x, y) => y.rate - x.rate || x.bar - y.bar),
      };
    }
    return { add, result };
  }

  function noteStats(runs, score, mode) {
    const acc = noteStatsAcc(score, mode);
    runs.filter((r) => r && r.score === score && (!mode || r.mode === mode) && Array.isArray(r.notes)).sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0)).forEach(acc.add);
    return acc.result();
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
    if (o.open && typeof o.open === 'object' && !Array.isArray(o.open)) {
      out.open = {};
      Object.keys(o.open).forEach((k) => { if (typeof o.open[k] === 'boolean') out.open[k] = o.open[k]; });
    }
    return out;
  }

  const api = { DURATIONS, SCORE_CATEGORIES, groupByCategory, noteName, noteNameIt, parseToken, parseExercise, targetsOf, buildTargets, targetsFromSteps, CHORD_TYPES, INVERSIONS_IT, maxInversion, chordAnalyze, chordSymbol, chordMidis, chordInfo, labelOf, focusOf, CHORD_WINDOW_MS, HOLD_MIN_BEATS, HOLD_FRACTION, WaitSession, TimedSession, summary, GRADE, grade, HISTORY_MAX, emptyProgress, recordKey, sanitizeProgress, mergeProgress, sameProgress, addRun, removeRun, DELETED_MAX, RUN_MAX, runNotes, runId, cleanRunDetail, noteStats, bestStars, WEEK_GOAL, dayKey, seriesFor, chartFloor, streak, weekStart, weekGoal, startsOn, firstGroup, beatOfBar, countdownAt, countInCue, barAt, beatAt, beatInBar, playheadAt, bridgeAnchors, KEYBOARD_SIZES, keyboardLayout, keyPosition, RESTART_WINDOW_MS, restartKeys, restartAvailable, RestartGesture, outOfRange, keyGuide, sanitizeSettings, stemOwner, beamClips, LATENCY_SETTLE_MS, LATENCY_TOL_MS, latencySettled, audibleMs, runDigest, noteStatsAcc };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Trainer = api;
})(typeof window !== 'undefined' ? window : globalThis);
