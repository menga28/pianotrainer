// ---------- Interfaccia
function showTab(name) {
  if (name === tab) return;
  if (name !== 'pratica' && running) { stop(); renderScore(); setStatus('Fermato. ' + idleStatus()); }
  tab = name;
  ['pratica', 'teoria', 'guida'].forEach((n) => {
    $('tab-' + n).hidden = n !== name;
    $('tabbtn-' + n).setAttribute('aria-selected', String(n === name));
  });
  renderKeyboard();
  saveSettings();
  if (name === 'pratica' && scoreFailedHidden) { scoreFailedHidden = false; loadExercise(); }
}
$('tabbtn-pratica').onclick = () => showTab('pratica');
$('tabbtn-teoria').onclick = () => showTab('teoria');
$('tabbtn-guida').onclick = () => showTab('guida');

