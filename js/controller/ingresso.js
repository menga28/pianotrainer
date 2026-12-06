// ---------- Note in ingresso (MIDI o tastiera del PC)
// Ripartenza dalla pianola: primo e ultimo tasto della tastiera scelta («Tastiera», 49 tasti = C2 e C6) premuti insieme, anche a prova in corso (come R). Sono tasti riservati: non contano come note, a meno che l'esercizio li usi (allora il gesto è spento).
//TODO: il gesto non è provato con la pianola vera: gli estremi sono dedotti dal numero di tasti scelto (non letti dalla Q49) e i 400 ms (T.RESTART_WINDOW_MS) sono da tarare con le due mani
let restartG = null;
function restartPress(midi, t) {
  const n = Number($('keys').value);
  if (!T.restartAvailable(targets, n)) return null;
  const k = T.restartKeys(n);
  if (!restartG || restartG.low !== k.low || restartG.high !== k.high) restartG = new T.RestartGesture(k);
  return restartG.press(midi, t);
}
function noteOn(midi, t, src) {
  pressKey(midi);
  if ($('sound').checked) playNote(midi);
  $('midi').dataset.last = T.noteName(midi);
  if (tab === 'teoria') {
    const n = Number($('keys').value), L = T.keyboardLayout(n);
    $('kbpress').textContent = `Ultima nota (${src === 'MIDI' ? 'pianola' : 'tastiera del PC'}): ${T.noteNameBoth(midi)} (${T.noteNameItBoth(midi)})`
      + (T.outOfRange([midi], n).length ? ` – fuori da questa tastiera (${T.noteName(L.low)}–${T.noteName(L.high)}): scegli più tasti per vederla` : '');
    return;
  }
  if (tab === 'ripasso' && !review) { if (rhythmActive()) rhythmPress(t); else if (quizActive()) quizPress({ midi, t }, src); else readingPress({ midi }, t, src); return; }
  if (!onStage()) return;
  const rs = restartPress(midi, t);
  if (rs === 'first') {
    addEvent(t, 'on', midi, src, 'restart');
    log(`${src}: ${T.keyLabel(midi)} (${midi}) tasto di ripartenza (non conta come nota): premi anche ${T.noteNameBoth(midi === restartG.low ? restartG.high : restartG.low)} entro ${restartG.windowMs} ms per ricominciare`);
    return;
  }
  if (rs === 'done') { log(`${src}: ${T.keyLabel(midi)} (${midi}) primo e ultimo tasto insieme: ricomincio${running ? ' (prova in corso interrotta)' : ''}`); start(); return; }
  if (listenRun) return;
  const starter = !running && autoStartOn() && T.startsOn(session, targets, midi, fromBeatNow(), toBeatNow(), handsNow());
  if (starter) { start(); log(`${src}: ${T.keyLabel(midi)} (${midi}) prima nota: parto (${mode}, ${targets.length} note)`); }
  if (!running || !session) {
    if (running) addEvent(t, 'on', midi, src, starter ? 'start' : 'ignored');
    if (!starter) log(autoStartOn() ? `${src}: ${T.keyLabel(midi)} (${midi}) ricevuta, ma per partire serve ${startLabel()}` : `${src}: ${T.keyLabel(midi)} (${midi}) ricevuta (la partenza con la prima nota è spenta: premi Inizia)`);
    return;
  }
  const r = session.press(midi, t);
  addEvent(t, 'on', midi, src, r.type, r.index, r.offsetMs);
  const names = (ms) => ms.map((m) => T.noteNameBoth(m)).join(', ');
  const what = r.index !== undefined && session.targets[r.index] ? T.labelOf(session.targets[r.index].midis, true) : T.noteNameBoth(midi);
  log(`${src}: ${T.keyLabel(midi)} (${midi}) -> ${r.type}${r.expected !== undefined ? ', attese ' + names(r.expected) : ''}${r.missing !== undefined ? ', mancano ' + names(r.missing) : ''}${r.offsetMs !== undefined ? ', ' + Math.round(r.offsetMs) + ' ms' : ''}`);
  if (r.type === 'wrong') setStatus(`Hai suonato ${T.noteNameBoth(midi)}, servono ${names(r.expected)}`);
  else if (r.type === 'partial') setStatus(`${mode === 'wait' && T.focusOf(session.targets, session.results).length > 1 ? 'Le due mani insieme' : 'Accordo'}: mancano ${names(r.missing)} (tutte le note entro ${session.chordMs} ms)`);
  else if (mode === 'wait' && r.type === 'ok' && !session.finished) setStatus(`Bene! Ora ${focusLabel(session)}`);
  else if (mode === 'timed' && (r.type === 'early' || r.type === 'late')) setStatus(`${what}: ${r.type === 'early' ? 'presto' : 'tardi'} di ${Math.abs(Math.round(r.offsetMs))} ms${holdHint(r)}`);
  else if (mode === 'timed' && r.type === 'ok') setStatus(`${what}: a tempo${holdHint(r)}`);
  if (autoRestartCheck()) return;
  if (session.finished) { if (loopRun) lapDone(); else finish(); } else renderScore();
}

