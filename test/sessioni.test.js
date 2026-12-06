// Test di trainer/sessioni.js (parte di trainer.js). Esegui tutto con: node test.js
const assert = require('assert');
const T = require('../trainer.js');
const { SRC, targets, mk, at } = require('./ausili.js');

// --- modalità aspetta
{
  const s = new T.WaitSession(targets);
  assert.strictEqual(s.press(60).type, 'wrong'); // serve Sol
  assert.strictEqual(s.press(67).type, 'ok');
  assert.strictEqual(s.index, 1);
  assert.deepStrictEqual(s.results[0].wrong, [60]);
  for (const t of targets.slice(1)) assert.strictEqual(s.press(t.midi).type, 'ok');
  assert.ok(s.finished);
  assert.strictEqual(s.press(60).type, 'extra');
}

// --- modalità a tempo: 60 bpm => 1 battito = 1000 ms; primo battito a t=10000, tolleranza 100 ms
{
  // tutto perfetto
  const s = mk();
  targets.forEach((t, i) => assert.strictEqual(s.press(t.midi, at(i) + 20).type, 'ok'));
  assert.ok(!s.finished); // l'ultima semiminima va ancora tenuta (HOLD_MIN_BEATS)
  s.tick(at(targets.length - 1) + 750);
  assert.ok(s.finished);
  const m = T.summary(s);
  assert.strictEqual(m.ok, 12);
  assert.ok(Math.abs(m.meanOffsetMs - 20) < 1e-9);
}
{
  // presto e tardi
  const s = mk();
  assert.strictEqual(s.press(67, at(0) - 150).type, 'early');
  assert.strictEqual(s.results[0].offsetMs, -150);
  assert.strictEqual(s.press(64, at(1) + 180).type, 'late');
  assert.strictEqual(s.press(60, at(2) + 100).type, 'ok'); // al limite della tolleranza
}
{
  // nota sbagliata: resta in attesa, poi quella giusta vale
  const s = mk();
  assert.strictEqual(s.press(62, at(0) + 10).type, 'wrong');
  assert.strictEqual(s.results[0].status, 'pending');
  assert.strictEqual(s.press(67, at(0) + 60).type, 'ok');
  assert.deepStrictEqual(s.results[0].wrong, [62]);
}
{
  // nota mancata: la seconda viene saltata, la terza suonata a tempo vale per la terza
  const s = mk();
  s.press(67, at(0));
  // corcheo (0.5 battiti = 500 ms): scade dopo max(100, 250) = 250 ms dopo l'istante atteso
  assert.strictEqual(s.press(60, at(2) + 5).type, 'ok');
  assert.strictEqual(s.results[1].status, 'missed');
  assert.strictEqual(s.results[2].status, 'ok');
}
{
  // tick segna le mancate col passare del tempo
  const s = mk();
  assert.strictEqual(s.tick(at(0) + 50), false);
  assert.strictEqual(s.tick(at(0) + 600), true);
  assert.strictEqual(s.results[0].status, 'missed');
  const m = T.summary(s);
  assert.strictEqual(m.missed >= 1, true);
}
{
  // conta iniziale ignorata
  const s = mk();
  assert.strictEqual(s.press(67, 5000).type, 'ignored');
  assert.strictEqual(s.results[0].status, 'pending');
  // dopo la fine, tasti in più
  targets.forEach((t, i) => s.press(t.midi, at(i)));
  assert.strictEqual(s.press(60, 20000).type, 'extra');
}

// --- partenza: la prima nota dell'esercizio fa partire (o ripartire) da capo, senza pulsante Inizia
{
  const first = targets[0].midi;
  assert.strictEqual(T.startsOn(null, targets, first), true); // nessuna sessione: la prima nota avvia
  assert.strictEqual(T.startsOn(null, targets, targets[1].midi), false); // un'altra nota no
  const w = new T.WaitSession(targets);
  assert.strictEqual(T.startsOn(w, targets, first), false); // sessione in corso: è una nota normale
  for (const t of targets) w.press(t.midi);
  assert.ok(w.finished);
  assert.strictEqual(T.startsOn(w, targets, first), true); // a brano finito riparte
  assert.strictEqual(T.startsOn(w, targets, targets[1].midi), false);
  const t = mk();
  assert.strictEqual(T.startsOn(t, targets, first), false); // a tempo, non finita
  targets.forEach((x, i) => t.press(x.midi, at(i)));
  t.tick(at(targets.length - 1) + 1000); // l'ultima nota è stata tenuta
  assert.ok(t.finished);
  assert.strictEqual(T.startsOn(t, targets, first), true);
}

// --- gruppo da suonare ora: i bersagli ancora da suonare sul primo battito rimasto
{
  const tg = T.buildTargets(T.parseExercise('g4/q e4/q | g4/q'), T.parseExercise('c3+e3+g3/h | c3+e3+g3/q'));
  // ordine: accordo@0, G@0, E@1, accordo@2, G@2
  const pend = () => tg.map(() => ({ status: 'pending' }));
  assert.deepStrictEqual(T.focusOf(tg, pend()), [0, 1]);
  let r = pend(); r[0].status = 'ok';
  assert.deepStrictEqual(T.focusOf(tg, r), [1]);
  r[1].status = 'late';
  assert.deepStrictEqual(T.focusOf(tg, r), [2]);
  r[2].status = 'missed';
  assert.deepStrictEqual(T.focusOf(tg, r), [3, 4]);
  r = pend(); r[1].status = 'ok'; // la mano destra può arrivare prima
  assert.deepStrictEqual(T.focusOf(tg, r), [0]);
  tg.forEach((_, i) => { r[i].status = 'ok'; });
  assert.deepStrictEqual(T.focusOf(tg, r), []);
  assert.deepStrictEqual(T.focusOf([], []), []);

  // si parte con una qualsiasi nota del primo gruppo (accordo o melodia), non con le altre
  const [C3, E3, G3, G4, E4] = [48, 52, 55, 67, 64];
  [C3, E3, G3, G4].forEach((m) => assert.strictEqual(T.startsOn(null, tg, m), true, 'parte con ' + m));
  assert.strictEqual(T.startsOn(null, tg, E4), false);

  // guida: nel gruppo ci sono tutte le note dell'accordo e della melodia; «dopo» è il gruppo seguente
  assert.deepStrictEqual(T.keyGuide(tg, pend(), null, 0), { now: [C3, E3, G3, G4], next: [E4] });
  r = pend(); r[0].status = 'ok'; r[1].status = 'ok'; r[2].status = 'ok';
  assert.deepStrictEqual(T.keyGuide(tg, r, null, 0), { now: [C3, E3, G3, G4], next: [] }); // accordo e G alla battuta 2: nessun gruppo dopo
  // a tempo: prima del limite solo «dopo»
  assert.deepStrictEqual(T.keyGuide(tg, pend(), -1, 0.2), { now: [], next: [C3, E3, G3, G4] });
  assert.deepStrictEqual(T.keyGuide(tg, pend(), -0.2, 0.2), { now: [C3, E3, G3, G4], next: [E4] });
  // una nota presente sia nel gruppo «ora» sia in «dopo» non compare due volte nello stesso elenco
  const dup = T.buildTargets(T.parseExercise('g4/q g4/q'), T.parseExercise('g3+b3+d4/q g3+b3+d4/q'));
  assert.deepStrictEqual(T.keyGuide(dup, dup.map(() => ({ status: 'pending' })), null, 0).now, [55, 59, 62, 67]);
}

