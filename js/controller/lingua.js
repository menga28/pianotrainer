// ---------- Lingua
// Un solo elemento per ora (italiano): per aggiungere una lingua basta una voce in LANGS (codice BCP 47, nome nella lingua stessa, bandiera SVG).
//TODO: traduzione non fatta: tutti i testi (pagina, Guida, Teoria, messaggi) sono in italiano nel codice; per più lingue servono un dizionario per codice, `data-i18n` o una funzione `tr()`, la lingua in `sanitizeSettings`/`saveSettings` e i nomi delle note (sillabe) per lingua
const FLAG_IT = '<svg viewBox="0 0 3 2" aria-hidden="true"><rect width="1" height="2" fill="#009246"/><rect x="1" width="1" height="2" fill="#fff"/><rect x="2" width="1" height="2" fill="#ce2b37"/></svg>';
const LANGS = [{ code: 'it', name: 'Italiano', flag: FLAG_IT }];
let lang = LANGS[0].code;
function setLang(code) {
  const l = LANGS.find((x) => x.code === code) || LANGS[0];
  lang = l.code;
  document.documentElement.lang = l.code;
  $('langbtn').innerHTML = l.flag;
  $('langbtn').setAttribute('aria-label', 'Lingua: ' + l.name);
  $('langbtn').title = 'Lingua: ' + l.name;
  $('langmenu').innerHTML = LANGS.map((x) => `<button type="button" class="langitem" role="menuitemradio" aria-checked="${x.code === lang}" data-lang="${x.code}">${x.flag}<span>${x.name}</span></button>`).join('');
}
function langMenu(open) {
  $('langmenu').hidden = !open;
  $('langbtn').setAttribute('aria-expanded', String(open));
  if (open) $('langmenu').querySelector('[aria-checked=true]')?.focus();
}
$('langbtn').onclick = () => langMenu($('langmenu').hidden);
$('langmenu').addEventListener('click', (e) => {
  const b = e.target.closest('.langitem');
  if (b) { setLang(b.dataset.lang); langMenu(false); $('langbtn').focus(); }
});
$('langmenu').addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); langMenu(false); $('langbtn').focus(); } });
document.addEventListener('click', (e) => { if (!$('langmenu').hidden && !e.target.closest('.lang')) langMenu(false); });
setLang(lang);

