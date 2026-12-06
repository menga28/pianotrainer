// ---------- Punti deboli: segni sopra lo spartito dove sbagli di solito
// Decisione: le note da segnare le sceglie T.weakSpots (tutte le prove con dettaglio di questo spartito, con più peso alle recenti, mano e modalità scelti: stessi dati di «Dove sbagli di più»); il segno è un riquadro tratteggiato ciano (non è un colore dei tempi) dietro la nota, con il perché nel suggerimento al passaggio del mouse. Non cambia lo spartito né la prova.
//TODO: segni non provati in un browser (nemmeno headless); niente sigle scritte accanto alla nota (solo il suggerimento «title»: sul telefono non c'è passaggio del mouse e l'elenco «Dove sbagli di più» resta l'unico dettaglio); con più note vicine i riquadri possono sovrapporsi
const WEAK_COLOR = '#0e7490', WEAK_KIND_IT = { late: 'in ritardo', early: 'in anticipo', short: 'rilasciata troppo presto', missed: 'mancata', wrong: 'tasto sbagliato' };
let vfPos = new Map(), weakMarkSeq = 0;
const weakOn = () => { const el = $('weakon'); return !!(el && el.checked); };
// Indice del bersaglio dello spartito per ogni nota delle statistiche (chiave battito|altezze, T.pickKey).
function targetIdx() { const idx = new Map(); targets.forEach((t, i) => idx.set(T.pickKey(t), i)); return idx; }
function clearWeakMarks() { document.querySelectorAll('#score .weakmark').forEach((el) => el.remove()); }
// Dove disegnare la nota i: colonna x e righi (top/bottom) in coordinate dello SVG; null se la posizione non è nota.
function weakBox(i) {
  if (ex.xml) { const h = osmdInfo && osmdInfo.hits[i]; return h ? { x: h.cx, top: h.top, bottom: h.bottom } : null; }
  return vfPos.get(targets[i]) || null;
}
function paintWeak(st) {
  clearWeakMarks();
  const hint = $('weakhint'), svg = $('score').querySelector('svg');
  hint.hidden = !weakOn();
  if (!weakOn() || !svg || !ex) return;
  const spots = T.weakSpots(st), idx = targetIdx();
  const NS = 'http://www.w3.org/2000/svg', where = `${HAND_IT[T.splitScoreKey(curKey()).hands]}, ${$('mode').value === 'timed' ? 'a tempo' : 'aspetta'}`;
  let drawn = 0;
  spots.forEach((sp) => {
    const i = idx.get(T.pickKey(sp)), b = i === undefined ? null : weakBox(i);
    if (!b) return;
    const el = document.createElementNS(NS, 'rect');
    el.setAttribute('class', 'weakmark'); el.setAttribute('x', b.x - 15); el.setAttribute('y', b.top - 14); el.setAttribute('width', 30); el.setAttribute('height', b.bottom - b.top + 28); el.setAttribute('rx', 8);
    el.setAttribute('fill', WEAK_COLOR); el.setAttribute('fill-opacity', '.12'); el.setAttribute('stroke', WEAK_COLOR); el.setAttribute('stroke-width', '2'); el.setAttribute('stroke-dasharray', '5 3');
    const tip = document.createElementNS(NS, 'title');
    tip.textContent = `${sp.midis.map((m) => T.noteName(m)).join('+')}: sbagliata ${sp.errors} ${sp.errors === 1 ? 'volta' : 'volte'} su ${sp.runs} prove (più peso alle recenti); soprattutto ${WEAK_KIND_IT[sp.kind]}${sp.swap ? ', suoni ' + T.noteName(sp.swap) : ''}`;
    el.appendChild(tip);
    svg.insertBefore(el, svg.firstChild);
    drawn++;
  });
  hint.textContent = !st.runs ? `Punti deboli (${where}): nessuna prova con dettaglio, dopo qualche prova qui vedi segnate le note su cui sbagli.`
    : drawn ? `Punti deboli (${where}): ${drawn} ${drawn === 1 ? 'nota segnata' : 'note segnate'} da tutte le prove, con più peso alle recenti (passa il mouse sul riquadro per il dettaglio).`
    : `Punti deboli (${where}): nessuna nota da segnare (servono almeno 3 prove e il 40% di errori recenti sulla stessa nota).`;
}
// A ogni disegno dello spartito VexFlow (riscritto da capo) rimette i segni dalle statistiche già calcolate, senza rileggere l'archivio.
function paintWeakCached() {
  if (!weakOn() || !ex) return;
  const e = weakCache.get(`${curKey()}|${$('mode').value}`);
  if (e && e.done && weakVersion === RunDB.version) paintWeak(e.value.st);
}
async function applyWeak() {
  const seq = ++weakMarkSeq;
  clearWeakMarks();
  $('weakhint').hidden = !weakOn();
  if (!weakOn() || !ex) return;
  let res;
  try { res = await weakStats(curKey(), $('mode').value).promise; }
  catch (e) { console.error('[RUNS] punti deboli non calcolati', e.message); if (seq === weakMarkSeq) $('weakhint').textContent = 'Punti deboli non disponibili: ' + e.message; return; }
  if (seq === weakMarkSeq) paintWeak(res.st);
}
$('weakon').onchange = applyWeak;
$('infoclose').onclick = () => { infoClose(); };
$('infopanel').addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); infoClose(); } });
$('score').addEventListener('click', (e) => { if (infoOn()) showInfo(infoHit(e)); });