// --- sessioni con accordi: le note di un accordo devono arrivare entro la finestra (80 ms), in qualsiasi ordine
{
  const MEL = 'g4/q e4/8 c4/8 | g4/8 g4/8 e4/8 c4/8 | g4/q c4/q';
  const BAS = 'c3+e3+g3/h | c3+e3+g3/h | c3+e3+g3/h';
  const tg = T.buildTargets(T.parseExercise(MEL), T.parseExercise(BAS));
  const ix = (part, beat) => tg.findIndex((t) => t.part === part && t.beat === beat);
  const [CH0, G0, E1] = [ix('bass', 0), ix('melody', 0), ix('melody', 1)];
  const [C3, E3, G3, G4, E4] = [48, 52, 55, 67, 64];
  assert.strictEqual(T.CHORD_WINDOW_MS, 80);
  assert.deepStrictEqual([CH0, G0, E1], [0, 1, 2]);

  // aspetta: le note di un battito, di una mano o di due, valgono solo se arrivano tutte insieme (entro 80 ms l'una dall'altra, in qualsiasi ordine): non si passa avanti con una mano sola
  {
    const s = new T.WaitSession(tg);
    assert.strictEqual(s.press(E3, 0).type, 'partial');
    assert.strictEqual(s.press(C3, 10).type, 'partial');
    const m = s.press(G4, 20);
    assert.deepStrictEqual([m.type, m.index, m.missing], ['partial', G0, [G3]]); // la melodia da sola non vale: manca ancora il Sol3 dell'accordo
    assert.strictEqual(s.index, 0);
    assert.deepStrictEqual([s.results[CH0].status, s.results[G0].status], ['pending', 'pending']);
    const c = s.press(G3, 30);
    assert.strictEqual(c.type, 'ok');
    assert.deepStrictEqual([s.results[CH0].status, s.results[G0].status], ['ok', 'ok']); // si completano insieme
    assert.strictEqual(s.index, 2); // si passa al battito dopo
    assert.strictEqual(s.press(C3, 40).type, 'wrong'); // il gruppo ora è solo E4: l'accordo del battito 2 non è ancora da suonare
  }
  // la melodia per prima, poi l'accordo
  {
    const s = new T.WaitSession(tg);
    assert.deepStrictEqual([s.press(G4, 0).type, s.press(C3, 10).type, s.press(E3, 20).type], ['partial', 'partial', 'partial']);
    assert.strictEqual(s.press(G3, 30).type, 'ok');
    assert.strictEqual(s.index, 2);
  }
  // le due mani a più di 80 ms l'una dall'altra non contano insieme: la prima nota è caduta e va ripetuta
  {
    const s = new T.WaitSession(tg);
    s.press(G4, 0);
    s.press(C3, 200); s.press(E3, 210);
    const late = s.press(G3, 220);
    assert.deepStrictEqual([late.type, late.missing], ['partial', [G4]]);
    assert.strictEqual(s.index, 0);
    assert.strictEqual(s.press(G4, 230).type, 'ok'); // le tre note dell'accordo sono vicine: ora c'è anche la melodia
    assert.strictEqual(s.index, 2);
  }
  // la finestra: la nota più vecchia di 80 ms non conta più (80 esatti sì)
  {
    const s = new T.WaitSession(tg);
    s.press(C3, 0); s.press(E3, 50);
    const late = s.press(G3, 120);
    assert.strictEqual(late.type, 'partial'); // C3 è caduta, restano E3 e G3
    assert.strictEqual(s.results[CH0].status, 'pending');
    assert.strictEqual(s.press(G4, 125).type, 'partial'); // manca C3
    assert.strictEqual(s.press(C3, 130).type, 'ok'); // E3 è di 80 ms prima: ancora valida
  }
  // una nota estranea: errore, i progressi restano; `expected` elenca le note che mancano al gruppo
  {
    const s = new T.WaitSession(tg);
    s.press(C3, 0);
    const w = s.press(62, 10);
    assert.strictEqual(w.type, 'wrong');
    assert.deepStrictEqual(w.expected, [E3, G3, G4]);
    assert.deepStrictEqual(s.results[CH0].wrong, [62]);
    assert.strictEqual(s.press(E3, 20).type, 'partial');
    assert.strictEqual(s.press(G3, 30).type, 'partial');
    assert.strictEqual(s.press(G4, 40).type, 'ok');
  }
  // senza istante (come nei test sopra) non c'è finestra; una nota sola segue la regola di sempre
  {
    const s = new T.WaitSession(tg);
    [C3, E3, G3, G4].forEach((m) => s.press(m));
    assert.strictEqual(s.index, 2);
    assert.strictEqual(s.press(E4).type, 'ok');
    const s1 = new T.WaitSession(T.targetsOf(T.parseExercise('g4/q')));
    assert.deepStrictEqual(s1.press(60).expected, [67]);
  }
  // una mano sola da suonare: l'altra è saltata e non si aspetta
  {
    const s = new T.WaitSession(tg, { hands: 'right' });
    assert.strictEqual(s.press(G4, 0).type, 'ok');
    const l = new T.WaitSession(tg, { hands: 'left' });
    assert.deepStrictEqual([l.press(C3, 0).type, l.press(E3, 10).type, l.press(G3, 20).type], ['partial', 'partial', 'ok']);
  }
  // un brano intero: ogni bersaglio conta una volta
  {
    const s = new T.WaitSession(tg);
    for (let n = 0; !s.finished; n++) T.focusOf(s.targets, s.results).forEach((i) => s.targets[i].midis.forEach((m, k) => s.press(m, n * 1000 + k)));
    assert.ok(s.finished);
    assert.strictEqual(T.summary(s).total, tg.length);
    assert.strictEqual(T.summary(s).ok, tg.length);
    assert.strictEqual(s.press(C3, 99999).type, 'extra');
  }

  // a tempo: 60 bpm, primo battito a 10000, tolleranza 100 ms
  const mk2 = () => new T.TimedSession(tg, { bpm: 60, startMs: 10000, tolMs: 100 });
  const at2 = (i) => 10000 + tg[i].beat * 1000;
  {
    // l'offset dell'accordo è quello dell'ultima nota, che lo completa; la melodia ha il suo
    const s = mk2();
    assert.strictEqual(s.press(C3, at2(CH0) + 5).type, 'partial');
    assert.strictEqual(s.press(E3, at2(CH0) + 20).type, 'partial');
    const m = s.press(G4, at2(CH0) + 25);
    assert.deepStrictEqual([m.type, m.index, m.offsetMs], ['ok', G0, 25]);
    const c = s.press(G3, at2(CH0) + 60);
    assert.deepStrictEqual([c.type, c.index, c.offsetMs], ['ok', CH0, 60]);
    assert.strictEqual(s.results[CH0].offsetMs, 60);
    assert.strictEqual(s.results[G0].offsetMs, 25);
  }
  {
    // accordo in ritardo: lo stato viene dall'ultima nota
    const s = mk2();
    s.press(C3, at2(CH0) + 120); s.press(E3, at2(CH0) + 150);
    const c = s.press(G3, at2(CH0) + 190);
    assert.deepStrictEqual([c.type, c.offsetMs], ['late', 190]);
    // in anticipo
    const e = mk2();
    e.press(E3, at2(CH0) - 200); e.press(C3, at2(CH0) - 170);
    assert.strictEqual(e.press(G3, at2(CH0) - 150).type, 'early');
  }
  {
    // accordo non «insieme»: le note troppo vecchie cadono e l'accordo si completa solo con tre note entro 80 ms
    const s = mk2(), t0 = at2(CH0);
    s.press(C3, t0); s.press(E3, t0 + 50);
    assert.strictEqual(s.press(G3, t0 + 200).type, 'partial');
    assert.strictEqual(s.results[CH0].status, 'pending');
    s.press(C3, t0 + 210);
    const c = s.press(E3, t0 + 220);
    assert.deepStrictEqual([c.type, c.offsetMs], ['late', 220]);
  }
  {
    // accordo mancato: scade dopo mezzo battito (il prossimo battito è 1 battito dopo), la melodia suonata resta valida
    const s = mk2();
    s.press(G4, at2(G0));
    assert.strictEqual(s.tick(at2(CH0) + 300), false); // con la scadenza calcolata sul battito dopo, non su uno stesso battito
    assert.strictEqual(s.results[CH0].status, 'pending');
    assert.strictEqual(s.tick(at2(CH0) + 600), true);
    assert.strictEqual(s.results[CH0].status, 'missed');
    assert.strictEqual(s.results[G0].status, 'ok');
    // l'E4 del battito dopo ora si può suonare
    assert.strictEqual(s.press(E4, at2(E1)).type, 'ok');
  }
  {
    // finché il gruppo del battito 0 non è risolto, una nota del battito dopo è un errore
    const s = mk2();
    const w = s.press(E4, at2(CH0) + 10);
    assert.strictEqual(w.type, 'wrong');
    assert.deepStrictEqual(w.expected, [C3, E3, G3, G4]);
    assert.deepStrictEqual(s.results[CH0].wrong, [E4]);
  }
  {
    // un brano suonato a tempo: ogni bersaglio conta una volta
    const s = mk2();
    tg.forEach((t, i) => t.midis.forEach((m, k) => s.press(m, at2(i) + 10 + k * 5)));
    s.tick(at2(tg.length - 1) + 10000); // le note lunghe finali sono state tenute
    assert.ok(s.finished);
    const sum = T.summary(s);
    assert.deepStrictEqual([sum.total, sum.ok, sum.wrong], [tg.length, tg.length, 0]);
  }
}

