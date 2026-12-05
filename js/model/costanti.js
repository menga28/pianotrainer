//TODO: divisione in file (2026-12-05) non riprovata in un browser vero (solo VM di node con oggetti finti, vedi docs/claude/struttura-codice.md); la separazione MVC è per cartella, non di dipendenze: le viste leggono lo stato globale (`session`, `targets`, `mode`, `ex`)
const T = window.Trainer;
const COLORS = { ok: '#00a040', early: '#ff8f00', late: '#8e24aa', missed: '#d50000', short: '#d50000', wrong: '#d50000', current: '#1e5eff', idle: '#000', off: '#9ca3af' };
// off = nota della mano che non stai suonando (non è un colore a tempo)

