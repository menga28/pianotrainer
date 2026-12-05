// ===== Importa spartito: inizio =====
// Flusso: «+» -> popup (spiegazione, trascinamento o clic = selettore) -> file -> lettura (.mxl = zip) -> controlli puri di trainer.js (checkMusicXml, stripDoctype) -> prova con OSMD fuori schermo (stesse letture di loadOsmd)
// -> conferma con nome e BPM -> POST /api/scores (il server ricontrolla tutto). Dettaglio e limiti: docs/claude/importa-spartiti.md
//TODO: verificato solo in Chromium headless con file MusicXML di prova e un .mxl creato con lo zip di Python (non con un file vero di MuseScore); da provare con esportazioni vere di MuseScore, Finale, Sibelius e su telefono/tablet (selettore di file)
//TODO: anacrusi (pause aggiunte da T.padPickup), più voci e abbellimenti ignorati provati solo in «Aspetta»: prova a tempo e «Ascolta» con questi file non provate (vedi SOSPESI.md)
//TODO: l'import accetta solo ciò che stepsFromOsmd/targetsFromSteps leggono (più voci sullo stesso rigo vanno, provate solo con file di prova); legature a catena, terzine e travi non sono controllate a parte (il rendering è provato su file di prova: docs/claude/spartiti-osmd.md)
const SCORES_URL = '/api/scores', IMPORT_MAX_BYTES = 2 * 1024 * 1024;
let scoresApi = false, importSeq = 0, importDraft = null, importSaving = false, scoreAsk = false;
const scoreNames = () => SPARTITI.map((x) => x.name);

// Una voce del server -> voce di SPARTITI. Se il nome coincide con uno già presente (es. file di spartiti/miei portati da un'altra copia) si rinomina qui, in memoria.
function addImported(s) {
  const base = T.cleanScoreName(s.name) || s.id, name = T.uniqueScoreName(base, scoreNames());
  if (name !== base) console.warn(`[IMPORT] «${base}» esiste già: in questa pagina si chiama «${name}»`);
  SPARTITI.push({ name, category: 'Miei', xml: `${SCORES_URL}/${s.id}`, timeSig: s.timeSig, beatsPerBar: s.beatsPerBar, bpm: s.bpm, own: s.id });
}
async function loadImportedScores() {
  try {
    const res = await fetchT(SCORES_URL, {}, 3000);
    if (!res.ok) throw new Error('risposta ' + res.status);
    const j = await res.json();
    if (!j || !Array.isArray(j.scores)) throw new Error('risposta non valida');
    j.scores.forEach(addImported);
    scoresApi = true;
  } catch (e) {
    scoresApi = false;
    console.warn('[IMPORT] spartiti importati non disponibili:', e.message);
  }
}
function applyScoresApi() {
  const why = 'Importare uno spartito richiede il server di Pianotrainer (python3 server.py): con python3 -m http.server o senza rete non si può salvare.';
  $('importbtn').disabled = !scoresApi;
  $('importbtn').title = scoresApi ? 'Importa spartito' : 'Importa spartito: non disponibile. ' + why;
  $('importhint').hidden = scoresApi;
  $('importhint').textContent = scoresApi ? '' : 'Importa spartito (+) non disponibile: ' + why;
}

class ImportProblem extends Error { constructor(list) { super(list[0]); this.list = list; } }
const importProblem = (msg) => new ImportProblem([msg]);

// Pannello: msg + elenco dei problemi (probs) oppure modulo di conferma (form); save = mostra «Salva»; cancel = testo del pulsante che chiude.
function showImport({ msg, probs = [], form = false, save = false, cancel = 'Chiudi' }) {
  const panel = $('importpanel'), wasHidden = panel.hidden;
  panel.hidden = false;
  $('importmsg').textContent = msg;
  const ul = $('importprobs');
  ul.innerHTML = ''; probs.forEach((t) => { const li = document.createElement('li'); li.textContent = t; ul.appendChild(li); });
  ul.hidden = !probs.length;
  $('importform').hidden = !form;
  $('importsave').hidden = !save;
  $('importsave').disabled = $('importcancel').disabled = false;
  $('importcancel').textContent = cancel;
  if (wasHidden) { panel.scrollIntoView({ block: 'nearest' }); panel.focus({ preventScroll: true }); }
}
function closeImport() {
  if (importSaving) return;
  importSeq++; importDraft = null;
  const wasOpen = !$('importpanel').hidden;
  $('importpanel').hidden = true;
  if (wasOpen && !$('importbtn').disabled) $('importbtn').focus();
}

