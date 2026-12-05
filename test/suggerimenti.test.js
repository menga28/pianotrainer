// Test di trainer/suggerimenti.js (parte di trainer.js). Esegui tutto con: node test.js
const assert = require('assert');
const T = require('../trainer.js');

// --- dove sta il suggerimento: sopra l'elemento se c'è posto, altrimenti sotto; mai fuori dalla finestra
{
  const view = { w: 1000, h: 800 }, size = { w: 200, h: 40 };
  const anchor = { left: 400, top: 300, right: 500, bottom: 330 };
  const p = T.tipPlace(anchor, size, view);
  assert.strictEqual(p.side, 'top');
  assert.strictEqual(p.y, anchor.top - size.h - T.TIP_GAP);       // sopra, a distanza TIP_GAP
  assert.strictEqual(p.x, (anchor.left + anchor.right) / 2 - size.w / 2); // centrato sull'elemento
  assert.strictEqual(p.arrowX, size.w / 2);                        // freccia al centro

  // in alto non c'è posto: va sotto
  const hi = T.tipPlace({ left: 400, top: 10, right: 500, bottom: 40 }, size, view);
  assert.strictEqual(hi.side, 'bottom');
  assert.strictEqual(hi.y, 40 + T.TIP_GAP);

  // vicino al bordo destro: si sposta a sinistra ma la freccia resta sull'elemento
  const r = T.tipPlace({ left: 960, top: 300, right: 990, bottom: 330 }, size, view);
  assert.strictEqual(r.x, view.w - size.w - T.TIP_EDGE);
  assert.strictEqual(r.arrowX, 975 - r.x);
  // vicino al bordo sinistro
  const l = T.tipPlace({ left: 0, top: 300, right: 20, bottom: 330 }, size, view);
  assert.strictEqual(l.x, T.TIP_EDGE);
  assert.strictEqual(l.arrowX, 10 - T.TIP_EDGE > T.TIP_ARROW_MIN ? 10 - T.TIP_EDGE : T.TIP_ARROW_MIN);

  // la freccia non esce mai dagli angoli arrotondati
  for (const left of [0, 3, 500, 990, 999]) {
    const q = T.tipPlace({ left, top: 300, right: left + 1, bottom: 330 }, size, view);
    assert.ok(q.arrowX >= T.TIP_ARROW_MIN && q.arrowX <= size.w - T.TIP_ARROW_MIN, `freccia fuori a left=${left}`);
    assert.ok(q.x >= T.TIP_EDGE && q.x + size.w <= view.w - T.TIP_EDGE, `fuori finestra a left=${left}`);
  }
  // suggerimento più largo della finestra: resta a sinistra, senza numeri negativi o NaN
  const wide = T.tipPlace(anchor, { w: 2000, h: 40 }, view);
  assert.strictEqual(wide.x, T.TIP_EDGE);
  assert.ok(Number.isFinite(wide.arrowX));
  // né sopra né sotto c'è posto: va dove ce n'è di più
  const tight = T.tipPlace({ left: 400, top: 20, right: 500, bottom: 60 }, { w: 200, h: 100 }, { w: 1000, h: 120 });
  assert.strictEqual(tight.side, 'bottom');
}

// --- ritardo: la prima volta si aspetta poco, passando da un elemento all'altro subito
{
  assert.strictEqual(T.tipDelay(null, 1000), T.TIP_DELAY);        // mai mostrato
  assert.strictEqual(T.tipDelay(900, 1000), 0);                   // chiuso 100 ms fa: subito
  assert.strictEqual(T.tipDelay(1000 - T.TIP_GRACE, 1000), 0);    // ai limiti della tolleranza
  assert.strictEqual(T.tipDelay(1000 - T.TIP_GRACE - 1, 1000), T.TIP_DELAY);
  assert.ok(T.TIP_DELAY > 0 && T.TIP_DELAY < 300, 'il ritardo deve essere breve (il nativo è ~1 s)');
}
