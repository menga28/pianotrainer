// ---------- Teoria: argomenti (menu a sinistra, uno alla volta). Ogni voce ha la sua <section class="topic" data-topic="id"> in tab-teoria.
const TEORIA = [
  { group: 'Le note', id: 'note', title: 'Nomi delle note', kb: true },
  { group: 'Le note', id: 'tastiera', title: 'Tastiera e pentagramma', kb: true },
  { group: 'Ritmo', id: 'durate', title: 'Durate e pause' },
  { group: 'Armonia', id: 'accordi', title: 'Accordi', kb: 'keys' },
];
let topic = TEORIA[0].id;
function buildTopics() {
  const nav = $('topics');
  [...new Set(TEORIA.map((t) => t.group))].forEach((g) => {
    const box = document.createElement('div'), lab = document.createElement('span');
    box.className = 'grp'; lab.className = 'gl'; lab.textContent = g; box.appendChild(lab);
    TEORIA.filter((t) => t.group === g).forEach((t) => {
      const b = document.createElement('button');
      b.type = 'button'; b.dataset.id = t.id; b.textContent = t.title;
      b.onclick = () => showTopic(t.id);
      box.appendChild(b);
    });
    nav.appendChild(box);
  });
}
function showTopic(id) {
  if (!TEORIA.some((t) => t.id === id)) id = TEORIA[0].id;
  topic = id;
  teoShow(id);
  document.querySelectorAll('#tab-teoria section.topic').forEach((el) => { el.hidden = el.dataset.topic !== id; });
  document.querySelectorAll('#topics button').forEach((b) => b.setAttribute('aria-current', String(b.dataset.id === id)));
  const kb = TEORIA.find((t) => t.id === id).kb;
  $('kbblock').hidden = !kb; $('kbstaffcard').hidden = kb === 'keys';
  renderKeyboard();
  saveSettings();
}

// Tabella delle durate: una riga per figura, con nota e pausa disegnate da VexFlow e una barra lunga quanto la durata (su 4 battiti).
function figure(box, duration, rest) {
  const VF = Vex.Flow, r = new VF.Renderer(box, VF.Renderer.Backends.SVG);
  r.resize(96, 64);
  const ctx = r.getContext(), NONE = VF.Barline.type.NONE;
  const st = new VF.Stave(0, -30, 96).setBegBarType(NONE).setEndBarType(NONE); // y negativo: lo Stave lascia 40 px sopra il primo rigo, qui servono solo i righi
  st.setContext(ctx).draw();
  const note = new VF.StaveNote({ keys: [rest ? 'b/4' : 'e/4'], duration: duration + (rest ? 'r' : ''), clef: 'treble' });
  const voice = new VF.Voice({ num_beats: 4, beat_value: 4 }).setStrict(false).addTickables([note]);
  new VF.Formatter().joinVoices([voice]).format([voice], 40);
  voice.draw(ctx, st);
  const svg = box.querySelector('svg');
  svg.setAttribute('viewBox', '0 0 96 64'); svg.removeAttribute('width'); svg.removeAttribute('height'); svg.style.width = '100%';
  svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', (rest ? 'Pausa di ' : 'Nota: ') + duration);
}
function renderDurations() {
  const box = $('durations'), beatsTxt = { 4: '4 battiti', 2: '2 battiti', 1: '1 battito', 0.5: '½ battito', 0.25: '¼ di battito' };
  box.innerHTML = '<div class="durrow head"><span>Nota</span><span>Nome</span><span>Durata</span><span class="barcol">Su 4 battiti</span><span>Pausa</span></div>'
    + T.DURATIONS.map((d) => `<div class="durrow"><div class="fig" data-fig="${d.id}"></div><div class="nm"><b>${d.nameIt}</b><span>${d.nameEn}</span></div><div class="bt">${beatsTxt[d.beats]}</div><div class="dbarbox barcol"><div class="dbar" style="width:${d.beats / 4 * 100}%"></div></div><div class="fig" data-rest="${d.id}"></div></div>`).join('');
  try {
    box.querySelectorAll('[data-fig]').forEach((el) => figure(el, el.dataset.fig, false));
    box.querySelectorAll('[data-rest]').forEach((el) => figure(el, el.dataset.rest, true));
  } catch (e) {
    console.error('[TEORIA] disegno delle durate fallito', e);
    box.insertAdjacentHTML('beforeend', `<p>Non riesco a disegnare le figure (${e.message}). I nomi e le durate qui sopra restano validi.</p>`);
  }
}

