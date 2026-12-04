# Pianotrainer

Pagina web unica: mostra uno spartito in chiave di violino, ascolta la pianola via Web MIDI e dice se la nota è giusta e, in modalità a tempo, se sei in anticipo o in ritardo rispetto al metronomo.

## Uso (sul PC fisso con la pianola collegata)

```
git clone <repo> pianotrainer && cd pianotrainer
python3 -m http.server 8000
```

Apri `http://localhost:8000` in Chromium o Chrome e consenti l'accesso ai dispositivi MIDI. (`localhost` serve: il browser blocca il MIDI su HTTP verso altri indirizzi.)

- **Aspetta**: il cursore blu avanza solo con la nota giusta.
- **A tempo**: 4 click di conta, poi suoni a tempo. Verde a tempo, arancione presto, viola tardi, rosso sbagliata o mancata. «Tolleranza» è la finestra considerata «a tempo»; «Calibrazione» sposta l'istante atteso se, con note giuste, risulti sempre in ritardo o in anticipo (latenza di audio e USB).
- Senza pianola: tastiera del PC `a w s e d f t g y h u j k` = Do4 … Do5.

## Aggiungere esercizi

In `index.html`, array `EXERCISES`: note `g4/q` (q semiminima, 8 croma, h minima, w semibreve, `.` puntata, `r` pausa), battute separate da `|`.

## Test

La logica (`trainer.js`) è pura: `node test.js` (sul mini PC senza node: `docker run --rm -v ~/pianotrainer:/app:ro -w /app node:22-alpine node test.js`).

`vendor/vexflow.js` è VexFlow 4.2.5 (MIT) scaricato da jsDelivr, per funzionare offline.
