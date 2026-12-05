// Suggerimenti al passaggio del mouse (al posto di quelli del browser): dove metterli e dopo quanto mostrarli.
// Parte di trainer.js (logica pura, nessun accesso a DOM, MIDI o audio): il disegno sta in js/view/suggerimenti.js.
(function (factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else { const P = (window.TrainerParts = window.TrainerParts || {}); P['suggerimenti'] = factory(); }
})(function () {
  'use strict';

  // Millisecondi prima del primo suggerimento (quello del browser aspetta circa un secondo); passando subito da un elemento a un altro (entro TIP_GRACE dalla chiusura del precedente) compare senza attesa.
  const TIP_DELAY = 140, TIP_GRACE = 450;
  // Pixel: distanza dall'elemento, margine dal bordo della finestra, minimo della freccia dall'angolo del suggerimento.
  const TIP_GAP = 10, TIP_EDGE = 8, TIP_ARROW_MIN = 14;

  // `anchor` è il rettangolo dell'elemento, `size` quello del suggerimento, `view` la finestra (tutti in px della finestra).
  // Sopra l'elemento se ci sta, altrimenti sotto, altrimenti dove c'è più spazio; centrato sull'elemento ma dentro la finestra; `arrowX` è dove punta la freccia, dentro il suggerimento.
  function tipPlace(anchor, size, view) {
    const above = anchor.top - TIP_GAP - size.h, below = anchor.bottom + TIP_GAP;
    const topFits = above >= TIP_EDGE, bottomFits = below + size.h <= view.h - TIP_EDGE;
    const top = topFits || (!bottomFits && anchor.top >= view.h - anchor.bottom);
    const cx = (anchor.left + anchor.right) / 2;
    const x = Math.max(TIP_EDGE, Math.min(cx - size.w / 2, view.w - size.w - TIP_EDGE));
    const arrowX = Math.max(TIP_ARROW_MIN, Math.min(cx - x, Math.max(TIP_ARROW_MIN, size.w - TIP_ARROW_MIN)));
    return { x, y: top ? above : below, side: top ? 'top' : 'bottom', arrowX };
  }

  // Dopo quanto mostrare il suggerimento: `hiddenAt` è l'istante in cui se n'è chiuso uno (null se mai).
  function tipDelay(hiddenAt, now) {
    return hiddenAt !== null && now - hiddenAt <= TIP_GRACE ? 0 : TIP_DELAY;
  }

  return {
    api: { tipPlace, tipDelay, TIP_DELAY, TIP_GRACE, TIP_GAP, TIP_EDGE, TIP_ARROW_MIN },
    shared: {},
  };
});