// --- ripartire da un punto: le note prima della battuta scelta sono «skipped» e non contano
{
  const from = 4; // un battito in mezzo al brano di SRC (la 3ª battuta inizia al battito 4)
  const idx = targets.findIndex((t) => t.beat >= from);
  const before = targets.filter((t) => t.beat < from).length;
  assert.ok(before > 0 && idx === before);

  const w = new T.WaitSession(targets, { fromBeat: from });
  assert.deepStrictEqual(w.results.map((r) => r.status === 'skipped'), targets.map((t) => t.beat < from));
  assert.strictEqual(w.index, idx); // la prima nota da suonare è la prima dopo il punto
  assert.deepStrictEqual(T.focusOf(w.targets, w.results), [idx]);
  assert.strictEqual(w.press(targets[idx].midi).type, 'ok');
  targets.slice(idx + 1).forEach((t) => assert.strictEqual(w.press(t.midi).type, 'ok'));
  assert.ok(w.finished);
  const sw = T.summary(w);
  assert.deepStrictEqual([sw.total, sw.skipped, sw.ok], [targets.length - before, before, targets.length - before]); // il totale non conta le saltate
  assert.strictEqual(new T.WaitSession(targets).results.every((r) => r.status === 'pending'), true); // senza fromBeat nulla cambia

  // a tempo: startMs resta l'istante del battito 0, la partenza (goMs) è quella del battito `from`; la conta iniziale finisce lì
  const ts = new T.TimedSession(targets, { bpm: 60, startMs: 10000, tolMs: 100, fromBeat: from });
  assert.strictEqual(ts.goMs, 10000 + from * 1000);
  assert.strictEqual(ts.timeOf(idx), 10000 + targets[idx].beat * 1000); // gli istanti attesi non si spostano
  assert.strictEqual(ts.press(targets[idx].midi, ts.goMs - 3000).type, 'ignored'); // conta iniziale
  assert.strictEqual(ts.results[idx].status, 'pending');
  assert.strictEqual(ts.tick(ts.goMs - 100), false); // le saltate non diventano «mancate» col tempo
  assert.strictEqual(ts.results.slice(0, idx).every((r) => r.status === 'skipped'), true);
  targets.slice(idx).forEach((t, k) => assert.strictEqual(ts.press(t.midi, ts.timeOf(idx + k) + 10).type, 'ok'));
  ts.tick(ts.timeOf(targets.length - 1) + 1000); // l'ultima nota è stata tenuta
  assert.ok(ts.finished);
  const st = T.summary(ts);
  assert.deepStrictEqual([st.total, st.skipped, st.ok, st.missed], [targets.length - before, before, targets.length - before, 0]);
  assert.ok(Math.abs(st.meanOffsetMs - 10) < 1e-9);
  assert.strictEqual(new T.TimedSession(targets, { bpm: 60, startMs: 10000, tolMs: 100 }).goMs, 10000); // senza fromBeat parte dal battito 0

  // la nota che fa partire è la prima dopo il punto, non quella d'inizio brano
  assert.strictEqual(T.startsOn(null, targets, targets[idx].midi, from), true);
  assert.strictEqual(T.startsOn(null, targets, targets[0].midi, from), targets[0].midi === targets[idx].midi);
  assert.strictEqual(T.startsOn(null, targets, targets[idx + 1].midi, from), targets[idx + 1].midi === targets[idx].midi);
  assert.deepStrictEqual(T.firstGroup(targets, from).map((t) => t.beat), [targets[idx].beat]);
  assert.deepStrictEqual(T.firstGroup(targets, 0), [targets[0]]);
  assert.deepStrictEqual(T.firstGroup(targets, 999), []); // oltre la fine: nessuna nota
  assert.strictEqual(T.startsOn(null, targets, targets[0].midi, 999), false);
}

