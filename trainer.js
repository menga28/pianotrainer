// Logica pura di Pianotrainer: nessun accesso a DOM, MIDI o audio, così si prova con node.
// Il codice sta nelle parti di trainer/ (una per area, ognuna dichiara da cosa dipende); qui si raccolgono i nomi pubblici in un solo oggetto (T). L'elenco è in ordine di caricamento: ogni parte viene dopo quelle da cui dipende. In node si caricano con require, nella pagina con i tag <script> di index.html (stesso ordine).
(function (root) {
  'use strict';
  const PARTS = ["note", "riproduzione", "tipi-accordo", "teoria", "accordi", "sessioni", "trasporto", "tastiera", "spartiti", "lettura", "progressi", "impostazioni", "informazioni", "suggerimenti", "ritmo", "quiz"];
  const api = Object.assign({}, ...PARTS.map((p) => (typeof module !== 'undefined' && module.exports ? require('./trainer/' + p + '.js') : root.TrainerParts[p]).api));
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Trainer = api;
})(typeof window !== 'undefined' ? window : globalThis);
