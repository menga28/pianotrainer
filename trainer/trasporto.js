// Battute e intervalli, giri di «Ripeti», conta, latenza audio e posizione del cursore.
// Parte di trainer.js (logica pura, nessun accesso a DOM, MIDI o audio): legge i nomi delle parti da cui dipende e ne espone altri in `api` (pubblici, tutti in T) e `shared` (solo per le altre parti).
(function (factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./sessioni.js'));
  else { const P = (window.TrainerParts = window.TrainerParts || {}); P['trasporto'] = factory(P['sessioni']); }
})(function (sessioni) {
  'use strict';

  const { inHands } = { ...sessioni.api, ...sessioni.shared };

  // Le note del primo battito da suonare a partire da fromBeat e prima di toBeat (targets è ordinato per battito); vuoto se non ce ne sono.
  function firstGroup(targets, fromBeat = 0, toBeat = Infinity, hands = 'both') {
    const rest = targets.filter((t) => t.beat >= fromBeat && t.beat < toBeat && inHands(t, hands));
    return rest.length ? rest.filter((t) => t.beat === rest[0].beat) : [];
  }

  // La prima nota dell'esercizio (o del punto da cui si riparte) avvia la prova se non ce n'è una in corso (mai partita, fermata o finita).
  function startsOn(session, targets, midi, fromBeat = 0, toBeat = Infinity, hands = 'both') {
    return (!session || session.finished) && firstGroup(targets, fromBeat, toBeat, hands).some((t) => t.midis.includes(midi));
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

  // L'intervallo scelto è tutto il brano (da battuta 1 all'ultima).
  const isFullRange = (from, to, nBars) => from <= 1 && to >= Math.max(1, nBars);
  // Interruttore «Selezione»: da una selezione attiva passa all'intero brano ricordandola in `saved`; dall'intero brano con una selezione ricordata la rimette; altrimenti non cambia nulla.
  function toggleRange(st, nBars) {
    const n = Math.max(1, nBars);
    if (!isFullRange(st.from, st.to, n)) return { from: 1, to: n, saved: { from: st.from, to: st.to } };
    if (st.saved) return { from: st.saved.from, to: st.saved.to, saved: null };
    return { from: st.from, to: st.to, saved: null };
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

  // Quanti px scorrere la pagina perché il rigo (top/bottom in coordinate della finestra) stia al centro di una finestra alta viewH; se il rigo è più alto della finestra si allinea il bordo alto (con margin). Positivo = scendere. 0 se le misure non sono valide.
  function centerScrollDelta(top, bottom, viewH, margin = 8) {
    if (![top, bottom, viewH].every(Number.isFinite) || viewH <= 0) return 0;
    if (bottom - top > viewH - 2 * margin) return top - margin;
    return (top + bottom) / 2 - viewH / 2;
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

  return {
    api: { startsOn, firstGroup, beatOfBar, countdownAt, countInCue, barAt, centerScrollDelta, beatAt, beatInBar, playheadAt, LATENCY_SETTLE_MS, LATENCY_TOL_MS, latencySettled, audibleMs, endBeatOfBar, normalizeRange, isFullRange, toggleRange, lapTiming, lapAt, lapClicks, loopSummary },
    shared: {  },
  };
});
