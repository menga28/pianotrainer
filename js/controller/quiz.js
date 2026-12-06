// ---------- Quiz (scheda Ripasso)
// Domande di teoria a cui si risponde premendo i tasti: dalla pianola (con l'ottava giusta solo quando la domanda la chiede) o scrivendo le lettere sulla tastiera del PC (come in «Leggi le note»: C D E F G A B, Maiusc o # / - per diesis e bemolli; per un accordo si scrivono le note una dopo l'altra). Logica in T.quizQuestions / T.QuizSession (trainer/quiz.js, testata); qui solo pagina.
//TODO: provato in Chromium headless con tasti e MIDI sintetici; non con la pianola né su telefono (serve la pianola o una tastiera: la pagina non ha una tastiera a schermo); il risultato non si salva (nessuno storico del quiz) e le scelte non si ricordano dopo il ricaricamento
let quiz = null, quizPending = '';
const quizActive = () => !!quiz && !quiz.stopped && !quiz.session.finished;
const qzSay = (t) => { $('qzstatus').textContent = t; };
const qzSecs = (ms) => (ms / 1000).toFixed(1).replace('.', ',') + ' s';

function qzShow() {
  const s = quiz.session;
  $('qzprompt').textContent = s.finished || quiz.stopped ? '' : s.questions[s.index].prompt;
  $('qzprog').textContent = `Domanda ${Math.min(s.index + 1, s.questions.length)} di ${s.questions.length}`;
  $('qzskip').disabled = !quizActive();
}
function startQuiz() {
  if (running || review) return;
  readingStop(); rhythmStop();
  const ae = document.activeElement;
  if (ae && /^(INPUT|SELECT|TEXTAREA)$/.test(ae.tagName)) ae.blur();
  const kind = $('qzkind').value, kinds = kind === 'all' ? T.QUIZ_KINDS : [kind];
  const questions = T.quizQuestions({ kinds, count: Number($('qzcount').value) });
  quiz = { session: new T.QuizSession(questions, performance.now()), stopped: false };
  quizPending = '';
  $('qzgo').textContent = 'Ricomincia'; $('qzstop').disabled = false; $('qzresult').hidden = true; $('qzbox').hidden = false;
  qzShow(); qzSay('Premi la risposta sulla pianola o scrivi le lettere sulla tastiera.');
}
function quizStop() {
  if (!quizActive()) return;
  quiz.stopped = true; quizPending = '';
  $('qzstop').disabled = true; qzShow();
  if (quiz.session.summary().done) qzResult(false); else { qzSay('Fermato.'); $('qzbox').hidden = true; }
}
function quizPress(ans, src) {  // ans = { midi } o { pc, text }, con t = istante (ms)
  if (!quizActive()) return;
  const s = quiz.session, q = s.questions[s.index], r = s.press(ans, ans.t);
  const given = ans.midi !== undefined ? T.noteNameBoth(ans.midi) : ans.text;
  if (r.type === 'wrong') qzSay(r.octave ? `Il nome è giusto ma l'ottava no (${given}): riprova.` : `${given} non va bene: riprova.`);
  else if (r.type === 'partial') qzSay(`${given}: giusta. Ne servono ancora ${r.need - r.have}.`);
  else if (r.type === 'ok') { qzSay(`Giusto: ${q.label}.`); qzShow(); if (s.finished) qzResult(true); }
  log(`${src}: ${given} -> ${r.type} (${q.kind})`);
}
function quizSkip() {
  if (!quizActive()) return;
  const s = quiz.session, q = s.questions[s.index];
  s.skip(performance.now());
  qzSay(`La risposta era: ${q.label}.`); quizPending = ''; qzShow();
  if (s.finished) qzResult(true);
}
function qzResult(complete) {
  const m = quiz.session.summary(), box = $('qzresult');
  box.textContent = '';
  const line = (tag, text) => { const e = document.createElement(tag); e.textContent = text; box.appendChild(e); };
  line('b', `${complete ? 'Fatto' : 'Fermato'}: ${m.firstTry} ${m.firstTry === 1 ? 'risposta giusta' : 'risposte giuste'} al primo colpo su ${m.done} (${m.percent}%)`);
  line('p', `Tempo medio ${qzSecs(m.avgMs)} a domanda. Tasti sbagliati: ${m.mistakes}${m.octaveErrors ? ` (di cui ${m.octaveErrors} con l'ottava sbagliata)` : ''}${m.skipped ? `. Saltate: ${m.skipped}` : ''}.`);
  const kinds = Object.keys(m.byKind);
  if (kinds.length > 1) line('p', 'Per argomento: ' + kinds.map((k) => `${T.QUIZ_KIND_IT[k]} ${m.byKind[k].firstTry}/${m.byKind[k].n}`).join(', ') + '.');
  m.hardest.forEach((h) => line('p', `Da rivedere: ${h.prompt} → ${h.label}${h.skipped ? ' (saltata)' : ''}.`));
  box.hidden = false; $('qzbox').hidden = true;
  qzSay(complete ? `Finito: ${m.percent}% al primo colpo.` : 'Fermato.');
}

$('qzgo').onclick = startQuiz;
$('qzstop').onclick = quizStop;
$('qzskip').onclick = quizSkip;

// Lettere della tastiera del PC come nomi di nota (stesse regole di «Leggi le note»). Esc ferma, Spazio salta.
addEventListener('keydown', (e) => {
  if (!quizActive() || tab !== 'ripasso' || review || e.repeat || e.ctrlKey || e.metaKey || e.altKey || $('importdlg').open) return;
  if (e.key === 'Escape') { quizStop(); return; }
  if (/^(INPUT|SELECT|TEXTAREA|BUTTON)$/.test(e.target.tagName)) return;
  if (e.key === ' ') { e.preventDefault(); quizSkip(); return; }
  const k = T.readingKey(e.key, e.shiftKey, quizPending);
  if (!k) return;
  e.preventDefault();
  if (k.type === 'acc') { quizPending = k.acc; qzSay(`${k.acc === '#' ? 'Diesis' : 'Bemolle'}: ora la lettera della nota.`); return; }
  quizPending = '';
  quizPress({ pc: k.pc, text: k.text, t: e.timeStamp }, 'Tastiera');
});