// --- note lunghe: vanno tenute premute (a tempo), un accordo da 4/4 rilasciato subito non è corretto
{
  const C3 = 48, E3 = 52, G3 = 55, G4 = 67;
  // 60 bpm: 1 battito = 1000 ms, primo battito a 10000; accordo intero (4 battiti) poi una semiminima
  const tg = [
    { midi: C3, midis: [C3, E3, G3], chord: true, beat: 0, beats: 4, part: 'bass' },
    { midi: G4, midis: [G4], chord: false, beat: 4, beats: 1, part: 'melody' },
  ];
  const mk3 = (o = {}) => new T.TimedSession(tg, { bpm: 60, startMs: 10000, tolMs: 100, ...o });
  const chord = (s, t = 10000) => { s.press(C3, t); s.press(E3, t + 10); return s.press(G3, t + 20); };
  assert.strictEqual(T.HOLD_MIN_BEATS, 1);
  assert.strictEqual(T.HOLD_FRACTION, 0.75);
  {
    // rilasciato subito: preso a tempo ma non tenuto, non vale come corretto
    const s = mk3();
    assert.strictEqual(chord(s).type, 'ok');
    const r = s.release(E3, 10150);
    assert.deepStrictEqual([r.type, r.index, r.heldMs, r.neededMs], ['short', 0, 150, 3000]); // tenuto 150 ms dall'istante atteso; serve il 75% di 4000 ms
    assert.strictEqual(s.results[0].status, 'short');
    assert.strictEqual(s.results[0].offsetMs, 20); // l'attacco resta misurato
    s.press(G4, 14000);
    s.tick(14750); // anche la semiminima finale va tenuta
    assert.ok(s.finished);
    const m = T.summary(s);
    assert.deepStrictEqual([m.ok, m.short, m.missed, m.total], [1, 1, 0, 2]);
  }
  {
    // basta lasciare una sola nota dell'accordo
    const s = mk3();
    chord(s);
    assert.strictEqual(s.release(C3, 11000).type, 'short');
  }
  {
    // tenuto fino al 75% della durata: il rilascio dopo è lecito, e la sessione non finisce prima
    const s = new T.TimedSession(tg.slice(0, 1), { bpm: 60, startMs: 10000, tolMs: 100 });
    chord(s);
    assert.strictEqual(s.finished, false); // l'accordo è ancora da tenere
    assert.strictEqual(s.tick(12999), false);
    assert.strictEqual(s.finished, false);
    s.tick(13000);
    assert.ok(s.finished);
    assert.strictEqual(s.release(E3, 13500), null); // già valutato
    assert.strictEqual(s.results[0].status, 'ok');
  }
  {
    // rilascio proprio al 75%: va bene
    const s = mk3();
    chord(s);
    assert.strictEqual(s.release(G3, 13000), null);
    assert.strictEqual(s.results[0].status, 'ok');
  }
  {
    // la durata si misura dall'istante atteso, non da quello della pressione: un attacco in anticipo non accorcia l'impegno
    const s = mk3();
    chord(s, 9850);
    assert.strictEqual(s.release(C3, 12500).type, 'short'); // 2650 ms dopo l'attacco ma prima del 75% dell'istante atteso
  }
  {
    // la semiminima (1 battito, HOLD_MIN_BEATS) va tenuta il 75%: rilasciata subito diventa short, tenuta 750 ms va bene
    const s = mk3();
    chord(s);
    assert.strictEqual(s.press(G4, 14000).type, 'ok');
    const r = s.release(G4, 14010);
    assert.deepStrictEqual([r.type, r.index, r.neededMs], ['short', 1, 750]);
    assert.strictEqual(s.results[1].status, 'short');
    const s2 = mk3();
    chord(s2);
    s2.press(G4, 14000);
    assert.strictEqual(s2.release(G4, 14750), null);
    assert.strictEqual(s2.results[1].status, 'ok');
  }
  {
    // la croma (sotto HOLD_MIN_BEATS) non ha obbligo di tenuta
    const tc = [{ midi: G4, midis: [G4], chord: false, beat: 0, beats: 0.5, part: 'melody' }];
    const s = new T.TimedSession(tc, { bpm: 60, startMs: 10000, tolMs: 100 });
    assert.strictEqual(s.press(G4, 10000).type, 'ok');
    assert.strictEqual(s.release(G4, 10010), null);
    assert.strictEqual(s.results[0].status, 'ok');
  }
  {
    // una nota rilasciata prima che l'accordo sia completo non conta più per l'accordo
    const s = mk3();
    s.press(C3, 10000);
    assert.strictEqual(s.release(C3, 10010), null);
    assert.strictEqual(s.press(E3, 10020).type, 'partial');
    const p = s.press(G3, 10030);
    assert.deepStrictEqual([p.type, p.missing], ['partial', [C3]]);
    assert.strictEqual(s.press(C3, 10040).type, 'ok');
  }
  {
    // note estranee o mai valutate: nessun effetto
    const s = mk3();
    assert.strictEqual(s.release(60, 10000), null);
    chord(s);
    assert.strictEqual(s.release(60, 10100), null);
    assert.strictEqual(s.results[0].status, 'ok');
  }
  {
    // holdFraction 0 spegne il controllo
    const s = mk3({ holdFraction: 0 });
    chord(s);
    assert.strictEqual(s.release(E3, 10100), null);
    assert.strictEqual(s.results[0].status, 'ok');
  }
  {
    // un accordo mancato non ha tenuta
    const s = mk3();
    s.tick(12001);
    assert.strictEqual(s.results[0].status, 'missed');
    assert.strictEqual(s.release(C3, 12100), null);
  }
  {
    // «aspetta» non ha tempo: nessun rilascio da valutare
    const s = new T.WaitSession(tg);
    s.press(C3, 0); s.press(E3, 10); s.press(G3, 20);
    assert.strictEqual(s.release(E3, 30), null);
    assert.strictEqual(s.results[0].status, 'ok');
  }
}

// --- punteggio e stelle a fine prova
{
  const sm = (o) => Object.assign({ total: 0, ok: 0, early: 0, late: 0, short: 0, missed: 0, wrong: 0 }, o);
  // a tempo: ogni nota vale 1 se a tempo, W_PARTIAL se presto/tardi/rilasciata presto, 0 se mancata; ogni nota sbagliata toglie WRONG_PENALTY
  const { PARTIAL_WEIGHT: PW, WRONG_PENALTY: WP, STAR_MIN } = T.GRADE;
  const pct = (points, total) => Math.round(100 * Math.max(0, points) / total);
  {
    const g = T.grade(sm({ total: 10, ok: 10 }), 'timed');
    assert.strictEqual(g.percent, 100);
    assert.strictEqual(g.stars, 3);
  }
  {
    const s = sm({ total: 20, ok: 10, early: 3, late: 2, short: 1, missed: 4, wrong: 2 });
    const g = T.grade(s, 'timed');
    assert.strictEqual(g.percent, pct(10 + PW * (3 + 2 + 1) - WP * 2, 20));
  }
  {
    // le note sbagliate non portano sotto zero
    const g = T.grade(sm({ total: 2, ok: 0, missed: 2, wrong: 50 }), 'timed');
    assert.strictEqual(g.percent, 0);
    assert.strictEqual(g.stars, 0);
  }
  {
    // le soglie delle stelle: 3, 2, 1 al minimo, 0 sotto la prima; provate sul valore esatto e poco sotto, con total 1000 per avere un punto per ogni 0,1%
    for (const [stars, min] of [[1, STAR_MIN[0]], [2, STAR_MIN[1]], [3, STAR_MIN[2]]]) {
      assert.strictEqual(T.grade(sm({ total: 1000, ok: min * 10 }), 'timed').stars, stars, `${min}%`);
      assert.strictEqual(T.grade(sm({ total: 1000, ok: min * 10 - 10 }), 'timed').stars, stars - 1, `${min - 1}%`);
    }
    assert.ok(STAR_MIN[0] < STAR_MIN[1] && STAR_MIN[1] < STAR_MIN[2] && STAR_MIN[2] <= 100);
  }
  {
    // il punteggio più alto è sempre il migliore: più note a tempo non peggiorano mai
    let prev = -1;
    for (let ok = 0; ok <= 10; ok++) {
      const g = T.grade(sm({ total: 10, ok, missed: 10 - ok }), 'timed');
      assert.ok(g.percent >= prev);
      prev = g.percent;
    }
  }
  {
    // nessuna nota da suonare: niente da valutare
    const g = T.grade(sm({ total: 0 }), 'timed');
    assert.strictEqual(g.percent, 0);
    assert.strictEqual(g.stars, 0);
  }
  // aspetta: tutte le note finiscono giuste, contano solo gli errori
  {
    const w = (wrong) => T.grade(sm({ total: 10, ok: 10, wrong }), 'wait');
    assert.strictEqual(w(0).percent, 100);
    assert.strictEqual(w(0).stars, 3);
    assert.strictEqual(w(1).stars, 2);
    assert.strictEqual(w(2).stars, 2);
    assert.strictEqual(w(3).stars, 1);
    assert.strictEqual(w(90).stars, 1);
    assert.strictEqual(w(10).percent, Math.round(100 * 10 / (10 + 10)));
  }
  // con le sessioni vere: tutte a tempo = 3 stelle, tutte mancate = 0, mezze note sbagliate = meno del massimo
  {
    const good = mk();
    targets.forEach((t, i) => good.press(t.midi, at(i)));
    assert.deepStrictEqual(T.grade(T.summary(good), 'timed'), { percent: 100, stars: 3 });
    const bad = mk();
    bad.tick(1e9);
    assert.deepStrictEqual(T.grade(T.summary(bad), 'timed'), { percent: 0, stars: 0 });
    const half = mk();
    targets.forEach((t, i) => { if (i % 2) half.press(t.midi, at(i)); });
    half.tick(1e9);
    const sh = T.summary(half);
    assert.strictEqual(T.grade(sh, 'timed').percent, Math.round(100 * sh.ok / sh.total));
    const w = new T.WaitSession(targets);
    targets.forEach((t) => { w.press(t.midi + 1); w.press(t.midi); });
    assert.strictEqual(T.grade(T.summary(w), 'wait').stars, 1);
  }
}