// Testo del file: BOM e UTF-16 riconosciuti, altre codifiche dichiarate nell'XML lette con TextDecoder; la dichiarazione diventa UTF-8 perché il server salva UTF-8.
function decodeXml(bytes) {
  let enc = 'utf-8', off = 0;
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) off = 3;
  else if (bytes[0] === 0xff && bytes[1] === 0xfe) { enc = 'utf-16le'; off = 2; }
  else if (bytes[0] === 0xfe && bytes[1] === 0xff) { enc = 'utf-16be'; off = 2; }
  else {
    const m = new TextDecoder('windows-1252').decode(bytes.subarray(0, 300)).match(/^\s*<\?xml[^>]*\bencoding\s*=\s*["']([A-Za-z0-9._-]+)["']/);
    if (m && !/^utf-?8$/i.test(m[1])) {
      try { new TextDecoder(m[1]); enc = m[1]; } catch (e) { throw importProblem(`La codifica del file («${m[1]}») non è supportata: esportalo di nuovo in UTF-8.`); }
    }
  }
  return new TextDecoder(enc).decode(bytes.subarray(off)).replace(/^(\s*<\?xml[^>]*\bencoding\s*=\s*)(["'])[^"']*\2/, '$1"UTF-8"');
}

async function inflateRaw(bytes, limit) {
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader(), chunks = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.length;
    if (n > limit) { reader.cancel().catch(() => {}); throw importProblem(`Il file è troppo grande una volta decompresso (al massimo ${limit / 1048576} MB).`); }
    chunks.push(value);
  }
  const out = new Uint8Array(n);
  let o = 0;
  chunks.forEach((c) => { out.set(c, o); o += c.length; });
  return out;
}
// .mxl: zip con META-INF/container.xml che dice dov'è il MusicXML (l'elenco dei file è in T.zipEntries, testato; qui solo la decompressione).
async function mxlToBytes(bytes) {
  if (typeof DecompressionStream === 'undefined') throw importProblem('Questo browser non sa aprire i file .mxl (manca DecompressionStream): in MuseScore esporta come «MusicXML non compresso» (.musicxml) e scegli quello.');
  let entries;
  try { entries = T.zipEntries(bytes); } catch (e) { throw importProblem(e.message); }
  const read = async (e) => {
    const raw = bytes.subarray(e.dataStart, e.dataStart + e.compressedSize);
    if (e.method === 0) { if (raw.length > IMPORT_MAX_BYTES) throw importProblem('Il file è troppo grande (al massimo 2 MB).'); return raw; }
    if (e.method !== 8) throw importProblem(`Metodo di compressione ${e.method} non supportato nel file .mxl.`);
    try { return await inflateRaw(raw, IMPORT_MAX_BYTES); } catch (err) { if (err instanceof ImportProblem) throw err; throw importProblem(`Il file .mxl è rovinato (${err.message}).`); }
  };
  const container = entries.find((e) => e.name === 'META-INF/container.xml');
  let path = container ? T.mxlRootPath(new TextDecoder().decode(await read(container))) : null;
  if (!path || !entries.some((e) => e.name === path)) path = T.mxlFallback(entries);
  const root = path && entries.find((e) => e.name === path);
  if (!root) throw importProblem('Nel file .mxl non trovo nessun MusicXML.');
  return read(root);
}

// Prova vera: OSMD legge e disegna il file in un contenitore fuori schermo, e i passi diventano bersagli come per uno spartito normale.
async function osmdCheck(xml) {
  const host = document.createElement('div');
  host.style.cssText = 'position:absolute;left:-10000px;top:0;width:900px;visibility:hidden';
  host.setAttribute('aria-hidden', 'true');
  document.body.appendChild(host);
  try {
    const osmd = new opensheetmusicdisplay.OpenSheetMusicDisplay(host, { autoResize: false, drawTitle: false, drawPartNames: false, autoBeam: true, followCursor: false, drawMeasureNumbers: false });
    await osmd.load(xml);
    osmd.EngravingRules.MinimumStaffLineDistance = 7.5;
    osmd.render();
    if (!host.querySelector('svg')) throw new Error('OSMD non ha disegnato lo spartito');
    const { steps } = stepsFromOsmd(osmd), tg = T.targetsFromSteps(steps);
    return { targets: tg.length, measures: osmd.Sheet.SourceMeasures.length, instruments: osmd.Sheet.Instruments.length };
  } finally { host.remove(); }
}

async function readImportFile(file, seq) {
  if (file.size > 8 * IMPORT_MAX_BYTES) throw importProblem('Il file è troppo grande (al massimo 2 MB di MusicXML).');
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (seq !== importSeq) return null;
  const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
  if (!isZip && bytes.length > IMPORT_MAX_BYTES) throw importProblem('Il file è troppo grande (al massimo 2 MB di MusicXML).');
  const raw = isZip ? await mxlToBytes(bytes) : bytes;
  if (seq !== importSeq) return null;
  const dt = T.stripDoctype(decodeXml(raw));
  if (dt.problem) throw importProblem(dt.problem);
  const pk = T.padPickup(dt.xml), xml = pk.xml;
  if (new Blob([xml]).size > IMPORT_MAX_BYTES) throw importProblem('Il file è troppo grande (al massimo 2 MB di MusicXML).');
  const err = new DOMParser().parseFromString(xml, 'application/xml').querySelector('parsererror');
  if (err) throw importProblem('XML non ben formato: ' + err.textContent.replace(/This page contains the following errors:|Below is a rendering of the page up to the first error\./g, '').replace(/\s+/g, ' ').trim().slice(0, 200));
  const check = T.checkMusicXml(xml);
  if (check.problems.length) throw new ImportProblem(check.problems);
  let osmd;
  try { osmd = await osmdCheck(xml); } catch (e) { throw importProblem('OSMD (il lettore di spartiti della pagina) non riesce a leggere il file: ' + e.message); }
  if (seq !== importSeq) return null;
  const extra = [];
  if (osmd.instruments !== 1) extra.push(`OSMD legge ${osmd.instruments} strumenti invece di uno`);
  if (osmd.measures !== check.info.bars) extra.push(`OSMD legge ${osmd.measures} battute invece di ${check.info.bars} (ritornelli o battute speciali?)`);
  if (!osmd.targets) extra.push('non ci sono note da suonare');
  if (extra.length) throw new ImportProblem(extra);
  return { xml, filename: file.name, info: check.info, targets: osmd.targets, pickup: pk.pickup };
}

async function importStart(file) {
  const seq = ++importSeq;
  importDraft = null;
  showImport({ msg: `Leggo «${file.name}»…`, cancel: 'Annulla' });
  const t0 = performance.now();
  try {
    const d = await readImportFile(file, seq);
    if (!d || seq !== importSeq) return;
    console.log(`[TIMING] import ${file.name}: lettura e prova con OSMD ${Math.round(performance.now() - t0)} ms`);
    importDraft = d;
    const i = d.info, ul = $('importsummary');
    ul.innerHTML = '';
    [`${i.bars} battute`, `tempo ${i.beats}/${i.beatType}`, `${i.staves} ${i.staves === 1 ? 'rigo' : 'righi'}`, `${d.targets} note da suonare`].concat(i.tempo ? [`tempo indicato nel file: ${i.tempo} BPM`] : [], d.pickup ? [`anacrusi di ${T.beatsText(d.pickup)}: ho aggiunto delle pause per completare la prima battuta (e l'ultima, se serve)`] : [])
      .forEach((t) => { const li = document.createElement('li'); li.textContent = t; ul.appendChild(li); });
    $('importname').value = T.uniqueScoreName(T.suggestScoreName(i.title, file.name), scoreNames());
    $('importbpm').value = T.cleanScoreBpm(i.tempo);
    $('importnameerr').textContent = '';
    showImport({ msg: `«${file.name}» va bene. Scegli nome e BPM di partenza, poi salva.`, form: true, save: true, cancel: 'Annulla' });
    $('importname').focus(); $('importname').select();
  } catch (e) {
    if (seq !== importSeq) return;
    if (e instanceof ImportProblem) showImport({ msg: `Non posso importare «${file.name}»:`, probs: e.list });
    else { console.error('[IMPORT] lettura fallita', e); showImport({ msg: `Non riesco a leggere «${file.name}»: ${e.message}` }); }
  }
}

async function importSave() {
  const d = importDraft;
  if (!d || importSaving) return;
  const seq = importSeq, name = T.cleanScoreName($('importname').value), bpm = T.cleanScoreBpm($('importbpm').value, T.cleanScoreBpm(d.info.tempo));
  const prob = T.scoreNameProblem(name, scoreNames());
  if (prob) { $('importnameerr').textContent = prob; $('importname').focus(); return; }
  importSaving = true;
  $('importsave').disabled = $('importcancel').disabled = true;
  $('importmsg').textContent = 'Salvo…';
  let res, j;
  try {
    res = await fetchT(SCORES_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, bpm, xml: d.xml, filename: d.filename }) }, 15000);
    j = await res.json().catch(() => ({}));
  } catch (e) {
    importSaving = false;
    console.error('[IMPORT] salvataggio fallito', e);
    if (seq === importSeq) { $('importmsg').textContent = `Il server non risponde: lo spartito non è stato salvato (${e.message}). Riprova.`; $('importsave').disabled = $('importcancel').disabled = false; }
    return;
  }
  importSaving = false;
  if (!res.ok) {
    if (seq !== importSeq) return;
    $('importsave').disabled = $('importcancel').disabled = false;
    $('importmsg').textContent = `Non salvato: ${j.error || 'errore ' + res.status}.`;
    if (j.field === 'name') { $('importnameerr').textContent = j.error || ''; $('importname').focus(); }
    return;
  }
  addImported(j);
  const entry = SPARTITI[SPARTITI.length - 1], cur = SPARTITI[Number($('exercise').value)];
  const open = tab === 'pratica' && !running;
  buildExerciseMenu(open ? entry.name : cur && cur.name);
  updateScoreLabels();
  if (open) loadExercise();
  const where = open ? 'L\'ho aperto in Pratica.' : 'Lo trovi nel menu «Spartito» della scheda Pratica, categoria «Miei».';
  const file = j.file ? ` Copia anche in ${j.file}.` : ` Non è stato salvato come file in spartiti/miei (${j.fileError || 'cartella non scrivibile'}): resta nel database del server.`;
  importDraft = null;
  if (seq === importSeq) showImport({ msg: `«${entry.name}» salvato. ${where}${file}` });
}

