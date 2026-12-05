// Dati comuni ai file di test (un solo punto di costruzione: si importano per nome).
const T = require('../trainer.js');

const SRC = 'g4/q e4/8 c4/8 | g4/8 g4/8 e4/8 c4/8 | g4/q c4/q | c4/8 c4/8 c4/q';
const measures = T.parseExercise(SRC);
const targets = T.targetsOf(measures);

// sessione a tempo di prova su `targets`: 60 bpm => 1 battito = 1000 ms; primo battito a t=10000, tolleranza 100 ms
const mk = () => new T.TimedSession(targets, { bpm: 60, startMs: 10000, tolMs: 100 });
const at = (i) => 10000 + targets[i].beat * 1000;

// --- riferimento indipendente per l'ortografia degli accordi (una lettera per grado, scritto qui e non preso da trainer.js)
const SP_LET = 'CDEFGAB', SP_NAT = [0, 2, 4, 5, 7, 9, 11];
const spAcc = (a) => (a > 0 ? '#'.repeat(a) : 'b'.repeat(-a));
const spPc = (name) => { const m = /^([A-G])(#*)(b*)$/.exec(name); return (SP_NAT[SP_LET.indexOf(m[1])] + m[2].length - m[3].length + 12) % 12; };
const spSpell = (letter, pc) => { let a = (pc - SP_NAT[SP_LET.indexOf(letter)] + 12) % 12; if (a > 6) a -= 12; return letter + spAcc(a); };
// nomi (senza ottava) delle note di un accordo, nell'ordine di CHORD_TYPES[].intervals: la lettera la dà il numero del grado nella formula
const refChordNames = (rootName, id) => {
  const type = T.CHORD_TYPES.find((c) => c.id === id), li = SP_LET.indexOf(rootName[0]);
  return type.degrees.split(' ').map((d, k) => spSpell(SP_LET[(li + Number(d.replace(/[b#]/g, '')) - 1) % 7], (spPc(rootName) + type.intervals[k]) % 12));
};
// nome del basso nella sigla slash: la nota dell'accordo se ha al più un'alterazione e non è un tasto bianco scritto con un segno (Fa♭, Do♭, Mi#, Si#), altrimenti il nome convenzionale della sua classe di nota
const refBassName = (rootName, id, inv) => { const n = refChordNames(rootName, id)[inv], white = SP_NAT.includes(spPc(n)); return n.length <= 2 && (n.length === 1 || !white) ? n : T.CHORD_ROOTS[spPc(n)]; };
const refRootNames = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];

module.exports = { SRC, measures, targets, mk, at, SP_LET, SP_NAT, spAcc, spPc, spSpell, refChordNames, refBassName, refRootNames };
