// Catalogo dei tipi di accordo (intervalli, formule, colore) e dei rivolti.
// Parte di trainer.js (logica pura, nessun accesso a DOM, MIDI o audio): legge i nomi delle parti da cui dipende e ne espone altri in `api` (pubblici, tutti in T) e `shared` (solo per le altre parti).
(function (factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else { const P = (window.TrainerParts = window.TrainerParts || {}); P['tipi-accordo'] = factory(); }
})(function () {
  'use strict';

  // Tipi di accordo riconosciuti, in stato fondamentale: intervalli in semitoni dalla tonica (la nota più grave, anche oltre l'ottava per la nona), suffisso della sigla,
  // formula in gradi (degrees, in ordine: deve dare gli stessi semitoni di intervals) e nota di colore (come suona). L'ORDINE conta: è la priorità del riconoscimento dei rivolti ambigui (vedi chordAnalyze).
  const CHORD_TYPES = [
    { id: 'maj', suffix: '', nameIt: 'maggiore', intervals: [0, 4, 7], degrees: '1 3 5', color: 'Stabile e luminoso: è l\'accordo «di casa», allegro e risolto.' },
    { id: 'min', suffix: 'm', nameIt: 'minore', intervals: [0, 3, 7], degrees: '1 b3 5', color: 'Stabile ma più scuro e malinconico: la terza più bassa cambia il carattere.' },
    { id: 'dim', suffix: 'dim', nameIt: 'diminuito', intervals: [0, 3, 6], degrees: '1 b3 b5', color: 'Teso e instabile, vuole risolvere: due terze minori impilate.' },
    { id: 'aug', suffix: 'aug', nameIt: 'aumentato', intervals: [0, 4, 8], degrees: '1 3 #5', color: 'Sospeso e sognante, senza una direzione: due terze maggiori impilate. Si scrive anche C+.' },
    { id: 'sus2', suffix: 'sus2', nameIt: 'sospeso 2', intervals: [0, 2, 7], degrees: '1 2 5', color: 'Aperto e leggero: la seconda prende il posto della terza, quindi non è né maggiore né minore.' },
    { id: 'sus4', suffix: 'sus4', nameIt: 'sospeso 4', intervals: [0, 5, 7], degrees: '1 4 5', color: 'In attesa: la quarta spinge a tornare sulla terza (sus = sospeso).' },
    { id: '7', suffix: '7', nameIt: 'di settima (dominante)', intervals: [0, 4, 7, 10], degrees: '1 3 5 b7', color: 'Tensione che chiede di risolvere: è l\'accordo del blues e del rock\'n\'roll.' },
    { id: 'maj7', suffix: 'maj7', nameIt: 'settima maggiore', intervals: [0, 4, 7, 11], degrees: '1 3 5 7', color: 'Morbido, elegante e un po\' jazz: stabile, con la settima che brilla sopra.' },
    { id: 'm7', suffix: 'm7', nameIt: 'minore con settima', intervals: [0, 3, 7, 10], degrees: '1 b3 5 b7', color: 'Minore dolce e rilassato, più morbido del semplice minore.' },
    { id: 'm7b5', suffix: 'm7b5', nameIt: 'semidiminuito', intervals: [0, 3, 6, 10], degrees: '1 b3 b5 b7', color: 'Cupo e inquieto, ma meno del diminuito: nel jazz porta verso un accordo minore (si scrive anche ø).' },
    { id: 'dim7', suffix: 'dim7', nameIt: 'diminuito di settima', intervals: [0, 3, 6, 9], degrees: '1 b3 b5 bb7', color: 'Il più teso: quattro note a distanza di terza minore, come in un film del terrore. Simmetrico: ogni rivolto è un altro dim7.' },
    { id: '6', suffix: '6', nameIt: 'maggiore con sesta', intervals: [0, 4, 7, 9], degrees: '1 3 5 6', color: 'Maggiore caldo e rilassato, di chiusura: la sesta aggiunge dolcezza senza tensione.' },
    { id: 'm6', suffix: 'm6', nameIt: 'minore con sesta', intervals: [0, 3, 7, 9], degrees: '1 b3 5 6', color: 'Minore con una luce dentro: un po\' misterioso, da colonna sonora.' },
    { id: '7sus4', suffix: '7sus4', nameIt: 'sospeso 4 con settima', intervals: [0, 5, 7, 10], degrees: '1 4 5 b7', color: 'Come il 7, ma senza la terza: aperto e fluttuante, con la tensione della settima.' },
    { id: 'add9', suffix: 'add9', nameIt: 'maggiore con nona aggiunta', intervals: [0, 4, 7, 14], degrees: '1 3 5 9', color: 'Brillante e moderno, tipico del pop: la nona (la seconda un\'ottava sopra) colora la triade senza la settima.' },
    { id: '9', suffix: '9', nameIt: 'di nona (dominante)', intervals: [0, 4, 7, 10, 14], degrees: '1 3 5 b7 9', color: 'Un 7 più ricco e grasso: groove di funk, soul e blues.' },
    { id: '6/9', suffix: '6/9', nameIt: 'sesta e nona', intervals: [0, 4, 7, 9, 14], degrees: '1 3 5 6 9', color: 'Maggiore pieno e disteso, senza tensione: finale tipico del jazz.' },
  ];

  const INVERSIONS_IT = ['stato fondamentale', 'primo rivolto', 'secondo rivolto', 'terzo rivolto'];
  const typeOf = (id) => CHORD_TYPES.find((c) => c.id === id);

  // Il rivolto più alto che si propone per un tipo: una nota in meno dell'accordo, al massimo 3; la nona (oltre l'ottava) non va mai al basso,
  // quindi add9 arriva al 2° rivolto; null se il tipo non esiste.
  function maxInversion(id) {
    const type = typeOf(id);
    return type ? Math.min(type.intervals.filter((v) => v < 12).length - 1, 3) : null;
  }

  return {
    api: { CHORD_TYPES, INVERSIONS_IT, maxInversion },
    shared: { typeOf },
  };
});
