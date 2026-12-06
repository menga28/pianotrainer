// Mani da suonare e valutazione di una prova: WaitSession («Aspetta»), TimedSession (a tempo), riepilogo e punteggio.
// Parte di trainer.js (logica pura, nessun accesso a DOM, MIDI o audio): legge i nomi delle parti da cui dipende e ne espone altri in `api` (pubblici, tutti in T) e `shared` (solo per le altre parti).
(function (factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./accordi.js'));
  else { const P = (window.TrainerParts = window.TrainerParts || {}); P['sessioni'] = factory(P['accordi']); }
})(function (accordi) {
  'use strict';

  const { focusOf } = { ...accordi.api, ...accordi.shared };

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

  // Mani da suonare: 'both' entrambe, 'right' solo la melodia (rigo alto), 'left' solo il basso (rigo basso, accordi). Le note dell'altra mano restano nei bersagli ma sono 'skipped': non si valutano, non diventano mai «mancate».
  const HANDS = ['both', 'right', 'left'];
  function inHands(t, hands = 'both') {
    if (!HANDS.includes(hands)) throw new Error('mano da suonare sconosciuta: ' + hands);
    return hands === 'both' || (t.part === 'bass') === (hands === 'left');
  }
  // Lo spartito ha entrambe le mani solo se ha sia melodia sia basso (altrimenti la scelta non ha senso).
  const hasBothHands = (targets) => targets.some((t) => t.part === 'bass') && targets.some((t) => t.part !== 'bass');

  // Risultati iniziali: le note prima di fromBeat (ripartenza da un punto), da toBeat in poi (fine di un intervallo, esclusivo) e quelle della mano non scelta sono 'skipped' e non contano.
  function initialResults(targets, fromBeat, toBeat = Infinity, hands = 'both') {
    return targets.map((t) => ({ status: t.beat < fromBeat || t.beat >= toBeat || !inHands(t, hands) ? 'skipped' : 'pending', offsetMs: null, wrong: [] }));
  }

  // Modalità «aspetta»: il cursore avanza solo con la nota giusta.
  // Un bersaglio può avere più note (accordo): conta quando le ha tutte entro chordMs. Lo stesso vale per le due mani sullo stesso battito: le note di entrambe vanno suonate insieme (in qualsiasi ordine, entro chordMs) e solo allora si passa avanti; con una mano sola da suonare si valuta solo quella.
  class WaitSession {
    constructor(targets, { chordMs = CHORD_WINDOW_MS, fromBeat = 0, toBeat = Infinity, hands = 'both' } = {}) {
      this.targets = targets;
      this.chordMs = chordMs;
      this.fromBeat = fromBeat;
      this.toBeat = toBeat;
      this.hands = hands;
      this.results = initialResults(targets, fromBeat, toBeat, hands);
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
    //TODO: la finestra tra le due mani è la stessa dell'accordo (80 ms, CHORD_WINDOW_MS): provata con tasti sintetici nella pagina ma non con la Q49 vera, e per chi impara può essere stretta (quattro o più tasti con due mani); se serve, una finestra propria per le mani
    // Con più bersagli sullo stesso battito (le due mani) le note ancora da suonare sono quelle di tutti, tenute in una sola mappa con l'istante in cui sono arrivate.
    _together(group, now) {
      if (this._gKey !== group[0]) { this._gKey = group[0]; this._gGot = new Map(); }
      if (now !== undefined) for (const [m, t] of this._gGot) if (now - t > this.chordMs) this._gGot.delete(m);
      return this._gGot;
    }
    _missingTogether(group) {
      const out = [];
      group.forEach((i) => this.targets[i].midis.forEach((m) => { if (!this._gGot.has(m) && !out.includes(m)) out.push(m); }));
      return out;
    }
    press(midi, now) {
      const group = focusOf(this.targets, this.results);
      if (!group.length) return { type: 'extra' };
      const both = group.length > 1;
      if (both) this._together(group, now); else group.forEach((i) => dropStale(this.results[i], now, this.chordMs));
      const i = group.find((k) => this.targets[k].midis.includes(midi));
      if (i === undefined) {
        this.results[group[0]].wrong.push(midi);
        return { type: 'wrong', index: group[0], expected: both ? this._missingTogether(group) : missingOf(this.targets, this.results, group) };
      }
      if (both) {
        this._gGot.set(midi, now === undefined ? 0 : now);
        const missing = this._missingTogether(group);
        if (missing.length) return { type: 'partial', index: i, missing };
        group.forEach((k) => { this.results[k].status = 'ok'; });
        this._gKey = undefined; this._gGot = null;
        return { type: 'ok', index: i };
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
    constructor(targets, { bpm, startMs, tolMs, chordMs = CHORD_WINDOW_MS, fromBeat = 0, toBeat = Infinity, holdFraction = HOLD_FRACTION, hands = 'both' }) {
      this.targets = targets;
      this.holdFraction = holdFraction;
      this.beatMs = 60000 / bpm;
      this.startMs = startMs;
      this.tolMs = tolMs;
      this.chordMs = chordMs;
      this.fromBeat = fromBeat;
      this.toBeat = toBeat;
      this.hands = hands;
      this.results = initialResults(targets, fromBeat, toBeat, hands);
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
        r.heldMs = now - this.timeOf(i);
        r.neededMs = this.holdFraction * this.targets[i].beats * this.beatMs;
        return { type: 'short', index: i, heldMs: r.heldMs, neededMs: r.neededMs };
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

  // La percentuale più alta con cui la prova può ancora finire: gli errori già fatti restano, le note ancora da suonare (e le tenute in corso) si contano tutte a tempo. In «Aspetta» le note da suonare non pesano (finiscono sempre giuste), contano solo gli errori fatti. Senza note da valutare: 0.
  function bestPercent(session, mode) {
    const s = summary(session);
    return grade({ ...s, ok: s.ok + s.pending, pending: 0 }, mode).percent;
  }
  // Tentativo interrotto (riavvio automatico, Ferma, Ricomincia): hasPlay dice se vale la pena salvarlo (almeno una nota già giudicata o un tasto sbagliato; la conta e le note saltate non contano);
  // playedGrade è il punteggio delle sole note già giudicate (quelle ancora da suonare, pending, non sono mancate: l'intero brano non è stato provato), 0 se non ce ne sono.
  function hasPlay(session) {
    const s = summary(session);
    return s.total - s.pending > 0 || s.wrong > 0;
  }
  function playedGrade(session, mode) {
    const s = summary(session), judged = s.total - s.pending;
    return judged > 0 ? grade({ ...s, total: judged, pending: 0 }, mode) : { percent: 0, stars: 0 };
  }

  // Perché una nota non è verde, in righe brevi da scrivere sopra la nota sullo spartito (vuoto se va tutto bene o la nota non si valuta). `nameOf(midi)` dà il nome di un tasto.
  // Dice i tasti sbagliati, quelli che mancano a un accordo scaduto (anche quello tenuto da prima e non ribattuto), gli ms di anticipo o ritardo e quanto è stata tenuta una nota lasciata troppo presto.
  function problemOf(target, r, nameOf) {
    const list = (ms) => ms.map(nameOf).join(', ');
    const lines = [];
    if (r.status === 'skipped') return lines;
    const wrong = [...new Set(r.wrong)];
    if (wrong.length) lines.push('suonato ' + list(wrong));
    if (r.status === 'missed') {
      const missing = r.got && r.got.size ? target.midis.filter((m) => !r.got.has(m)) : [];
      lines.push(missing.length ? (missing.length === 1 ? 'manca ' : 'mancano ') + list(missing) : 'non suonata');
    } else if (r.status === 'early' || r.status === 'late') lines.push(r.status === 'early' ? 'presto' : 'tardi', Math.round(Math.abs(r.offsetMs)) + ' ms');
    else if (r.status === 'short') lines.push('lasciata presto', ...(r.heldMs === undefined ? [] : [`${Math.round(r.heldMs)} su ${Math.round(r.neededMs)} ms`]));
    return lines;
  }

  // Riavvio automatico: vero se la prova non può più arrivare a `minPercent` (es. 80 con più errori di quanti ne ammette l'80%). Soglia assente o 0 e prove senza note da valutare: mai.
  function cannotReach(session, mode, minPercent) {
    if (!(minPercent > 0)) return false;
    const s = summary(session);
    return s.total > 0 && bestPercent(session, mode) < minPercent;
  }

  return {
    api: { HANDS, inHands, hasBothHands, CHORD_WINDOW_MS, HOLD_MIN_BEATS, HOLD_FRACTION, WaitSession, TimedSession, summary, GRADE, grade, bestPercent, cannotReach, hasPlay, playedGrade, problemOf },
    shared: {  },
  };
});
