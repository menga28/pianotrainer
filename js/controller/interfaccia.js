// ---------- Interfaccia
function showTab(name) {
  if (name === tab) return;
  reviewExit(); readingStop(); rhythmStop(); quizStop();
  if (running) { stop(); renderScore(); setStatus('Fermato. ' + idleStatus()); }
  if (name !== 'ripasso') stageTo('pratica');
  tab = name;
  ['pratica', 'teoria', 'ripasso', 'calendario', 'guida'].forEach((n) => {
    $('tab-' + n).hidden = n !== name;
    $('tabbtn-' + n).setAttribute('aria-selected', String(n === name));
  });
  renderKeyboard();
  if (name === 'ripasso') { renderReviewTab(); refreshReadTrend(); }
  if (name === 'calendario') renderCalendar();
  saveSettings();
  if (name === 'pratica' && scoreFailedHidden) { scoreFailedHidden = false; loadExercise(); }
}
$('tabbtn-pratica').onclick = () => showTab('pratica');
$('tabbtn-teoria').onclick = () => showTab('teoria');
$('tabbtn-ripasso').onclick = () => showTab('ripasso');
$('tabbtn-calendario').onclick = () => showTab('calendario');
$('tabbtn-guida').onclick = () => showTab('guida');