// --- mani da suonare: l'altra mano non si valuta («skipped»), record e grafico per mano
{
  const tg = T.buildTargets(T.parseExercise('g4/q e4/8 c4/8 | g4/h'), T.parseExercise('c3+e3+g3/h | c3+e3+g3/h'));
  const mel = tg.filter((t) => t.part === 'melody'), bas = tg.filter((t) => t.part === 'bass');
  assert.deepStrictEqual(T.HANDS, ['both', 'right', 'left']);
  assert.strictEqual(T.hasBothHands(tg), true);
  assert.strictEqual(T.hasBothHands(mel), false);
  assert.strictEqual(T.hasBothHands(bas), false);
  assert.strictEqual(T.hasBothHands([]), false);
  assert.deepStrictEqual(tg.map((t) => T.inHands(t, 'both')), tg.map(() => true));
  assert.deepStrictEqual(tg.map((t) => T.inHands(t, 'right')), tg.map((t) => t.part === 'melody'));
  assert.deepStrictEqual(tg.map((t) => T.inHands(t, 'left')), tg.map((t) => t.part === 'bass'));
  assert.throws(() => T.inHands(tg[0], 'boh'), /mano/);

  // «aspetta»: con la sola destra le note del basso sono saltate e la prova finisce suonando solo la melodia
  const w = new T.WaitSession(tg, { hands: 'right' });
  assert.deepStrictEqual(w.results.map((r) => r.status === 'skipped'), tg.map((t) => t.part === 'bass'));
  mel.forEach((t) => assert.strictEqual(w.press(t.midi, 0).type, 'ok'));
  assert.strictEqual(w.finished, true);
  const sw = T.summary(w);
  assert.deepStrictEqual([sw.total, sw.ok, sw.skipped, sw.missed], [mel.length, mel.length, bas.length, 0]);
  assert.strictEqual(T.grade(sw).percent, 100);
  // con la sola sinistra conta solo l'accordo; una nota della melodia non è attesa
  const wl = new T.WaitSession(tg, { hands: 'left' });
  assert.deepStrictEqual(wl.results.map((r) => r.status === 'skipped'), tg.map((t) => t.part === 'melody'));
  assert.strictEqual(wl.press(mel[0].midi, 0).type, 'wrong');
  assert.strictEqual(wl.press(bas[0].midis[0], 10).type, 'partial');
  // default = entrambe, come prima; mani e intervallo insieme
  assert.deepStrictEqual(new T.WaitSession(tg).results.map((r) => r.status), tg.map(() => 'pending'));
  assert.deepStrictEqual(new T.WaitSession(tg, { hands: 'both' }).results.map((r) => r.status), tg.map(() => 'pending'));
  const wr = new T.WaitSession(tg, { hands: 'right', fromBeat: 2 });
  assert.deepStrictEqual(wr.results.map((r) => r.status), tg.map((t) => (t.part === 'bass' || t.beat < 2 ? 'skipped' : 'pending')));
  assert.throws(() => new T.WaitSession(tg, { hands: 'boh' }), /mano/);

  // a tempo: la mano non scelta non diventa mai «mancata»
  const ts = new T.TimedSession(tg, { bpm: 60, startMs: 10000, tolMs: 100, hands: 'left' });
  ts.tick(10000 + 100000);
  assert.deepStrictEqual(ts.results.map((r) => r.status), tg.map((t) => (t.part === 'melody' ? 'skipped' : 'missed')));
  assert.deepStrictEqual(new T.TimedSession(tg, { bpm: 60, startMs: 0, tolMs: 100 }).results.map((r) => r.status), tg.map(() => 'pending'));

  // prima nota che fa partire la prova: solo quelle della mano scelta
  assert.deepStrictEqual(T.firstGroup(tg, 0, Infinity, 'right').map((t) => t.part), ['melody']);
  assert.deepStrictEqual(T.firstGroup(tg, 0, Infinity, 'left').map((t) => t.part), ['bass']);
  assert.strictEqual(T.firstGroup(tg, 0, Infinity).length, 2);
  assert.strictEqual(T.startsOn(null, tg, bas[0].midis[0], 0, Infinity, 'right'), false);
  assert.strictEqual(T.startsOn(null, tg, mel[0].midi, 0, Infinity, 'right'), true);
  assert.strictEqual(T.startsOn(null, tg, bas[0].midis[0], 0, Infinity, 'left'), true);
  assert.strictEqual(T.startsOn(null, tg, bas[0].midis[0], 0, Infinity), true);

  // lo spartito che si registra: nome composto per record, storico e stelle (le prove di prima restano «entrambe»)
  assert.strictEqual(T.scoreKey('Dinah', 'both'), 'Dinah');
  assert.strictEqual(T.scoreKey('Dinah'), 'Dinah');
  assert.strictEqual(T.scoreKey('Dinah', 'right'), 'Dinah · mano destra');
  assert.strictEqual(T.scoreKey('Dinah', 'left'), 'Dinah · mano sinistra');
  assert.deepStrictEqual(T.splitScoreKey('Dinah'), { name: 'Dinah', hands: 'both' });
  assert.deepStrictEqual(T.splitScoreKey('Dinah · mano destra'), { name: 'Dinah', hands: 'right' });
  assert.deepStrictEqual(T.splitScoreKey('Dinah · mano sinistra'), { name: 'Dinah', hands: 'left' });
  assert.deepStrictEqual(T.splitScoreKey('Pezzo · mano destra · mano sinistra'), { name: 'Pezzo · mano destra', hands: 'left' });
  for (const h of T.HANDS) assert.deepStrictEqual(T.splitScoreKey(T.scoreKey('Mouse in the House (con accordi)', h)), { name: 'Mouse in the House (con accordi)', hands: h });
  assert.throws(() => T.scoreKey('Dinah', 'boh'), /mano/);

  // record separati per mano: una prova perfetta con la sola destra non è il record dello spartito intero
  const run = (score, percent, at) => ({ score, mode: 'wait', percent, stars: percent >= 95 ? 3 : 0, bpm: 60, at });
  let p = T.emptyProgress();
  p = T.addRun(p, run(T.scoreKey('Dinah', 'right'), 100, '2026-12-05T10:00:00Z')).progress;
  assert.strictEqual(T.bestStars(p, 'Dinah'), null, 'la sola destra non dà stelle allo spartito intero');
  const both = T.addRun(p, run('Dinah', 70, '2026-12-05T11:00:00Z'));
  assert.strictEqual(both.kind, 'first');
  assert.strictEqual(both.progress.records['wait|Dinah · mano destra'].percent, 100);
  assert.strictEqual(both.progress.records['wait|Dinah'].percent, 70);

  // grafico: le serie dello stesso spartito divise per mano, in ordine di data
  const hist = [run('Dinah', 70, '2026-12-05T11:00:00Z'), run('Dinah · mano destra', 100, '2026-12-05T10:00:00Z'), run('Altro', 50, '2026-12-05T12:00:00Z'),
    run('Dinah · mano sinistra', 80, '2026-12-05T13:00:00Z'), run('Dinah', 90, '2026-12-05T09:00:00Z')];
  const by = T.seriesByHands(hist, 'Dinah');
  assert.deepStrictEqual(Object.keys(by), ['both', 'right', 'left']);
  assert.deepStrictEqual(by.both.map((r) => r.percent), [90, 70]);
  assert.deepStrictEqual(by.right.map((r) => r.percent), [100]);
  assert.deepStrictEqual(by.left.map((r) => r.percent), [80]);
  assert.deepStrictEqual(T.seriesByHands(hist, 'Nessuno'), { both: [], right: [], left: [] });
  assert.deepStrictEqual(T.seriesByHands(hist, 'Dinah', 1).both.map((r) => r.percent), [70]); // ultime n per mano
  // tutte le mani insieme in un'unica serie per data (il grafico le mostra con segni diversi), ultime n in totale
  assert.deepStrictEqual(T.seriesAllHands(hist, 'Dinah').map((r) => r.percent), [90, 100, 70, 80]);
  assert.deepStrictEqual(T.seriesAllHands(hist, 'Dinah', 2).map((r) => r.percent), [70, 80]);
  assert.deepStrictEqual(T.seriesAllHands(hist, 'Nessuno'), []);
  assert.ok(!T.seriesAllHands(hist, 'Dinah').some((r) => r.score === 'Altro'));

  // impostazioni salvate: solo i tre valori noti
  T.HANDS.forEach((v) => assert.strictEqual(T.sanitizeSettings(JSON.stringify({ hands: v })).hands, v));
  ['boh', 1, null, ''].forEach((v) => assert.ok(!('hands' in T.sanitizeSettings(JSON.stringify({ hands: v })))));

  // dettaglio della prova: la mano usata si salva (non per «entrambe», come nelle prove vecchie) e sopravvive a JSON e riepilogo
  const detail = (extra) => ({ score: 'Dinah · mano destra', mode: 'wait', percent: 100, stars: 3, bpm: 60, at: '2026-12-05T10:00:00Z', fromBeat: 0, beatsPerBar: 2,
    notes: [{ i: 0, beat: 0, midis: [67], status: 'ok', offsetMs: null, wrong: [] }], events: [], log: [], settings: {}, ...extra });
  assert.strictEqual(T.cleanRunDetail(detail({ hands: 'right' })).hands, 'right');
  assert.strictEqual(T.cleanRunDetail(JSON.parse(JSON.stringify(detail({ hands: 'left' })))).hands, 'left');
  assert.ok(!('hands' in T.cleanRunDetail(detail({ hands: 'both' }))));
  assert.ok(!('hands' in T.cleanRunDetail(detail({}))));
  assert.ok(!('hands' in T.cleanRunDetail(detail({ hands: 'boh' }))));
  assert.strictEqual(T.runDigest(detail({ hands: 'right' })).hands, 'right');
  assert.ok(!('hands' in T.runDigest(detail({}))));

  // mappa battuta × giorno: per ogni giorno e battuta, la quota di note giuste (ok e senza tasti sbagliati) di tutte le prove di quel giorno che hanno suonato quella battuta;
  // un giro su due battute riempie solo quelle (le altre restano vuote), così le battute suonate insieme si raggruppano da sole
  {
    const N = (beat, ok, wrong = []) => ({ i: 0, beat, midis: [60], status: ok ? 'ok' : 'late', offsetMs: null, wrong });
    const run = (at, notes, extra = {}) => ({ score: 'Dinah · mano destra', mode: 'wait', at, beatsPerBar: 2, notes, ...extra });
    const d1 = '2026-12-01T10:00:00Z', d1b = '2026-12-01T11:00:00Z', d2 = '2026-12-03T10:00:00Z';
    const acc = T.barMapAcc('Dinah · mano destra', 'wait');
    acc.add(run(d1, [N(0, true), N(1, false), N(2, true), N(3, true)]));          // intero: battuta 1 = 50%, battuta 2 = 100%
    acc.add(run(d1b, [N(0, true), N(1, true)]));                                    // giro sulla sola battuta 1: ora 3 su 4 giuste
    acc.add(run(d2, [N(2, true, [61]), N(3, true)]));                               // solo battuta 2, un tasto sbagliato conta come errore: 50%
    acc.add(run(d2, [N(0, true)], { mode: 'timed' }));                              // altra modalità: ignorata
    acc.add(run(d2, [N(0, true)], { score: 'Altro' }));                             // altro spartito: ignorato
    acc.add(run(d2, [{ ...N(0, true), status: 'pending' }]));                       // note non suonate: non contano
    acc.add(run(d2, [N(0, false), N(1, false)], { discarded: 'stop' }));            // tentativo scartato (resettato a metà): non conta, né nel giorno né come riga
    const r = acc.result();
    assert.strictEqual(r.bars, 2);
    assert.deepStrictEqual(r.days.map((d) => d.day), [T.dayKey(d1), T.dayKey(d2)]); // in ordine di data
    assert.deepStrictEqual(r.days[0].cells, [{ bar: 1, pct: 75, n: 4 }, { bar: 2, pct: 100, n: 2 }]);
    assert.deepStrictEqual(r.days[1].cells, [{ bar: 2, pct: 50, n: 2 }]);
    assert.deepStrictEqual(T.barMapAcc('Nessuno', 'wait').result(), { bars: 0, days: [] });
    // con n giorni più recenti
    assert.deepStrictEqual(acc.result(1).days.map((d) => d.day), [T.dayKey(d2)]);

    // una riga per prova (runsResult): il miglioramento dentro lo stesso giorno si vede giro per giro; le prove senza note suonate non fanno riga
    const runs = acc.runsResult();
    assert.deepStrictEqual(runs.map((x) => x.at), [d1, d1b, d2], 'ordine di data, solo prove di questo spartito e modalità con note suonate');
    assert.deepStrictEqual(runs[0].cells, [{ bar: 1, pct: 50, n: 2 }, { bar: 2, pct: 100, n: 2 }]);
    assert.deepStrictEqual(runs[1].cells, [{ bar: 1, pct: 100, n: 2 }]);
    assert.deepStrictEqual(runs[2].cells, [{ bar: 2, pct: 50, n: 2 }]);
    assert.strictEqual(runs[0].day, T.dayKey(d1));
    { const a = T.barMapAcc('Dinah · mano destra', 'wait'); a.add(run(d1, [N(0, true)], { id: 'abc' })); assert.strictEqual(a.runsResult()[0].id, 'abc', 'l\'id serve ad aprire la prova dalla mappa'); }
    assert.deepStrictEqual(acc.runsResult(2).map((x) => x.at), [d1b, d2], 'le ultime n');
    assert.strictEqual(runs[0].bars, undefined);
    assert.deepStrictEqual(T.barMapAcc('Nessuno', 'wait').runsResult(), []);
    // memoria limitata: si tengono solo le ultime BARMAP_RUNS_KEEP prove
    const many = T.barMapAcc('Dinah · mano destra', 'wait');
    for (let i = 0; i < T.BARMAP_RUNS_KEEP + 5; i++) many.add(run(`2026-12-01T10:${String(i % 60).padStart(2, '0')}:00Z`, [N(0, true)]));
    assert.strictEqual(many.runsResult().length, T.BARMAP_RUNS_KEEP);
  }

  // massimo per spartito + mano (nel nome composto) + modalità + BPM: solo prove intere dello storico; a tempo il BPM deve coincidere, in «Aspetta» no
  {
    const R = (score, mode, percent, bpm, at) => ({ score, mode, percent, stars: percent >= 95 ? 3 : 2, bpm, at });
    const S = T.scoreKey('Dinah', 'right'), L = T.scoreKey('Dinah', 'left');
    let p = T.emptyProgress();
    for (const r of [R(S, 'timed', 80, 60, '2026-12-01T10:00:00Z'), R(S, 'timed', 92, 60, '2026-12-02T10:00:00Z'), R(S, 'timed', 92, 60, '2026-12-03T10:00:00Z'),
      R(S, 'timed', 99, 80, '2026-12-03T11:00:00Z'), R(L, 'timed', 100, 60, '2026-12-03T12:00:00Z'), R(S, 'wait', 100, null, '2026-12-03T13:00:00Z')]) p = T.addRun(p, r).progress;
    const best = T.bestRun(p, { score: S, mode: 'timed', bpm: 60 });
    assert.strictEqual(best.percent, 92);
    assert.strictEqual(best.at, '2026-12-02T10:00:00Z', 'a parità la più vecchia, come il record');
    assert.strictEqual(best.runs, 3);
    assert.strictEqual(T.bestRun(p, { score: S, mode: 'timed', bpm: 80 }).percent, 99);
    assert.strictEqual(T.bestRun(p, { score: L, mode: 'timed', bpm: 60 }).percent, 100);
    assert.strictEqual(T.bestRun(p, { score: S, mode: 'wait', bpm: 123 }).percent, 100, 'in Aspetta il BPM non conta');
    assert.strictEqual(T.bestRun(p, { score: S, mode: 'timed', bpm: 70 }), null);
    assert.strictEqual(T.bestRun(p, { score: T.scoreKey('Dinah', 'both'), mode: 'timed', bpm: 60 }), null);
    assert.strictEqual(T.bestRun(T.emptyProgress(), { score: S, mode: 'wait', bpm: null }), null);
  }
}

