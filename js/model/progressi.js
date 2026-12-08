// ---------- Progressi (record e storico): sempre in localStorage, e sul server (server.py, GET/PUT /api/progress) quando risponde
// Il server non ha login. Con un altro server (es. python3 -m http.server) o senza rete resta solo la copia nel browser, che alla prima occasione viene unita a quella del server (T.mergeProgress).
const PROGRESS_KEY = 'pianotrainer.progress', PROGRESS_URL = '/api/progress';
let progress = T.emptyProgress(), syncChain = Promise.resolve();

function loadLocalProgress() {
  try { const raw = localStorage.getItem(PROGRESS_KEY); progress = raw ? T.sanitizeProgress(JSON.parse(raw)) : T.emptyProgress(); }
  catch (e) { progress = T.emptyProgress(); storageProblem('Progressi non letti', e); }
}
function saveLocalProgress() {
  try { localStorage.setItem(PROGRESS_KEY, JSON.stringify(progress)); } catch (e) { storageProblem('Progressi non salvati nel browser', e); }
}
function setSync(kind, why) {
  const el = $('sync');
  el.classList.toggle('local', kind !== 'server');
  el.textContent = kind === 'server' ? 'Progressi: sul server' : kind === 'busy' ? 'Progressi: sincronizzo…' : 'Progressi: solo in questo browser';
  el.title = why || '';
}
// Ai nomi degli spartiti si aggiungono le stelle migliori (★ piene, ☆ vuote); nessuna stella scritta = mai provato.
function updateScoreLabels() {
  [...$('exercise').options].forEach((o) => {
    const n = T.bestStars(progress, SPARTITI[Number(o.value)].name);
    o.textContent = SPARTITI[Number(o.value)].name + (n === null ? '' : ' ' + '★'.repeat(n) + '☆'.repeat(3 - n));
  });
  renderProgress();
  renderWeak();
  if (tab === 'ripasso') refreshReadTrend();
}
