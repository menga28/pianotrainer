// Test di trainer/impostazioni.js (parte di trainer.js). Esegui tutto con: node test.js
const assert = require('assert');
const T = require('../trainer.js');

// --- impostazioni salvate: si accetta solo ciò che è valido, il resto si scarta senza rompere nulla
{
  const ok = { exercise: 'Scala di C', mode: 'timed', bpm: 80, tol: 120, calib: -15, metro: false, sound: true, guide: false, keys: 61, tab: 'teoria', open: { Spartito: false, Tastiera: true } };
  assert.deepStrictEqual(T.sanitizeSettings(JSON.stringify(ok)), ok); // tutto valido: round-trip identico
  assert.deepStrictEqual(T.sanitizeSettings(JSON.stringify({ weak: true })), { weak: true });
  assert.deepStrictEqual(T.sanitizeSettings(JSON.stringify({ weak: 'sì' })), {});
  assert.deepStrictEqual(T.sanitizeSettings(null), {});            // niente salvato
  assert.deepStrictEqual(T.sanitizeSettings(undefined), {});
  assert.deepStrictEqual(T.sanitizeSettings('{non json'), {});     // JSON rotto
  assert.deepStrictEqual(T.sanitizeSettings('[1,2]'), {});         // non è un oggetto
  assert.deepStrictEqual(T.sanitizeSettings(JSON.stringify({ ...ok, chordclef: 'bass', chordSel: { clef: 'treble' } })), ok); // chiavi sconosciute (es. la vecchia scelta della chiave degli accordi): ignorate senza errori
  assert.deepStrictEqual(T.sanitizeSettings('42'), {});
  // ogni campo non valido si scarta, gli altri restano
  const bad = { exercise: '', mode: 'boh', bpm: 999, tol: 'cento', calib: null, metro: 'si', sound: 1, guide: true, keys: 50, tab: 'altro', open: 'x', extra: 1 };
  assert.deepStrictEqual(T.sanitizeSettings(JSON.stringify(bad)), { guide: true });
  // limiti: dentro si tiene, fuori si scarta (bpm 40-160, tolleranza 30-250)
  T.KEYBOARD_SIZES.forEach((n) => assert.strictEqual(T.sanitizeSettings(JSON.stringify({ keys: n })).keys, n));
  [[40, true], [160, true], [39, false], [161, false]].forEach(([v, keep]) => assert.strictEqual('bpm' in T.sanitizeSettings(JSON.stringify({ bpm: v })), keep, 'bpm ' + v));
  [[30, true], [250, true], [29, false], [251, false]].forEach(([v, keep]) => assert.strictEqual('tol' in T.sanitizeSettings(JSON.stringify({ tol: v })), keep, 'tol ' + v));
  // «Nota tenuta» (% della durata, 0 = nessun controllo): intero da 0 a 100; il valore di partenza della pagina è HOLD_FRACTION
  [[0, true], [100, true], [75, true], [-1, false], [101, false], [62.5, false], ['75', false], [null, false]].forEach(([v, keep]) => assert.strictEqual('hold' in T.sanitizeSettings(JSON.stringify({ hold: v })), keep, 'hold ' + v));
  assert.strictEqual(T.sanitizeSettings(JSON.stringify({ hold: 50 })).hold, 50);
  assert.strictEqual(Math.round(T.HOLD_FRACTION * 100), 75);
  // quali note suona il sito nella prova a tempo: solo i quattro valori noti
  ['none', 'all', 'right', 'left'].forEach((v) => assert.strictEqual(T.sanitizeSettings(JSON.stringify({ plays: v })).plays, v, 'plays ' + v));
  ['boh', 1, null, ''].forEach((v) => assert.ok(!('plays' in T.sanitizeSettings(JSON.stringify({ plays: v }))), 'plays non valido ' + v));
  // volume delle note suonate dal sito (percentuale intera 0-150, 100 = quello di prima)
  [0, 1, 100, 150].forEach((v) => assert.strictEqual(T.sanitizeSettings(JSON.stringify({ siteVol: v })).siteVol, v, 'siteVol ' + v));
  [-1, 151, 50.5, '80', null, NaN, true].forEach((v) => assert.ok(!('siteVol' in T.sanitizeSettings(JSON.stringify({ siteVol: v }))), 'siteVol non valido ' + v));
  // partenza suonando la prima nota: interruttore (booleano)
  [true, false].forEach((v) => assert.strictEqual(T.sanitizeSettings(JSON.stringify({ autoStart: v })).autoStart, v, 'autoStart ' + v));
  ['sì', 1, null].forEach((v) => assert.ok(!('autoStart' in T.sanitizeSettings(JSON.stringify({ autoStart: v }))), 'autoStart non valido ' + v));
  // «Leggi le note»: chiave, estensione, quante note, diesis/bemolli e lettura adattiva
  ['treble', 'bass', 'both'].forEach((v) => assert.strictEqual(T.sanitizeSettings(JSON.stringify({ readClef: v })).readClef, v, 'readClef ' + v));
  ['alto', 1, null].forEach((v) => assert.ok(!('readClef' in T.sanitizeSettings(JSON.stringify({ readClef: v }))), 'readClef non valida ' + v));
  ['staff', 'wide'].forEach((v) => assert.strictEqual(T.sanitizeSettings(JSON.stringify({ readRange: v })).readRange, v, 'readRange ' + v));
  assert.ok(!('readRange' in T.sanitizeSettings(JSON.stringify({ readRange: 'x' }))));
  [8, 16, 24, 32].forEach((v) => assert.strictEqual(T.sanitizeSettings(JSON.stringify({ readCount: v })).readCount, v, 'readCount ' + v));
  [0, 7, 33, 16.5, '16', null].forEach((v) => assert.ok(!('readCount' in T.sanitizeSettings(JSON.stringify({ readCount: v }))), 'readCount non valido ' + v));
  ['readAcc', 'readAdapt'].forEach((k) => { [true, false].forEach((v) => assert.strictEqual(T.sanitizeSettings(JSON.stringify({ [k]: v }))[k], v, k + ' ' + v)); assert.ok(!(k in T.sanitizeSettings(JSON.stringify({ [k]: 'sì' }))), k + ' non valido'); });
  // riavvio automatico: interruttore e percentuale da raggiungere (intero 1-100)
  assert.strictEqual(T.sanitizeSettings(JSON.stringify({ autoRestart: true })).autoRestart, true);
  assert.ok(!('autoRestart' in T.sanitizeSettings(JSON.stringify({ autoRestart: 'sì' }))));
  [1, 80, 100].forEach((v) => assert.strictEqual(T.sanitizeSettings(JSON.stringify({ autoPct: v })).autoPct, v, 'autoPct ' + v));
  [0, 101, -5, 80.5, '80', null].forEach((v) => assert.ok(!('autoPct' in T.sanitizeSettings(JSON.stringify({ autoPct: v }))), 'autoPct non valido ' + v));
  assert.deepStrictEqual(T.SITE_VOL, { min: 0, max: 150, dflt: 100 });
  // nelle sezioni aperte/chiuse contano solo i booleani
  assert.deepStrictEqual(T.sanitizeSettings(JSON.stringify({ open: { A: true, B: 'x', C: false } })).open, { A: true, C: false });
}

