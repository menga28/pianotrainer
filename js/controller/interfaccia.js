// ---------- Interfaccia
function showTab(name) {
  if (name === tab) return;
  if (name !== 'pratica') reviewExit();
  if (name !== 'pratica' && running) { stop(); renderScore(); setStatus('Fermato. ' + idleStatus()); }
  tab = name;
  ['pratica', 'teoria', 'ripasso', 'calendario', 'guida'].forEach((n) => {
    $('tab-' + n).hidden = n !== name;
    $('tabbtn-' + n).setAttribute('aria-selected', String(n === name));
  });
  renderKeyboard();
  if (name === 'ripasso') renderReviewTab();
  if (name === 'calendario') renderCalendar();
  saveSettings();
  if (name === 'pratica' && scoreFailedHidden) { scoreFailedHidden = false; loadExercise(); }
}
$('tabbtn-pratica').onclick = () => showTab('pratica');
$('tabbtn-teoria').onclick = () => showTab('teoria');
$('tabbtn-ripasso').onclick = () => showTab('ripasso');
$('tabbtn-calendario').onclick = () => showTab('calendario');
$('tabbtn-guida').onclick = () => showTab('guida');

