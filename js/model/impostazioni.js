// ---------- Impostazioni salvate nel browser (localStorage: restano al ricaricamento, non partono verso nessun server)
const STORAGE_KEY = 'pianotrainer.settings';
let restoring = false;
const sections = () => document.querySelectorAll('details.sec, details.logbox');
const sectionName = (d) => (d.querySelector('summary h2') || d.querySelector('summary')).textContent.trim();
function storageProblem(what, e) {
  $('savewarn').textContent = `${what}: il browser non permette di usare la memoria locale (${e.message}). Le impostazioni valgono solo finché la pagina resta aperta.`;
  $('savewarn').hidden = false;
}
function saveSettings() {
  if (restoring) return;
  const open = {};
  sections().forEach((d) => { open[sectionName(d)] = d.open; });
  const data = { exercise: SPARTITI[Number($('exercise').value)].name, mode: $('mode').value, bpm: Number($('bpm').value), tol: Number($('tol').value), hold: Number($('hold').value), calib: Number($('calib').value), count: Number($('countn').value), plays: $('plays').value, siteVol: Number($('sitevol').value), hands: $('hands').value,
    metro: $('metro').checked, sound: $('sound').checked, guide: $('guide').checked, keys: Number($('keys').value), tab, topic, open,
    loop: $('loop').checked, loopGap: Math.floor(Number($('loopgap').value)), info: infoOn(), weak: weakOn(), goalRuns: Number($('goalruns').value), goalPercent: Number($('goalpct').value), autoRestart: $('autorestart').checked, autoStart: $('autostart').checked, autoPct: Number($('autopct').value), metroBpm: mfBpm(), metroBeats: mfBeats(), readClef: $('readclef').value, readRange: $('readrange').value, readCount: Number($('readcount').value), readAcc: $('readacc').checked, readAdapt: $('readadapt').checked };
  // l'intervallo vale per lo spartito caricato: mentre ne carica un altro non si salva quello vecchio
  if (ex && ex.name === SPARTITI[Number($('exercise').value)].name) { data.fromBar = fromBar; data.toBar = toBar; }
  // durante un ripasso guidato battute e «Ripeti» sono quelle del tratto: si salvano quelle di prima (se la pagina si chiude, al ritorno ci sono le tue)
  if (review) { data.loop = review.saved.loop; if (data.fromBar !== undefined) { data.fromBar = review.saved.from; data.toBar = review.saved.to; } }
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(data)); } catch (e) { storageProblem('Impostazioni non salvate', e); }
}
function restoreSettings() {
  let raw = null;
  try { raw = localStorage.getItem(STORAGE_KEY); } catch (e) { storageProblem('Impostazioni non ripristinate', e); }
  const c = T.sanitizeSettings(raw);
  restoring = true;
  const i = SPARTITI.findIndex((x) => x.name === c.exercise);
  if (i >= 0) $('exercise').value = String(i);
  if (c.mode) $('mode').value = c.mode;
  if (c.tol !== undefined) { $('tol').value = c.tol; $('tolv').textContent = c.tol; }
  if (c.hold !== undefined) { $('hold').value = c.hold; $('holdv').textContent = c.hold; }
  if (c.calib !== undefined) $('calib').value = c.calib;
  if (c.count !== undefined) $('countn').value = c.count;
  if (c.plays) $('plays').value = c.plays;
  if (c.siteVol !== undefined) { $('sitevol').value = c.siteVol; $('sitevolv').textContent = c.siteVol; }
  if (c.hands) $('hands').value = c.hands; else $('hands').value = (SPARTITI[Number($('exercise').value)] || {}).hands || 'both';
  ['metro', 'sound', 'guide', 'loop'].forEach((k) => { if (c[k] !== undefined) $(k).checked = c[k]; });
  if (c.loopGap !== undefined) $('loopgap').value = c.loopGap;
  $('gapbox').hidden = !$('loop').checked;
  if (c.autoStart !== undefined) $('autostart').checked = c.autoStart;
  if (c.autoRestart !== undefined) $('autorestart').checked = c.autoRestart;
  if (c.autoPct !== undefined) $('autopct').value = c.autoPct;
  syncAutoRestart();
  if (c.info !== undefined && $('info')) $('info').checked = c.info;
  if (c.weak !== undefined && $('weakon')) $('weakon').checked = c.weak;
  if (c.metroBpm !== undefined) $('mfbpm').value = c.metroBpm;
  if (c.metroBeats !== undefined) { $('mfbeats').value = String(c.metroBeats); mfBuildDots(); }
  if (c.readClef) $('readclef').value = c.readClef;
  if (c.readRange) $('readrange').value = c.readRange;
  if (c.readCount) $('readcount').value = String(c.readCount);
  if (c.readAcc !== undefined) $('readacc').checked = c.readAcc;
  if (c.readAdapt !== undefined) $('readadapt').checked = c.readAdapt;
  if (c.goalRuns !== undefined) $('goalruns').value = c.goalRuns;
  if (c.goalPercent !== undefined) $('goalpct').value = c.goalPercent;
  if (c.keys) $('keys').value = String(c.keys);
  $('kbfab').hidden = !$('guide').checked;
  if (c.open) sections().forEach((d) => { const k = sectionName(d); if (k in c.open) d.open = c.open[k]; });
  restoring = false;
  return c;
}