// --- impostazioni: conta iniziale 1-8 battiti, intera
{
  assert.strictEqual(T.sanitizeSettings(JSON.stringify({ count: 4 })).count, 4);
  [[1, true], [8, true], [0, false], [9, false], [2.5, false], ['4', false]].forEach(([v, keep]) => assert.strictEqual('count' in T.sanitizeSettings(JSON.stringify({ count: v })), keep, 'count ' + v));
}

// --- impostazioni: argomento di Teoria aperto (testo breve, la pagina controlla che esista)
{
  assert.strictEqual(T.sanitizeSettings(JSON.stringify({ topic: 'durate' })).topic, 'durate');
  ['', 5, null, 'x'.repeat(41)].forEach((v) => assert.strictEqual('topic' in T.sanitizeSettings(JSON.stringify({ topic: v })), false, 'topic ' + v));
}

// --- impostazioni dell'intervallo, di «Ripeti» e della modalità informazioni
{
  const ok = { fromBar: 2, toBar: 5, loop: true, loopGap: 2, info: true };
  assert.deepStrictEqual(T.sanitizeSettings(JSON.stringify(ok)), ok, 'round-trip');
  assert.deepStrictEqual(T.sanitizeSettings(JSON.stringify({ fromBar: 3 })), { fromBar: 3 }, 'solo l\'inizio');
  [[1, true], [999, true], [0, false], [1000, false], [2.5, false], ['3', false], [-1, false], [null, false]].forEach(([v, keep]) => {
    assert.strictEqual('fromBar' in T.sanitizeSettings(JSON.stringify({ fromBar: v })), keep, 'fromBar ' + v);
    assert.strictEqual('toBar' in T.sanitizeSettings(JSON.stringify({ toBar: v })), keep, 'toBar ' + v);
  });
  [[0, true], [4, true], [-1, false], [5, false], [1.5, false], ['1', false]].forEach(([v, keep]) => assert.strictEqual('loopGap' in T.sanitizeSettings(JSON.stringify({ loopGap: v })), keep, 'loopGap ' + v));
  assert.strictEqual('toBar' in T.sanitizeSettings(JSON.stringify({ fromBar: 5, toBar: 3 })), false, 'fine prima dell\'inizio: scartata');
  assert.strictEqual(T.sanitizeSettings(JSON.stringify({ fromBar: 5, toBar: 3 })).fromBar, 5);
  assert.strictEqual(T.sanitizeSettings(JSON.stringify({ toBar: 3 })).toBar, 3, 'senza inizio la fine si tiene');
  ['loop', 'info'].forEach((k) => {
    assert.strictEqual(T.sanitizeSettings(JSON.stringify({ [k]: false }))[k], false);
    assert.strictEqual(k in T.sanitizeSettings(JSON.stringify({ [k]: 'sì' })), false);
    assert.strictEqual(k in T.sanitizeSettings(JSON.stringify({ [k]: 1 })), false);
  });
}