// Nota lunga appena presa: ricorda di tenerla premuta.
function holdHint(r) { return session.results[r.index].holdUntil !== undefined ? ', tienila premuta' : ''; }

async function initMidi() {
  if (!navigator.requestMIDIAccess) { $('midi').textContent = 'MIDI: questo browser non supporta Web MIDI (usa Chromium o Chrome). Resta la tastiera del PC.'; return; }
  try { midiAccess = await navigator.requestMIDIAccess(); }
  catch (e) { $('midi').textContent = 'MIDI: permesso negato (' + e.message + ').'; return; }
  const refresh = () => {
    const names = [];
    for (const input of midiAccess.inputs.values()) {
      names.push(input.name);
      //TODO: la riga «MIDI grezzo» è confermata con la Q49 vera dalle righe incollate dall'utente (hex), ma la parte dopo «->» (T.midiMessageText) è provata solo coi test e con la tastiera del PC: in Chromium headless il permesso MIDI è negato
      log(`MIDI: ingresso "${input.name}" (${input.state}, ${input.connection})`);
      input.onmidimessage = (e) => {
        const [st, d1, d2] = e.data;
        if (st !== 0xf8 && st !== 0xfe) { const what = T.midiMessageText(e.data); log(`MIDI grezzo da "${input.name}": ${[...e.data].map((b) => b.toString(16).padStart(2, '0')).join(' ')}${what ? ' -> ' + what : ''}`); }
        if ((st & 0xf0) === 0x90 && d2 > 0) noteOn(d1, e.timeStamp, 'MIDI');
        else if ((st & 0xf0) === 0x80 || (st & 0xf0) === 0x90) noteOff(d1, e.timeStamp, 'MIDI');
      };
    }
    $('midi').textContent = names.length ? 'MIDI: ' + names.join(', ') : 'MIDI: nessuna pianola trovata, collegala e ricarica.';
  };
  midiAccess.onstatechange = refresh;
  refresh();
}

const KEYS = { a: 60, w: 61, s: 62, e: 63, d: 64, f: 65, t: 66, g: 67, y: 68, h: 69, u: 70, j: 71, k: 72, z: 48, x: 50, c: 52, v: 53, b: 55, n: 57, m: 59 };
addEventListener('keydown', (e) => {
  if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || $('importdlg').open || typedReadingOn() || (tab === 'ripasso' && (rhythmActive() || quizActive()))) return;
  const m = KEYS[e.key.toLowerCase()];
  if (m === undefined) return;
  if (/^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) { log(`Tastiera: "${e.key}" ignorata perché il focus è su un campo (${e.target.tagName}): clicca sullo spartito o fuori dai campi`); return; }
  noteOn(m, e.timeStamp, 'Tastiera');
});

addEventListener('keyup', (e) => { const m = KEYS[e.key.toLowerCase()]; if (m !== undefined) noteOff(m, e.timeStamp, 'Tastiera'); });
addEventListener('blur', () => { [...held].forEach(releaseKey); });