// --- tentativo interrotto (riavvio automatico, Ferma, Ricomincia): si salva se hai giocato qualcosa, col punteggio delle sole note già giudicate
{
  const N = targets.length, { PARTIAL_WEIGHT: PW, WRONG_PENALTY: WP } = T.GRADE;
  // niente da salvare finché non c'è una nota giudicata o un tasto sbagliato (conta iniziale, fermato subito)
  {
    const s = mk();
    assert.strictEqual(T.hasPlay(s), false);
    s.press(targets[0].midi, at(0) - 5000); // nella conta: ignorato
    assert.strictEqual(T.hasPlay(s), false);
    assert.deepStrictEqual(T.playedGrade(s, 'timed'), { percent: 0, stars: 0 });
  }
  // un tasto sbagliato basta; il punteggio sulle sole note giudicate: una nota a tempo e una tardi su due giudicate, le altre non contano
  {
    const s = mk();
    s.press(targets[0].midi === 60 ? 61 : 60, at(0));
    assert.strictEqual(T.hasPlay(s), true);
    const t = mk();
    t.press(targets[0].midi, at(0) + 20);
    assert.strictEqual(T.hasPlay(t), true);
    assert.strictEqual(T.playedGrade(t, 'timed').percent, 100, 'una nota giudicata, giusta: 100% di quanto giocato (le altre sono pending, non mancate)');
    t.press(targets[1].midi, at(1) + 150); // tardi
    assert.strictEqual(T.playedGrade(t, 'timed').percent, Math.round(100 * (1 + PW) / 2));
    const g = T.playedGrade(t, 'timed');
    assert.strictEqual(g.stars, T.grade({ total: 2, ok: 1, early: 0, late: 1, short: 0, missed: 0, wrong: 0 }, 'timed').stars);
    assert.ok(T.playedGrade(t, 'timed').percent > T.grade(T.summary(t), 'timed').percent, 'sul giocato è più alto che sul brano intero');
  }
  // coerenza con grade(): a sessione conclusa (nessuna nota pending) il punteggio è quello di sempre
  {
    const s = mk();
    targets.forEach((t, i) => s.press(t.midi, at(i) + (i % 3 === 0 ? 150 : 10)));
    s.press(targets[0].midi === 60 ? 61 : 60, at(0));
    s.expireAll();
    assert.strictEqual(T.summary(s).pending, 0);
    assert.deepStrictEqual(T.playedGrade(s, 'timed'), T.grade(T.summary(s), 'timed'));
  }
  // «Aspetta»: giuste/(giuste+sbagliate) sulle note raggiunte
  {
    const w = new T.WaitSession(targets, {});
    assert.strictEqual(T.hasPlay(w), false);
    w.press(targets[0].midi === 60 ? 61 : 60); // sbagliata
    assert.strictEqual(T.hasPlay(w), true);
    w.press(targets[0].midi);
    assert.strictEqual(T.playedGrade(w, 'wait').percent, 50, '1 nota giusta e 1 sbagliata: 50%');
  }
  // note saltate (dalla battuta scelta) non contano come giocate
  {
    const s = new T.TimedSession(targets, { bpm: 60, startMs: 10000, tolMs: 100, fromBeat: 4 });
    assert.strictEqual(T.hasPlay(s), false);
  }
}