// --- scheda «Guida»: si salva e si ripristina come Pratica e Teoria
{
  assert.strictEqual(T.sanitizeSettings(JSON.stringify({ tab: 'guida' })).tab, 'guida');
  assert.strictEqual(T.sanitizeSettings(JSON.stringify({ tab: 'calendario' })).tab, 'calendario');
  assert.strictEqual(T.sanitizeSettings(JSON.stringify({ tab: 'ripasso' })).tab, 'ripasso');
  assert.deepStrictEqual(T.sanitizeSettings(JSON.stringify({ tab: 'GUIDA' })), {}, 'solo i nomi esatti delle schede');
}

// --- metronomo libero (non dipende dallo spartito): limiti, calendario dei click, tocco del tempo, impostazioni salvate
{
  assert.deepStrictEqual([T.METRO.bpmMin, T.METRO.bpmMax, T.METRO.beatsMin, T.METRO.beatsMax], [20, 300, 1, 12]);
  assert.strictEqual(T.cleanMetroBpm(90), 90);
  assert.strictEqual(T.cleanMetroBpm('72'), 72, 'stringa numerica dal campo');
  assert.strictEqual(T.cleanMetroBpm(100.4), 100, 'intero');
  assert.strictEqual(T.cleanMetroBpm(5), T.METRO.bpmMin, 'sotto il minimo: il minimo');
  assert.strictEqual(T.cleanMetroBpm(999), T.METRO.bpmMax, 'sopra il massimo: il massimo');
  assert.strictEqual(T.cleanMetroBpm(''), T.METRO.bpmDefault, 'vuoto: il predefinito');
  assert.strictEqual(T.cleanMetroBpm(NaN), T.METRO.bpmDefault);
  assert.strictEqual(T.cleanMetroBeats(4), 4);
  assert.strictEqual(T.cleanMetroBeats(0), T.METRO.beatsMin);
  assert.strictEqual(T.cleanMetroBeats(40), T.METRO.beatsMax);
  assert.strictEqual(T.cleanMetroBeats('x'), T.METRO.beatsDefault);

  // calendario: i click da programmare fino a now + ahead, a partire da st.next; il primo battito di ogni battuta è accentato
  assert.deepStrictEqual(T.metroStart(10), { next: 10, n: 0 });
  const bpm = 120, gap = 60 / bpm;
  const run = (steps, cfg) => {
    let st = T.metroStart(10);
    const all = [];
    for (let i = 0; i < steps; i++) {
      const c = cfg ? cfg(i) : { bpm, beats: 4 };
      const r = T.metroTicks(st, 10 + i * 0.025, 0.1, c.bpm, c.beats);
      all.push(...r.clicks); st = r.state;
    }
    return { all, st };
  };
  const { all } = run(400, null); // 10 s di orologio, passi da 25 ms
  assert.ok(all.length >= 20 && all.length <= 22, 'a 120 BPM in 10 s (più i 0,1 s di anticipo) ~20 click: ' + all.length);
  all.forEach((c, i) => {
    assert.strictEqual(c.n, i, 'numerati di seguito, nessun doppione né buco');
    assert.ok(Math.abs(c.when - (10 + i * gap)) < 1e-9, 'a distanza esatta di un battito');
    assert.strictEqual(c.beat, i % 4);
    assert.strictEqual(c.accent, i % 4 === 0, 'accento sul primo battito della battuta');
  });
  const before = T.metroStart(0);
  T.metroTicks(before, 0, 1, 60, 4);
  assert.deepStrictEqual(before, { next: 0, n: 0 }, 'lo stato passato non viene modificato');
  assert.deepStrictEqual(T.metroTicks(T.metroStart(10), 5, 0.1, 60, 4).clicks, [], 'ancora lontano: niente da programmare');

  // cambio di BPM e di battiti a metronomo acceso: vale dal click successivo, la numerazione continua
  const ch = run(400, (i) => (i < 200 ? { bpm: 60, beats: 4 } : { bpm: 120, beats: 3 }));
  let prev = null;
  ch.all.forEach((c) => {
    if (prev) {
      const d = c.when - prev.when;
      assert.ok(Math.abs(d - 1) < 1e-9 || Math.abs(d - 0.5) < 1e-9, 'distanza 1 s a 60 BPM o 0,5 s a 120 BPM');
      assert.strictEqual(c.n, prev.n + 1);
    }
    prev = c;
  });
  assert.ok(ch.all.some((c) => c.beat === 2 && c.accent === false) && ch.all.every((c) => c.accent === (c.beat === 0)), 'l\'accento segue sempre i battiti per battuta in uso');
  assert.ok(ch.all.filter((c) => c.when >= 15.2).every((c) => c.beat === c.n % 3), 'dopo il cambio a 3 battiti (con 0,1 s di click già programmati) il conto è n mod 3');

  // orologio fermo a lungo (scheda in secondo piano): niente raffica di click arretrati, si riparte da adesso
  const late = T.metroTicks({ next: 10, n: 7 }, 100, 0.1, 120, 4);
  assert.ok(late.clicks.length >= 1 && late.clicks.length <= 2, 'pochi click: ' + late.clicks.length);
  assert.ok(late.clicks.every((c) => c.when >= 100), 'mai nel passato');
  assert.strictEqual(late.clicks[0].n, 7, 'la numerazione non salta');
  assert.strictEqual(late.clicks[0].when, 100);

  // tocco del tempo: media degli intervalli degli ultimi tocchi, un tocco isolato o troppo distanziato riparte da capo
  assert.strictEqual(T.tapTempo([]), null);
  assert.strictEqual(T.tapTempo([1000]), null, 'un tocco non basta');
  assert.strictEqual(T.tapTempo([1000, 1500]), 120);
  assert.strictEqual(T.tapTempo([0, 1000, 2000, 3000]), 60);
  assert.strictEqual(T.tapTempo([0, 600, 1200, 1800]), 100);
  assert.strictEqual(T.tapTempo([0, 5000, 5500, 6000]), 120, 'dopo una pausa lunga (> 2 s) conta solo la serie nuova');
  assert.strictEqual(T.tapTempo([0, 5000]), null, 'pausa lunga: il tocco è il primo di una serie nuova');
  assert.strictEqual(T.tapTempo([0, 100]), T.METRO.bpmMax, '600 BPM calcolati: si ferma al massimo');
  assert.strictEqual(T.tapTempo([0, 1900]), 32, '1,9 s tra due tocchi = 32 BPM (arrotondato)');
  const slow = [0, 1000, 2000, 3000, 4000, 5000, 6000, 7000, 8000, 8500, 9000, 9500, 10000]; // 60 BPM poi 120
  assert.strictEqual(T.METRO.tapMax, 5);
  assert.strictEqual(T.tapTempo(slow), 120, 'contano solo gli ultimi tocchi (tapMax): il tempo nuovo si impara in fretta');

  // impostazioni salvate: valide si tengono, il resto si scarta
  const ms = T.sanitizeSettings(JSON.stringify({ metroBpm: 90, metroBeats: 3 }));
  assert.deepStrictEqual(ms, { metroBpm: 90, metroBeats: 3 });
  assert.deepStrictEqual(T.sanitizeSettings(JSON.stringify({ metroBpm: 5, metroBeats: 99 })), {}, 'fuori limite: scartati');
  assert.deepStrictEqual(T.sanitizeSettings(JSON.stringify({ metroBpm: 'x', metroBeats: 2.5 })), {}, 'non interi: scartati');
}