function syncOwnBox() {
  const e = SPARTITI[Number($('exercise').value)], own = !!(e && e.own);
  $('scoreown').hidden = !own;
  if (!own) scoreAsk = false;
  $('scoredel').hidden = scoreAsk;
  $('scoresure').hidden = $('scoreno').hidden = !scoreAsk;
  $('scoresure').disabled = $('scoreno').disabled = false;
}
// Elimina lo spartito importato scelto (database e file del server). Progressi e prove restano: la chiave è il nome.
async function deleteImported() {
  const e = SPARTITI[Number($('exercise').value)];
  if (!e || !e.own) return;
  $('scoresure').disabled = $('scoreno').disabled = true;
  try {
    const res = await fetchT(`${SCORES_URL}/${e.own}`, { method: 'DELETE' });
    if (!res.ok && res.status !== 404) throw new Error(((await res.json().catch(() => ({}))).error) || 'risposta ' + res.status);
  } catch (err) {
    console.error('[IMPORT] eliminazione fallita', err);
    scoreAsk = false; syncOwnBox();
    $('scoremsg').textContent = `«${e.name}» non eliminato: ${err.message}`;
    return;
  }
  const cur = SPARTITI[Number($('exercise').value)], wasCurrent = cur === e;
  const i = SPARTITI.indexOf(e);
  if (i >= 0) SPARTITI.splice(i, 1);
  scoreAsk = false;
  buildExerciseMenu(wasCurrent ? SPARTITI[0].name : cur.name);
  updateScoreLabels();
  $('scoremsg').textContent = `«${e.name}» eliminato. I tuoi progressi e le tue prove di questo spartito restano salvati.`;
  if (wasCurrent) loadExercise(); else syncOwnBox();
}

