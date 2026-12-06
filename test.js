// Esegui con: node test.js   (sul mini PC: docker run --rm -v ~/pianotrainer:/app -w /app node:22-alpine node test.js)
// I test stanno in test/, un file per area di trainer/ (stesso nome); test/ausili.js ha i dati comuni.
for (const f of ['note', 'accordi', 'sessioni', 'trasporto', 'tastiera', 'spartiti', 'progressi', 'impostazioni', 'riproduzione', 'informazioni', 'teoria', 'suggerimenti', 'lettura', 'ritmo', 'quiz']) require('./test/' + f + '.test.js');

console.log('tutti i test passati');
