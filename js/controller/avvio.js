renderNames();
renderChords();
buildTopics();
renderDurations();
// Prima gli spartiti importati (da /api/scores), poi il menu e le impostazioni salvate (che possono nominare uno spartito importato).
(async () => {
  await loadImportedScores();
  buildExerciseMenu();
  applyScoresApi();
  const saved = restoreSettings();
  applyInfoMode();
  loadLocalProgress(); updateScoreLabels(); loadRuns().then(restoreLog).then(syncProgress);
  loadExercise().then(() => {
    if (saved.bpm !== undefined) $('bpm').value = saved.bpm;
    if (ex && saved.exercise === ex.name && (saved.fromBar !== undefined || saved.toBar !== undefined)) setRange(saved.fromBar, saved.toBar);
    showTopic(saved.topic);
    if (saved.tab) showTab(saved.tab);
  });
  addEventListener('input', saveSettings);
  addEventListener('change', saveSettings);
  sections().forEach((d) => d.addEventListener('toggle', saveSettings));
})();
initMidi();
