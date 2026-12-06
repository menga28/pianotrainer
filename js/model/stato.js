const $ = (id) => document.getElementById(id);
// Mani da suonare: la scelta vale solo se lo spartito caricato ha melodia e basso (altrimenti sono sempre entrambe). Record, storico e grafico usano il nome composto (T.scoreKey).
//TODO: «A tempo» con una mano sola e la pianola vera non sono provati (solo «Aspetta» in Chromium headless e i test sulle sessioni); «Il sito suona» (a tempo) non si imposta da solo sull'altra mano
const handsNow = () => (T.hasBothHands(targets) ? $('hands').value : 'both');
const curKey = () => T.scoreKey(SPARTITI[Number($('exercise').value)].name, handsNow());
let tab = 'pratica';
// La scheda di gioco (#stage: HUD, comandi, spartito) è in Pratica, oppure in Ripasso mentre c'è un ripasso guidato: lì valgono MIDI, tastiera del PC, R ed Esc come in Pratica.
const onStage = () => tab === 'pratica' || (tab === 'ripasso' && !!review);
let chordSel = { pc: 0, id: 'maj', clef: 'bass', inv: 0 };
// clef = il rigo attivo, quello che illumina la tastiera (basso = ottava C3, violino = C4); i due righi si disegnano sempre insieme
const chordBase = (clef = chordSel.clef) => (clef === 'bass' ? 48 : 60), chordInfoSel = (id = chordSel.id, inv = chordSel.inv, clef = chordSel.clef) => T.chordInfo(chordSel.pc, id, chordBase(clef), inv);
//TODO: sezione «Accordi» di Teoria verificata solo in Chromium headless (1100px e 390px): lo spartito dell'accordo e le note oltre l'estensione scelta vanno guardati su telefono e con la Q49
let ex, measures, bassMeasures, targets = [], totalBeats = 0, osmdEls = [], osmdPainted = [], loadSeq = 0, session = null, mode = 'wait', running = false, countIn = null, startSeq = 0, blockedStart = false, audioStable = false, runEvents = [], runLog = [], runT0 = 0, runOutLat = null, collectLog = false;
let audio = null, midiAccess = null, flash = null;
let clickBus = null, clickOscs = [];
// «Ascolta»: noteBus e noteOscs sono il suono delle note scritte (separato dal metronomo); playNotes = tutte le note dello spartito caricato; listenRun = { firstClickMs, startMs, endMs, beatMs, countBeats, fromBeat, toBeat } mentre il sito suona senza valutare.
let noteBus = null, siteBus = null, noteOscs = [], playNotes = [], listenRun = null, listenKey = '';
let anchors = [], staveYs = [], playEl = null, beatEls = [], lastBeatKey = '', followRow = null;
// Ripartenza: battuta da cui parte la prova (da 1), battito di inizio di ogni battuta e riquadri delle battute nello SVG (null se non disponibili).
let savedRange = null; // selezione messa da parte dall'interruttore «Selezione» spento
let fromBar = 1, toBar = 1, barStarts = [0], bars = null, countShown = '';
// Ripeti: giri sull'intervallo fromBar..toBar (inclusa). loopRun = { lap (da 0), recorded, p (tempi, solo a tempo), a0, scheduled, bpm, tolMs } mentre la ripetizione è in corso; lapList = punteggi dei giri della ripetizione (anche dopo lo stop, finché non ne parte un'altra).
let loopRun = null, lapList = [];
// Dati di OSMD per «Più informazioni» (osmdInfoData): { fifths, mode, clefs, hits, extras } per lo spartito caricato, null per quelli disegnati con VexFlow.
let osmdInfo = null;
// Larghezza (px) del contenitore dello spartito OSMD quando è stato disegnato: OSMD dispone le battute per riga su quella larghezza, quindi se la finestra cambia lo si ridisegna (relayoutScore).
let osmdW = 0;
let beamSegs = [];

