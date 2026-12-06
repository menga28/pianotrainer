// Per aggiungere un esercizio basta una voce: note "g4/q" (q=semiminima, 8=croma, h=minima, w=semibreve, "." puntata, r=pausa), battute separate da |.
// Campo facoltativo hands ('right' | 'left'): le mani da suonare quando si sceglie lo spartito (default entrambe; vale solo per gli spartiti con due righi).
// Campo facoltativo bass: il rigo del basso (mano sinistra), stesse battute di score; un accordo è "c3+e3+g3/h" e va suonato con le tre note entro 80 ms.
const SPARTITI = [
  { name: 'Scala di C', category: 'Esercizi', xml: 'spartiti/scala-di-c.musicxml', timeSig: '2/4', beatsPerBar: 2, bpm: 60 },
  { name: 'Pentascala di Do, mano destra', category: 'Esercizi', xml: 'spartiti/pentascala-do-destra.musicxml', timeSig: '4/4', beatsPerBar: 4, bpm: 60 },
  { name: 'Pentascala di Do, mano sinistra', category: 'Esercizi', xml: 'spartiti/pentascala-do-sinistra.musicxml', timeSig: '4/4', beatsPerBar: 4, bpm: 60 },
  { name: 'Salti di terza in Do', category: 'Esercizi', xml: 'spartiti/terze-in-do.musicxml', timeSig: '4/4', beatsPerBar: 4, bpm: 60 },
  { name: 'Scala di Sol maggiore', category: 'Esercizi', xml: 'spartiti/scala-di-sol.musicxml', timeSig: '4/4', beatsPerBar: 4, bpm: 60 },
  { name: 'Scala di La minore armonica', category: 'Esercizi', xml: 'spartiti/scala-la-minore.musicxml', timeSig: '4/4', beatsPerBar: 4, bpm: 60 },
  { name: 'Arpeggio di Do maggiore', category: 'Esercizi', xml: 'spartiti/arpeggio-di-do.musicxml', timeSig: '4/4', beatsPerBar: 4, bpm: 60 },
  { name: 'Scala di Do, due ottave', category: 'Esercizi', xml: 'spartiti/scala-di-do-due-ottave.musicxml', timeSig: '4/4', beatsPerBar: 4, bpm: 60 },
  //TODO: i bpm di partenza sono scelti da me e non provati con la pianola vera; il Preludio ha la mano sinistra scritta in una sola voce (nell'originale Do e Mi sono due voci con note tenute); sugli spartiti con semicrome fitte (Hanon, Preludio, Invenzione) i nomi sotto le note si toccano a 1100px e a 390px sono minuscoli (leggibili ma stretti), vedi docs/claude/esercizi.md
  { name: 'Hanon n. 1 (prime battute)', category: 'Esercizi', xml: 'spartiti/hanon-1.musicxml', timeSig: '4/4', beatsPerBar: 4, bpm: 50 },
  { name: 'Fra Martino (Frère Jacques)', category: 'Principiante', xml: 'spartiti/fra-martino.musicxml', timeSig: '4/4', beatsPerBar: 4, bpm: 80 },
  { name: 'Twinkle Twinkle Little Star', category: 'Principiante', xml: 'spartiti/twinkle-twinkle.musicxml', timeSig: '4/4', beatsPerBar: 4, bpm: 80 },
  { name: 'Au clair de la lune', category: 'Principiante', xml: 'spartiti/au-clair-de-la-lune.musicxml', timeSig: '4/4', beatsPerBar: 4, bpm: 80 },
  { name: 'Inno alla gioia (Beethoven)', category: 'Principiante', xml: 'spartiti/inno-alla-gioia.musicxml', timeSig: '4/4', beatsPerBar: 4, bpm: 80 },
  //TODO: Dinah è scritta come stampata (16 battute: A, B, B), con «Fine» (fine battuta 8) e «D.C. al Fine» (fine battuta 16) solo scritti: il giro dopo il D.C. (battute 1-8) non si suona né si valuta (vedi stepsFromOsmd), e senza sillabe; gli accordi a mano sinistra (notazione Hoffman) V7 = F#3 C4 D4 e I = G3 B3 D4 (suonati dall'utente sulla Q49, MIDI 54/60/62 e 55/59/62, 2026-12-06; la pagina scrive «G» sopra la I), la prova di Dinah con la pianola è ancora da fare; il V7 non ha la sigla automatica (non è nel catalogo accordi) e nelle battute 4 e 12 i nomi dei due accordi sotto il basso sono impilati su tre righe; parte con la sola mano destra (hands)
  { name: 'Dinah', category: 'Principiante', xml: 'spartiti/dinah.musicxml', timeSig: '2/4', beatsPerBar: 2, bpm: 60, hands: 'right' },
  //TODO: l'accordo del basso è C3 E3 G3 = MIDI 48/52/55 (notazione scientifica, come il resto); se la lezione usa la convenzione Yamaha (C3 = Do centrale) sarebbe C4 E4 G4: da chiarire con la lezione e provare con la Q49
  { name: 'Mouse in the House (con accordi)', category: 'Principiante', xml: 'spartiti/dalla-foto.musicxml', timeSig: '2/4', beatsPerBar: 2, bpm: 60 },
  { name: 'Canone di Pachelbel (semplificato)', category: 'Intermedio', xml: 'spartiti/canone-di-pachelbel.musicxml', timeSig: '4/4', beatsPerBar: 4, bpm: 60 },
  //TODO: Greensleeves (6/8) e Per Elisa (3/8 scritto in 3/4) sono contati in quarti: la pagina vuole un numero intero di battiti per battuta (beatsPerBar), quindi il 6/8 ha 3 click a battuta (non 2 col dotted) e la battuta d'attacco è scritta con pause; da decidere se supportare battiti puntati e anacrusi
  { name: 'Greensleeves', category: 'Intermedio', xml: 'spartiti/greensleeves.musicxml', timeSig: '6/8', beatsPerBar: 3, bpm: 80 },
  { name: 'Minuetto in Sol (Petzold, prima parte)', category: 'Intermedio', xml: 'spartiti/minuetto-in-sol.musicxml', timeSig: '3/4', beatsPerBar: 3, bpm: 80 },
  { name: 'Per Elisa (tema, in 3/4)', category: 'Intermedio', xml: 'spartiti/fur-elise-tema.musicxml', timeSig: '3/4', beatsPerBar: 3, bpm: 60 },
  { name: 'Gymnopédie n. 1 (tema)', category: 'Avanzato', xml: 'spartiti/gymnopedie-1-tema.musicxml', timeSig: '3/4', beatsPerBar: 3, bpm: 60 },
  { name: 'Preludio in Do BWV 846 (battute 1-8)', category: 'Avanzato', xml: 'spartiti/preludio-bwv846.musicxml', timeSig: '4/4', beatsPerBar: 4, bpm: 50 },
  { name: 'Invenzione n. 1 BWV 772 (battute 1-8)', category: 'Avanzato', xml: 'spartiti/invenzione-1-bwv772.musicxml', timeSig: '4/4', beatsPerBar: 4, bpm: 50 },
];