// --- riavvio automatico: quando la percentuale scelta non si può più raggiungere
{
  const N = targets.length, { PARTIAL_WEIGHT: PW, WRONG_PENALTY: WP } = T.GRADE;
  const pct = (points) => Math.round(100 * Math.max(0, points) / N);
  // a tempo: le note ancora da suonare valgono tutte 1 (il massimo possibile)
  {
    const s = mk();
    assert.strictEqual(T.bestPercent(s, 'timed'), 100);
    assert.strictEqual(T.cannotReach(s, 'timed', 100), false); // nessun errore: 100% ancora possibile
    s.press(targets[0].midi, at(0) + 50); // a tempo (entro la tolleranza)
    assert.strictEqual(T.cannotReach(s, 'timed', 100), false);
    s.press(targets[1].midi, at(1) + 150); // tardi (oltre ±100 ms, prima della scadenza): vale PARTIAL_WEIGHT
    assert.strictEqual(T.bestPercent(s, 'timed'), pct(N - 1 + PW));
    assert.strictEqual(T.cannotReach(s, 'timed', 100), true);
    const best = T.bestPercent(s, 'timed');
    assert.strictEqual(T.cannotReach(s, 'timed', best), false); // esattamente quel valore si può ancora fare
    assert.strictEqual(T.cannotReach(s, 'timed', best + 1), true);
  }
  {
    const s = mk(); // nota sbagliata: toglie WRONG_PENALTY ma la nota resta da suonare
    s.press(targets[0].midi === 60 ? 61 : 60, at(0));
    assert.strictEqual(T.bestPercent(s, 'timed'), pct(N - WP));
    assert.strictEqual(T.cannotReach(s, 'timed', 100), true);
    assert.strictEqual(T.cannotReach(s, 'timed', 90), false);
  }
  {
    const s = mk(); // una nota mancata
    s.tick(at(0) + 5000);
    assert.strictEqual(T.bestPercent(s, 'timed'), pct(N - s.results.filter((r) => r.status === 'missed').length));
    assert.strictEqual(T.cannotReach(s, 'timed', 100), true);
    const all = mk(); all.tick(1e9);
    assert.strictEqual(T.bestPercent(all, 'timed'), 0);
    assert.strictEqual(T.cannotReach(all, 'timed', 1), true);
    assert.strictEqual(T.cannotReach(all, 'timed', 0), false);
  }
  // 80%: si può sbagliare fino al 20% e non oltre (le soglie sono calcolate dalla formula del punteggio)
  {
    const s = mk();
    let wrongs = 0;
    while (!T.cannotReach(s, 'timed', 80) && wrongs < 100) { s.press(targets[0].midi === 60 ? 61 : 60, at(0)); wrongs++; }
    const sm = (wrong) => ({ total: N, ok: N, early: 0, late: 0, short: 0, wrong });
    assert.strictEqual(T.grade(sm(wrongs - 1), 'timed').percent >= 80, true, 'con un errore in meno si arriva ancora a 80');
    assert.strictEqual(T.grade(sm(wrongs), 'timed').percent < 80, true, 'a quell\'errore non ci si arriva più');
  }
  // «Aspetta»: le note da suonare non pesano, contano solo gli errori fatti (giuste/(giuste+sbagliate))
  {
    const s = new T.WaitSession(targets);
    assert.strictEqual(T.bestPercent(s, 'wait'), 100);
    assert.strictEqual(T.cannotReach(s, 'wait', 100), false);
    s.press(targets[0].midi === 60 ? 61 : 60);
    assert.strictEqual(T.bestPercent(s, 'wait'), Math.round(100 * N / (N + 1)));
    assert.strictEqual(T.cannotReach(s, 'wait', 100), true);
    assert.strictEqual(T.cannotReach(s, 'wait', T.bestPercent(s, 'wait')), false);
    let w = 1;
    while (!T.cannotReach(s, 'wait', 80)) { s.press(targets[0].midi === 60 ? 61 : 60); w++; }
    assert.strictEqual(Math.round(100 * N / (N + w)) < 80 && Math.round(100 * N / (N + w - 1)) >= 80, true);
  }
  // senza soglia (0, null) o senza note da suonare non si riparte mai
  {
    const s = mk(); s.tick(1e9);
    [0, null, undefined, NaN].forEach((v) => assert.strictEqual(T.cannotReach(s, 'timed', v), false, 'soglia ' + v));
    const none = new T.WaitSession(targets, { fromBeat: 1e9 });
    assert.strictEqual(T.cannotReach(none, 'wait', 100), false);
  }
}

