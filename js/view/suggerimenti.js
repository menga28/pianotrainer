// ---------- Suggerimenti al passaggio del mouse (o con la tastiera): nostri, al posto di quelli del browser
// Come funziona: si leggono gli attributi `title` (e gli elementi <title> dentro gli SVG, come i riquadri dei punti deboli) di ciò che sta sotto il mouse; per non far comparire anche quello del browser lo si toglie finché il mouse resta lì e lo si rimette all'uscita. Dove e dopo quanto: T.tipPlace e T.tipDelay (provati con node). Solo con un puntatore che passa sopra gli elementi (non sul tocco).
//TODO: non provato in un browser; un pulsante `disabled` (es. «+» di Importa quando il server non risponde) può non ricevere gli eventi del mouse e allora non mostra nulla; sul telefono non c'è passaggio del mouse, quindi nessun suggerimento
(function () {
  const tip = document.createElement('div');
  tip.id = 'tip'; tip.setAttribute('role', 'tooltip'); tip.hidden = true;
  const body = document.createElement('span'), arrow = document.createElement('span');
  arrow.className = 'tiparrow';
  tip.append(body, arrow);
  document.body.appendChild(tip);

  let cur = null, timer = 0, hideTimer = 0, hiddenAt = null;
  const stash = new WeakMap(); // elemento -> { text, attr | node }: il suggerimento tolto al browser, da rimettere

  // Il suggerimento dell'elemento (o del suo antenato più vicino che ne ha uno).
  function find(start) {
    for (let el = start; el && el.nodeType === 1 && el !== document.body; el = el.parentNode) {
      const t = el.getAttribute('title');
      if (t && t.trim()) return { el, text: t.trim(), node: null };
      for (const c of el.children) if (c.localName === 'title' && c.textContent.trim()) return { el, text: c.textContent.trim(), node: c };
    }
    return null;
  }
  function take(f) {
    if (f.node) { stash.set(f.el, { text: f.text, node: f.node }); f.el.removeChild(f.node); }
    else { stash.set(f.el, { text: f.text, attr: true }); f.el.removeAttribute('title'); }
  }
  function giveBack(el) {
    const s = stash.get(el);
    if (!s) return;
    stash.delete(el);
    if (s.node) el.insertBefore(s.node, el.firstChild);
    else if (!el.hasAttribute('title')) el.setAttribute('title', s.text); // se nel frattempo il codice ne ha messo uno nuovo, vale quello
  }

  function show(el, text) {
    if (!el.isConnected) { drop(); return; }
    clearTimeout(hideTimer);
    body.textContent = text;
    tip.hidden = false;
    const r = el.getBoundingClientRect(), p = T.tipPlace(r, { w: tip.offsetWidth, h: tip.offsetHeight }, { w: document.documentElement.clientWidth, h: innerHeight });
    tip.style.left = p.x + 'px'; tip.style.top = p.y + 'px';
    tip.style.setProperty('--ax', p.arrowX + 'px');
    tip.dataset.side = p.side;
    requestAnimationFrame(() => tip.classList.add('on'));
  }
  function hideTip() {
    clearTimeout(timer);
    if (tip.hidden) return;
    tip.classList.remove('on');
    hiddenAt = performance.now();
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => { if (!tip.classList.contains('on')) tip.hidden = true; }, 140);
  }
  // Smette di seguire l'elemento corrente: rimette il suo suggerimento al browser e chiude il nostro.
  function drop() {
    if (cur) giveBack(cur);
    cur = null;
    hideTip();
  }
  function enter(start) {
    if (cur && cur.contains(start)) return; // ancora sullo stesso elemento (o dentro)
    const f = find(start);
    if (!f) { if (cur && !cur.contains(start)) drop(); return; }
    if (f.el === cur) return;
    if (cur) giveBack(cur);
    cur = f.el;
    take(f);
    clearTimeout(timer);
    const d = T.tipDelay(tip.hidden ? hiddenAt : null, performance.now());
    // Già aperto su un altro elemento: passa all'altro subito, senza richiudersi.
    timer = setTimeout(() => show(f.el, f.text), tip.hidden ? d : 0);
  }

  document.addEventListener('mouseover', (e) => {
    if (!matchMedia('(hover: hover)').matches) return;
    enter(e.target);
  });
  document.addEventListener('mouseout', (e) => {
    if (cur && !(e.relatedTarget && cur.contains(e.relatedTarget))) drop();
  });
  document.addEventListener('focusin', (e) => { if (e.target.matches && e.target.matches(':focus-visible')) enter(e.target); });
  document.addEventListener('focusout', () => drop());
  document.addEventListener('mousedown', () => drop(), true);
  document.addEventListener('scroll', () => drop(), true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') drop(); }, true);
  addEventListener('blur', () => drop());
})();