function renderNames() {
  const pcs = [0, 2, 4, 5, 7, 9, 11], row = (cls, head, f) => `<tr class="${cls}"><th scope="row">${head}</th>${pcs.map((pc) => '<td>' + f(60 + pc) + '</td>').join('')}</tr>`;
  $('names').innerHTML = row('letters', 'Lettera', (m) => T.noteName(m).replace(/\d+$/, '')) + row('sil', 'Sillaba', (m) => T.noteNameIt(m).replace(/\d+$/, ''));
}
// Il menu «Spartito»: categorie e voci da SPARTITI (compresi gli importati, categoria «Miei»); selectName = lo spartito da tenere scelto (default: il primo).
function buildExerciseMenu(selectName) {
  const sel = $('exercise');
  sel.innerHTML = '';
  T.groupByCategory(SPARTITI).forEach((g) => {
    const og = document.createElement('optgroup');
    og.label = g.category;
    g.items.forEach((it) => og.appendChild(new Option(it.score.name, it.index)));
    sel.appendChild(og);
  });
  const i = SPARTITI.findIndex((x) => x.name === selectName);
  sel.value = String(i >= 0 ? i : 0);
}
T.KEYBOARD_SIZES.forEach((n) => $('keys').add(new Option(n + ' tasti', n)));
$('keys').value = '49';
$('keys').onchange = renderKeyboard;
$('guide').onchange = () => { $('kbfab').hidden = !$('guide').checked; if (!$('guide').checked) setKbFab(false); renderKeyboard(); };
document.querySelectorAll('details.sec').forEach((d) => d.addEventListener('toggle', () => { if (d.open) renderKeyboard(); }));
$('gototeoria').onclick = (e) => { e.preventDefault(); showTab('teoria'); showTopic('tastiera'); $('keyssec').open = true; };
$('exercise').onchange = () => { $('hands').value = SPARTITI[Number($('exercise').value)].hands || 'both'; loadExercise(); };
$('exercise').addEventListener('change', () => { $('scoremsg').textContent = ''; renderProgress(); renderWeak(); renderRuns(); });
['goalruns', 'goalpct', 'chartrange'].forEach((id) => $(id).addEventListener('change', () => renderProgress()));
['barmapview', 'barmapn'].forEach((id) => $(id).addEventListener('change', () => renderBarMap()));
// Il grafico è disegnato alla larghezza della sezione (testi sempre leggibili): si rifà se la finestra cambia o la sezione si apre.
let progTimer = 0;
let layoutTimer = 0;
addEventListener('resize', () => { clearTimeout(progTimer); progTimer = setTimeout(renderProgress, 150); clearTimeout(layoutTimer); layoutTimer = setTimeout(() => relayoutScore(), 300); });
$('progcard').addEventListener('toggle', () => { if ($('progcard').open) renderProgress(); });
$('metro').onchange = applyMetro;
$('mode').onchange = () => { reviewExit(); stop(); renderScore(); setStatus(idleStatus()); renderWeak(); };
$('hands').onchange = () => { reviewExit(); stop(); osmdPainted = []; renderScore(); setStatus(idleStatus()); renderProgress(); renderWeak(); renderRuns(); };
$('autostart').onchange = () => { if (!running) setStatus(idleStatus()); };
$('autorestart').onchange = () => { syncAutoRestart(); showAttempt(); };
$('autopct').oninput = () => showAttempt();
$('tol').oninput = () => { $('tolv').textContent = $('tol').value; };
$('hold').oninput = () => { $('holdv').textContent = $('hold').value; };
$('sitevol').oninput = () => { $('sitevolv').textContent = $('sitevol').value; if (siteBus) siteBus.gain.value = siteVolume(); };
//TODO: in modalità a tempo l'AudioContext parte solo dopo un gesto; con la sola pianola (nessun clic né tasto PC) `start` ora lo dice in pagina (dopo 1,5 s) invece di partire muto; non provato con la Q49 vera
addEventListener('pointerdown', () => ensureAudio(), { once: true });
addEventListener('keydown', () => ensureAudio(), { once: true });
// Se la prova è stata bloccata perché l'audio non aveva ancora avuto un gesto, il primo clic/tasto la fa ripartire (R e il pulsante Inizia hanno già il loro avvio).
function resumeBlocked(e) {
  if (!blockedStart || tab !== 'pratica' || (e.type === 'keydown' && (e.key === 'r' || e.key === 'R' || e.key === 'Escape')) || e.target.closest?.('#go, #stop, #listen, #importbtn, #importdlg, #importpanel')) return;
  ensureAudio();
  (blockedStart === 'listen' ? listen : start)();
}
addEventListener('pointerup', resumeBlocked);
addEventListener('keydown', resumeBlocked);
$('stop').onclick = $('hudstop').onclick = () => { reviewExit(); stop(); renderScore(); setStatus('Fermato. ' + idleStatus()); };
$('go').onclick = start;
$('listen').onclick = listen;
addEventListener('keydown', (e) => {
  if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || tab !== 'pratica' || /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) return;
  if (e.key === 'r' || e.key === 'R') start();
  else if (e.key === 'Escape' && running && $('importpanel').hidden) $('stop').click();
});