// --- perché una nota non è verde: T.problemOf (righe brevi da scrivere sopra la nota sullo spartito)
{
  const nm = (m) => 'n' + m;
  const C3 = 48, E3 = 52, G3 = 55, G4 = 67;
  const tg = [
    { midi: C3, midis: [C3, E3, G3], chord: true, beat: 0, beats: 4, part: 'bass' },
    { midi: G4, midis: [G4], chord: false, beat: 4, beats: 1, part: 'melody' },
    { midi: G4, midis: [G4], chord: false, beat: 5, beats: 1, part: 'melody' },
  ];
  const mk3 = (o = {}) => new T.TimedSession(tg, { bpm: 60, startMs: 10000, tolMs: 100, holdFraction: 0.75, ...o });
  const P = (s, i) => T.problemOf(s.targets[i], s.results[i], nm);
  {
    // a tempo, ancora da suonare o saltata: niente da dire
    const s = mk3();
    s.press(C3, 10000); s.press(E3, 10010); s.press(G3, 10020);
    assert.deepStrictEqual(P(s, 0), []);
    assert.deepStrictEqual(P(s, 1), []);
    const sk = new T.TimedSession(tg, { bpm: 60, startMs: 10000, tolMs: 100, fromBeat: 5 });
    assert.deepStrictEqual(P(sk, 0), []);
  }
  {
    // accordo incompleto, scaduto: dice quali note mancano (anche la sola nota tenuta dall'accordo prima e non ribattuta)
    const s = mk3();
    s.press(C3, 10000); s.press(G3, 10010);
    s.tick(12001);
    assert.strictEqual(s.results[0].status, 'missed');
    assert.deepStrictEqual(P(s, 0), ['manca n52']);
    const s2 = mk3();
    s2.press(G3, 10000);
    s2.tick(12001);
    assert.deepStrictEqual(P(s2, 0), ['mancano n48, n52']);
  }
  {
    // nessuna nota: mancata; nota di un altro tasto: dice quale hai suonato
    const s = mk3();
    s.tick(12001);
    assert.deepStrictEqual(P(s, 0), ['non suonata']);
    const w = mk3();
    assert.strictEqual(w.press(60, 10000).type, 'wrong');
    assert.deepStrictEqual(P(w, 0), ['suonato n60']);
    w.tick(12001);
    assert.deepStrictEqual(P(w, 0), ['suonato n60', 'non suonata']);
    const w2 = mk3();
    w2.press(60, 10000); w2.press(61, 10005); w2.press(C3, 10010);
    assert.deepStrictEqual(P(w2, 0), ['suonato n60, n61']);
  }
  {
    // presto / tardi: di quanti ms
    const e = mk3();
    e.press(G4, 14000 - 190); // beat 4, 190 ms in anticipo
    assert.strictEqual(e.results[1].status, 'early');
    assert.deepStrictEqual(P(e, 1), ['presto', '190 ms']);
    const l = mk3();
    l.press(G4, 14000 + 130);
    assert.deepStrictEqual(P(l, 1), ['tardi', '130 ms']);
  }
  {
    // rilasciata troppo presto: quanto tenuta e quanto serviva (la semiminima a 60 bpm vuole 750 ms)
    const s = mk3();
    s.press(G4, 14000);
    const r = s.release(G4, 14656);
    assert.strictEqual(r.type, 'short');
    assert.deepStrictEqual(P(s, 1), ['lasciata presto', '656 su 750 ms']);
    // l'accordo lungo: stessi dati
    const c = mk3();
    c.press(C3, 10000); c.press(E3, 10010); c.press(G3, 10020);
    c.release(E3, 10150);
    assert.deepStrictEqual(P(c, 0), ['lasciata presto', '150 su 3000 ms']);
  }
  {
    // «aspetta»: solo i tasti sbagliati (non ha tempi)
    const w = new T.WaitSession(tg);
    w.press(60, 0);
    assert.deepStrictEqual(T.problemOf(w.targets[0], w.results[0], nm), ['suonato n60']);
    // prova salvata: tenuta e durata non ci sono nel dettaglio, la riga dice solo che è stata lasciata presto (niente NaN)
    assert.deepStrictEqual(T.problemOf(w.targets[0], { status: 'short', offsetMs: 2, wrong: [] }, nm), ['lasciata presto']);
  }
}