//TODO: il trascinamento è provato solo con DragEvent sintetici in Chromium headless, non trascinando un file vero da Esplora file/Finder né su Safari, Firefox o telefono (il tocco non trascina file: lì resta il clic sull'area)
// «+» apre il popup (spiegazione + area di trascinamento); il selettore di file si apre dal clic sull'area. Il file scelto o lasciato cade in importStart.
const IMPORT_EXT = /\.(musicxml|xml|mxl)$/i;
function openImportDlg() {
  if (!scoresApi || $('importdlg').open) return;
  $('importdlgerr').textContent = '';
  $('dropzone').classList.remove('over');
  $('importdlg').showModal();
  $('dropzone').focus();
}
function closeImportDlg() { if ($('importdlg').open) $('importdlg').close(); }
// Un solo file, con estensione di MusicXML; altrimenti messaggio nel popup (resta aperto). Il contenuto lo controlla poi importStart.
function takeImportFiles(files) {
  const list = [...(files || [])];
  if (!list.length) return;
  if (list.length > 1) { $('importdlgerr').textContent = 'Un file alla volta: ne hai scelti ' + list.length + '.'; return; }
  const f = list[0];
  if (!IMPORT_EXT.test(f.name)) { $('importdlgerr').textContent = `«${f.name}» non sembra un MusicXML: serve un file .musicxml, .xml o .mxl.`; return; }
  closeImportDlg();
  importStart(f);
}
$('importbtn').onclick = openImportDlg;
$('dropzone').onclick = () => { $('importdlgerr').textContent = ''; $('importfile').value = ''; $('importfile').click(); };
$('importfile').onchange = () => takeImportFiles($('importfile').files);
$('importdlgcancel').onclick = closeImportDlg;
// Clic sullo sfondo (fuori dal riquadro) chiude; Esc è gestito dal dialog stesso.
$('importdlg').addEventListener('click', (e) => { if (e.target === $('importdlg')) closeImportDlg(); });
$('importdlg').addEventListener('close', () => { $('dropzone').classList.remove('over'); if (!$('importbtn').disabled) $('importbtn').focus({ preventScroll: true }); });
// Trascinamento: preventDefault su tutto il popup, altrimenti il browser aprirebbe il file al posto della pagina.
let dzDepth = 0;
$('importdlg').addEventListener('dragenter', (e) => { e.preventDefault(); dzDepth++; $('dropzone').classList.add('over'); });
$('importdlg').addEventListener('dragover', (e) => { e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'; });
$('importdlg').addEventListener('dragleave', () => { if (--dzDepth <= 0) { dzDepth = 0; $('dropzone').classList.remove('over'); } });
$('importdlg').addEventListener('drop', (e) => { e.preventDefault(); dzDepth = 0; $('dropzone').classList.remove('over'); takeImportFiles(e.dataTransfer && e.dataTransfer.files); });
$('importcancel').onclick = closeImport;
$('importsave').onclick = importSave;
$('importname').addEventListener('input', () => { $('importnameerr').textContent = T.scoreNameProblem($('importname').value, scoreNames()) || ''; });
['importname', 'importbpm'].forEach((id) => $(id).addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); importSave(); } }));
addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('importpanel').hidden) closeImport(); });
$('scoredel').onclick = () => { scoreAsk = true; syncOwnBox(); $('scoreno').focus(); };
$('scoreno').onclick = () => { scoreAsk = false; syncOwnBox(); $('scoredel').focus(); };
$('scoresure').onclick = deleteImported;
// ===== Importa spartito: fine =====

