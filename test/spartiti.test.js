// Test di trainer/spartiti.js (parte di trainer.js). Esegui tutto con: node test.js
const assert = require('assert');
const T = require('../trainer.js');
const { mk } = require('./ausili.js');

// --- spartiti per categoria
{
  assert.deepStrictEqual(T.SCORE_CATEGORIES, ['Esercizi', 'Principiante', 'Intermedio', 'Avanzato', 'Miei']);
  const list = [
    { name: 'a', category: 'Avanzato' }, { name: 'b', category: 'Esercizi' },
    { name: 'c', category: 'Principiante' }, { name: 'd', category: 'Esercizi' },
  ];
  const g = T.groupByCategory(list);
  // ordine delle categorie fisso (dal più semplice), vuote omesse; dentro la categoria resta l'ordine della lista
  assert.deepStrictEqual(g.map((x) => x.category), ['Esercizi', 'Principiante', 'Avanzato']);
  assert.deepStrictEqual(g[0].items.map((x) => x.score.name), ['b', 'd']);
  // index = posizione nella lista originale, per ritrovare lo spartito dalla scelta
  g.forEach((grp) => grp.items.forEach((it) => assert.strictEqual(list[it.index], it.score)));
  assert.deepStrictEqual(T.groupByCategory([]), []);
  // una categoria sbagliata (refuso) o mancante è un errore, non uno spartito che sparisce
  assert.throws(() => T.groupByCategory([{ name: 'x', category: 'Principante' }]), /Principante/);
  assert.throws(() => T.groupByCategory([{ name: 'y' }]), /y/);
}

// --- una sola lettura dello spartito: OSMD segue D.C./ritornelli e rilegge le battute già suonate, i passi si tengono fino al primo salto indietro
{
  assert.strictEqual(T.firstPassLength([0, 0, 1, 1, 2, 3]), 6, 'senza salti: tutti');
  assert.strictEqual(T.firstPassLength([0, 0, 1, 2, 3, 0, 0, 1]), 5, 'D.C.: si ferma quando torna alla battuta 0');
  assert.strictEqual(T.firstPassLength([0, 1, 2, 3, 2, 3, 4]), 4, 'ritornello a metà: si ferma al primo ritorno indietro');
  assert.strictEqual(T.firstPassLength([]), 0);
  assert.strictEqual(T.firstPassLength([5]), 1);
}

// --- file in spartiti/ e voci di SPARTITI (js/model/catalogo.js): battute complete, tempo coerente con la voce, una voce per rigo, categorie popolate
{
  const fs = require('fs'), path = require('path');
  // Gli stessi criteri servono all'import di uno spartito nella pagina (T.checkMusicXml); per i file in spartiti/ si chiede in più la barra finale.
  function xmlProblems(xml) {
    const r = T.checkMusicXml(xml), out = r.problems.slice();
    if (!out.length && !r.info.finalBar) out.push('manca la barra finale light-heavy sull\'ultima battuta');
    return out;
  }
  const readXml = (xml) => T.checkMusicXml(xml).info;

  // il controllo stesso: battute lunghe o corte, più voci su un rigo, barra finale mancante
  const mk = (bars, extra = '') => `<score-partwise><part id="P1">${bars.map((b, i) => `<measure number="${i + 1}">${i ? '' : '<attributes><divisions>2</divisions><time><beats>3</beats><beat-type>4</beat-type></time></attributes>'}${b}${i === bars.length - 1 ? extra : ''}</measure>`).join('')}</part></score-partwise>`;
  const nt = (d, v = 1, chord = false) => `<note>${chord ? '<chord/>' : ''}<pitch><step>C</step><octave>4</octave></pitch><duration>${d}</duration><voice>${v}</voice></note>`;
  const fin = '<barline location="right"><bar-style>light-heavy</bar-style></barline>';
  assert.deepStrictEqual(xmlProblems(mk([nt(2) + nt(2) + nt(2), nt(6, 1) + nt(6, 1, true)], fin)), []);
  assert.match(xmlProblems(mk([nt(2) + nt(2) + nt(2), nt(2) + nt(2)], fin)).join(), /battuta 2.*dura 2 invece di 3 quarti/);
  assert.deepStrictEqual(xmlProblems(mk([nt(6) + '<backup><duration>6</duration></backup>' + nt(6, 2)], fin)), [], 'due voci complete');
  assert.match(xmlProblems(mk([nt(6)])).join(), /barra finale/);

  const html = fs.readFileSync(path.join(__dirname, '..', 'js', 'model', 'catalogo.js'), 'utf8'); // contiene const SPARTITI
  const src = html.match(/const SPARTITI = (\[[\s\S]*?\n\]);/);
  assert.ok(src, 'SPARTITI non trovato in js/model/catalogo.js');
  const spartiti = new Function('return ' + src[1])();
  assert.strictEqual(new Set(spartiti.map((s) => s.name)).size, spartiti.length, 'nomi di spartiti doppi');
  T.groupByCategory(spartiti);

  // ogni categoria ha almeno 3 spartiti (esclusa «Miei»: si riempie con gli spartiti importati, che non sono nella repo)
  T.SCORE_CATEGORIES.filter((c) => c !== 'Miei').forEach((c) => assert.ok(spartiti.filter((s) => s.category === c).length >= 3, `categoria ${c}: meno di 3 spartiti`));

  const used = new Set();
  spartiti.filter((s) => s.xml).forEach((s) => {
    assert.ok(s.xml.startsWith('spartiti/') && s.xml.endsWith('.musicxml'), `${s.name}: percorso ${s.xml}`);
    assert.ok(!used.has(s.xml), `${s.name}: file già usato da un altro spartito`);
    used.add(s.xml);
    const xml = fs.readFileSync(path.join(__dirname, '..', s.xml), 'utf8'), r = readXml(xml);
    assert.deepStrictEqual(xmlProblems(xml), [], `${s.name} (${s.xml})`);
    assert.strictEqual(s.timeSig, `${r.beats}/${r.beatType}`, `${s.name}: tempo in chiave diverso dal file`);
    const bpb = r.beatsPerBar;
    assert.ok(Number.isInteger(bpb) && bpb >= 1 && bpb <= 16, `${s.name}: battuta di ${bpb} quarti, la pagina vuole un numero intero di battiti`);
    assert.strictEqual(s.beatsPerBar, bpb, `${s.name}: beatsPerBar diverso dal file`);
    assert.ok(Number.isInteger(s.bpm) && s.bpm >= 20 && s.bpm <= 240, `${s.name}: bpm ${s.bpm}`);
  });
  // nessun file in spartiti/ senza voce in SPARTITI
  fs.readdirSync(path.join(__dirname, '..', 'spartiti')).filter((f) => f.endsWith('.musicxml')).forEach((f) => assert.ok(used.has('spartiti/' + f), `spartiti/${f} non è in SPARTITI`));
}

// --- importa spartito: controllo di un MusicXML (stessi criteri dei file in spartiti/), DOCTYPE, nomi, BPM, zip .mxl
{
  const zlib = require('zlib');
  const bar = (n, body) => `<measure number="${n}">${body}</measure>`;
  const attrs = (extra = '') => `<attributes><divisions>2</divisions><key><fifths>0</fifths></key><time><beats>3</beats><beat-type>4</beat-type></time>${extra}</attributes>`;
  const note = (d, o = {}) => `<note>${o.chord ? '<chord/>' : ''}${o.grace ? '<grace/>' : ''}${o.rest ? '<rest/>' : `<pitch><step>${o.step || 'C'}</step>${o.alter ? `<alter>${o.alter}</alter>` : ''}<octave>${o.oct || 4}</octave></pitch>`}${o.grace ? '' : `<duration>${d}</duration>`}${o.voice ? `<voice>${o.voice}</voice>` : ''}${o.staff ? `<staff>${o.staff}</staff>` : ''}</note>`;
  const full = (n, pre = '') => bar(n, pre + note(2) + note(2) + note(2));
  const doc = (parts, head = '') => `<?xml version="1.0" encoding="UTF-8"?><score-partwise version="3.1">${head}${parts}</score-partwise>`;
  const part = (id, bars) => `<part id="${id}">${bars}</part>`;
  const fin = '<barline location="right"><bar-style>light-heavy</bar-style></barline>';
  const back = '<backup><duration>6</duration></backup>';
  const title = '<movement-title>Mia &amp; tua</movement-title>';
  const good = doc(part('P1', full(1, attrs()) + full(2) + bar(3, note(2) + note(2) + note(2) + fin)), title + '<part-list><score-part id="P1"/></part-list>');
  const probs = (x) => T.checkMusicXml(x).problems.join(' | ');
  const one = (body) => doc(part('P1', body));

  // un file buono: nessun problema e i dati per il riepilogo
  const r = T.checkMusicXml(good);
  assert.deepStrictEqual(r.problems, []);
  assert.deepStrictEqual({ ...r.info }, { title: 'Mia & tua', bars: 3, beats: 3, beatType: 4, beatsPerBar: 3, staves: 1, notes: 9, tempo: null, finalBar: true });
  assert.strictEqual(T.checkMusicXml(good.replace('<part id', '<direction><sound tempo="72.4"/></direction><part id')).info.tempo, 72, 'tempo di <sound tempo>, arrotondato');
  assert.strictEqual(T.checkMusicXml(good.replace(title, '<work><work-title>Sonatina</work-title></work>')).info.title, 'Sonatina');
  assert.strictEqual(T.checkMusicXml(good.replace(title, '')).info.title, null);
  assert.strictEqual(T.checkMusicXml(good.replace(title, '<movement-title>A &#233; &lt;b&gt;</movement-title>')).info.title, 'A é <b>', 'entità XML nel titolo');
  assert.deepStrictEqual(T.checkMusicXml(good.replace('<part-list>', '<!-- <part id="X"> <repeat/> --><part-list>')).problems, [], 'i commenti non contano');

  // non è MusicXML o non è del tipo supportato
  assert.match(probs('<html></html>'), /MusicXML/);
  assert.match(probs(''), /MusicXML/);
  assert.match(probs('<score-timewise><part id="P1"/></score-timewise>'), /score-timewise/);
  assert.match(probs(doc('')), /nessuna battuta/);
  // battute incomplete (anche l'anacrusi) e numerazione
  assert.match(probs(one(full(1, attrs()) + bar(2, note(2) + note(2)))), /battuta 2.*dura 2 invece di 3 quarti/);
  assert.match(probs(one(bar(1, attrs() + note(2)))), /battuta 1.*dura 1 invece di 3 quarti.*anacrusi/);
  assert.match(probs(one(bar(0, attrs() + note(6)))), /battuta 1: numero «0»/);
  assert.match(probs(one(bar('X1', attrs() + note(6)))), /battuta 1: numero «X1»/);
  assert.match(probs(one(bar(1, attrs()))), /vuota/);
  // più strumenti, più righi, più voci
  assert.match(probs(doc(part('P1', bar(1, attrs() + note(6))) + part('P2', bar(1, attrs() + note(6))))), /più strumenti \(2 parti\)/);
  assert.match(probs(one(bar(1, attrs('<staves>3</staves>') + note(6, { staff: 1 }) + back + note(6, { staff: 2 }) + back + note(6, { staff: 3 })))), /più di due righi/);
  assert.deepStrictEqual(T.checkMusicXml(one(bar(1, attrs('<staves>2</staves>') + note(6, { staff: 1 }) + back + note(6, { staff: 2 }) + fin))).problems, [], 'due righi, una voce ciascuno');
  assert.strictEqual(T.checkMusicXml(one(bar(1, attrs('<staves>2</staves>') + note(6, { staff: 1 }) + back + note(6, { staff: 2 })))).info.staves, 2);
  // più voci sullo stesso rigo: vanno bene se ognuna riempie la battuta
  assert.deepStrictEqual(T.checkMusicXml(one(bar(1, attrs() + note(6, { voice: 1 }) + back + note(2, { voice: 2, step: 'E' }) + note(4, { voice: 2, step: 'G' })))).problems, [], 'due voci complete sullo stesso rigo');
  assert.strictEqual(T.checkMusicXml(one(bar(1, attrs() + note(6, { voice: 1 }) + back + note(2, { voice: 2 }) + note(4, { voice: 2 })))).info.notes, 3, 'le note di tutte le voci contano');
  assert.match(probs(one(bar(1, attrs() + note(6, { voice: 1 }) + back + note(2, { voice: 2 })))), /battuta 1 \(rigo 1\): dura 1 invece di 3 quarti/, 'una voce incompleta resta un problema');
  // tempo: cambia durante il brano, non intero, non riconosciuto, mancante
  assert.match(probs(one(full(1, attrs()) + bar(2, '<attributes><time><beats>4</beats><beat-type>4</beat-type></time></attributes>' + note(8)))), /tempo in chiave cambia/);
  assert.match(probs(one(bar(1, attrs().replace('<beats>3</beats><beat-type>4', '<beats>5</beats><beat-type>8') + note(5)))), /battuta di 2\.5 quarti/);
  assert.match(probs(one(bar(1, attrs().replace('<beats>3</beats>', '<beats>3+2</beats>') + note(6)))), /tempo in chiave non riconosciuto/);
  assert.match(probs(one(bar(1, note(6)))), /manca il tempo in chiave/);
  assert.match(probs(one(bar(1, '<attributes><time><beats>3</beats><beat-type>4</beat-type></time></attributes>' + note(6)))), /divisions/);
  // il 6/8 si conta in quarti (3 per battuta), come Greensleeves
  assert.strictEqual(T.checkMusicXml(one(bar(1, attrs().replace('<beats>3</beats><beat-type>4', '<beats>6</beats><beat-type>8') + note(6)))).info.beatsPerBar, 3);
  // divisions può cambiare tra battute senza rendere incomplete le battute
  assert.deepStrictEqual(T.checkMusicXml(one(full(1, attrs()) + bar(2, '<attributes><divisions>4</divisions></attributes>' + note(4) + note(4) + note(4)))).problems, []);
  // elementi non supportati
  // le note di abbellimento (acciaccature, appoggiature) non si suonano: si ignorano, non allungano la battuta e non contano come note
  assert.deepStrictEqual(T.checkMusicXml(one(bar(1, attrs() + note(0, { grace: true }) + note(6)))).problems, [], 'abbellimento ignorato');
  assert.strictEqual(T.checkMusicXml(one(bar(1, attrs() + note(0, { grace: true }) + note(6)))).info.notes, 1);
  assert.deepStrictEqual(T.checkMusicXml(one(bar(1, attrs() + note(0, { grace: true, oct: 9 }) + note(6)))).problems, [], 'anche fuori estensione: non si suona');
  assert.match(probs(one(bar(1, attrs() + note(6) + '<barline location="right"><repeat direction="backward"/></barline>'))), /ritornell/i);
  assert.match(probs(one(bar(1, attrs() + '<note><unpitched><display-step>E</display-step><display-octave>4</display-octave></unpitched><duration>6</duration></note>'))), /senza altezza/);
  assert.match(probs(one(bar(1, attrs() + note(6, { oct: 9 })))), /battuta 1: nota fuori dal pianoforte/);
  assert.match(probs(one(bar(1, attrs() + note(2, { rest: true }) + note(4, { rest: true })))), /nessuna nota da suonare/);
  // un accordo non allunga la battuta; l'alterazione decimale è accettata
  assert.deepStrictEqual(T.checkMusicXml(one(bar(1, attrs() + note(6) + note(6, { chord: true, step: 'E', alter: '1.0' })))).problems, []);
  assert.deepStrictEqual(T.checkMusicXml(one(bar(1, attrs().replace('<divisions>2', '<divisions>6') + note(6) + note(4) + note(4) + note(4)))).problems, [], 'terzina di crome (durate in divisioni)');

  // anacrusi: padPickup riempie con pause la prima battuta incompleta (e l'ultima, se la completa), così il resto della pagina vede battute intere
  {
    const pickDoc = (first, last) => one(bar(0, attrs() + first) + full(1) + bar(2, last));
    const pk = T.padPickup(pickDoc(note(2), note(2) + note(2)));
    assert.strictEqual(pk.pickup, 1, 'la battuta iniziale dura 1 quarto');
    assert.deepStrictEqual(T.checkMusicXml(pk.xml).problems, [], 'dopo il riempimento il file è valido');
    assert.strictEqual(T.checkMusicXml(pk.xml).info.bars, 3);
    assert.strictEqual(T.checkMusicXml(pk.xml).info.notes, 1 + 3 + 2, 'le note sono le stesse, solo pause in più');
    const m = [...pk.xml.matchAll(/<measure\b[^>]*>([\s\S]*?)<\/measure>/g)];
    assert.deepStrictEqual([...pk.xml.matchAll(/<measure\s[^>]*number="([^"]*)"/g)].map((x) => x[1]), ['1', '2', '3'], 'battute rinumerate da 1');
    assert.ok(!/implicit/.test(pk.xml), 'niente più battuta implicita');
    assert.match(m[0][1], /<attributes>[\s\S]*<\/attributes><note><rest\/><duration>4<\/duration>[\s\S]*?<\/note><note>[\s\S]*<duration>2<\/duration>/, 'pausa iniziale di 2 quarti (4 divisioni) prima della nota');
    assert.match(m[2][1], /<duration>2<\/duration>[\s\S]*<\/note><note><rest\/><duration>2<\/duration>[^]*<\/note>$/, 'pausa finale di 1 quarto (2 divisioni)');
    // la durata totale è la somma di prima e ultima battuta: se non completano una battuta il file resta com'è (e il controllo lo dice)
    const odd = T.padPickup(pickDoc(note(2), note(2)));
    assert.strictEqual(odd.pickup, 1);
    assert.match(T.checkMusicXml(odd.xml).problems.join(), /battuta 3.*dura 1 invece di 3 quarti/);
    // senza anacrusi nulla cambia: stesso testo, pickup 0
    assert.deepStrictEqual(T.padPickup(good), { xml: good, pickup: 0 });
    assert.deepStrictEqual(T.padPickup('non xml'), { xml: 'non xml', pickup: 0 });
    // l'ultima battuta incompleta senza anacrusi resta un problema (non si riempie)
    const nopick = one(full(1, attrs()) + bar(2, note(2) + note(2)));
    assert.deepStrictEqual(T.padPickup(nopick), { xml: nopick, pickup: 0 });
    // due righi: ogni rigo prende la sua pausa e il backup si allunga
    const two = one(bar(0, attrs('<staves>2</staves>') + note(2, { staff: 1 }) + '<backup><duration>2</duration></backup>' + note(2, { staff: 2, oct: 3 })) + bar(1, note(6, { staff: 1 }) + back + note(6, { staff: 2, oct: 3 })) + bar(2, note(4, { staff: 1 }) + '<backup><duration>4</duration></backup>' + note(4, { staff: 2, oct: 3 })));
    const pk2 = T.padPickup(two);
    assert.strictEqual(pk2.pickup, 1);
    assert.deepStrictEqual(T.checkMusicXml(pk2.xml).problems, [], 'due righi riempiti');
    assert.strictEqual((pk2.xml.match(/<rest\/>/g) || []).length, 4, 'una pausa iniziale e una finale per rigo');
    assert.match(pk2.xml, /<backup><duration>6<\/duration><\/backup>[\s\S]*<backup><duration>6<\/duration><\/backup>/, 'i backup della prima e dell\'ultima battuta valgono la battuta intera');
    // note a battuta intera nella prima battuta non sono anacrusi; battuta 1 corta ma voci di lunghezza diversa: non si tocca
    const uneven = one(bar(1, attrs('<staves>2</staves>') + note(2, { staff: 1 }) + '<backup><duration>2</duration></backup>' + note(4, { staff: 2 })) + full(2));
    assert.strictEqual(T.padPickup(uneven).pickup, 0, 'righi di lunghezza diversa: non è un\'anacrusi, resta l\'errore');
    // gli accordi della prima battuta non allungano e la pausa va prima del primo accordo
    const chordPick = T.padPickup(pickDoc(note(2) + note(2, { chord: true, step: 'E' }), note(2) + note(2)));
    assert.deepStrictEqual(T.checkMusicXml(chordPick.xml).problems, []);
  }

  // DOCTYPE: quello standard di MuseScore si toglie, ogni altra dichiarazione si rifiuta
  const pub = '<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 3.1 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">';
  assert.deepStrictEqual(T.stripDoctype('<?xml version="1.0"?>\n' + pub + '\n<score-partwise/>'), { xml: '<?xml version="1.0"?>\n\n<score-partwise/>', problem: null });
  assert.strictEqual(T.stripDoctype('<?xml version="1.0"?><!DOCTYPE score-partwise SYSTEM "x.dtd"><score-partwise/>').problem, null);
  assert.deepStrictEqual(T.stripDoctype('<score-partwise/>'), { xml: '<score-partwise/>', problem: null });
  assert.match(T.stripDoctype('<!DOCTYPE a [<!ENTITY x "y">]><score-partwise>&x;</score-partwise>').problem, /DOCTYPE|ENTITY/);
  assert.match(T.stripDoctype('<!DOCTYPE a [ ]><score-partwise/>').problem, /DOCTYPE|ENTITY/);
  assert.match(T.stripDoctype('<score-partwise><!ENTITY x "y"></score-partwise>').problem, /ENTITY/);
  assert.match(T.stripDoctype(pub + '<!-- <!DOCTYPE x> --><score-partwise/>').problem, /DOCTYPE/, 'un secondo DOCTYPE, anche in un commento: il server lo rifiuterebbe');
  assert.match(T.stripDoctype('<!doctype a [<!entity x "y">]><score-partwise/>').problem, /DOCTYPE|ENTITY/, 'minuscole');

  // nomi
  assert.strictEqual(T.cleanScoreName('  Mia \t canzone\n 2 \u0000 '), 'Mia canzone 2');
  assert.strictEqual(T.cleanScoreName(null), '');
  assert.strictEqual(T.scoreNameProblem('Mia canzone', ['Altro']), null);
  assert.match(T.scoreNameProblem('   ', []), /nome/i);
  assert.match(T.scoreNameProblem('...', []), /lettera o un numero/);
  assert.match(T.scoreNameProblem('x'.repeat(81), []), /80 caratteri/);
  assert.strictEqual(T.scoreNameProblem('x'.repeat(80), []), null);
  assert.match(T.scoreNameProblem('scala di c', ['Scala di C']), /Esiste già.*«scala di c»/, 'doppio senza distinguere le maiuscole');
  assert.match(T.scoreNameProblem('Scala  di   C', ['Scala di C']), /Esiste già/, 'spazi in più ignorati');
  assert.strictEqual(T.suggestScoreName('Il mio brano', 'x.musicxml'), 'Il mio brano');
  assert.strictEqual(T.suggestScoreName(null, 'mia_canzone-2.MusicXML'), 'mia canzone 2');
  assert.strictEqual(T.suggestScoreName('', 'brano.xml'), 'brano');
  assert.strictEqual(T.suggestScoreName(null, 'brano.mxl'), 'brano');
  assert.strictEqual(T.suggestScoreName(null, '.xml'), 'Spartito importato');
  assert.strictEqual(T.suggestScoreName('x'.repeat(200), 'a.xml').length, 80);
  assert.strictEqual(T.uniqueScoreName('Brano', ['Altro']), 'Brano');
  assert.strictEqual(T.uniqueScoreName('Brano', ['brano', 'Brano (2)']), 'Brano (3)');
  // BPM
  assert.strictEqual(T.cleanScoreBpm(72), 72);
  assert.strictEqual(T.cleanScoreBpm('90'), 90);
  assert.strictEqual(T.cleanScoreBpm(72.6), 73);
  assert.strictEqual(T.cleanScoreBpm(10), T.SCORE_BPM_MIN, 'troppo lento: al minimo');
  assert.strictEqual(T.cleanScoreBpm(500), T.SCORE_BPM_MAX, 'troppo veloce: al massimo');
  assert.strictEqual(T.cleanScoreBpm(null), 80, 'senza dato: 80');
  assert.strictEqual(T.cleanScoreBpm('abc', 60), 60);
  assert.strictEqual(T.cleanScoreBpm(NaN), 80);
  assert.deepStrictEqual([T.SCORE_BPM_MIN, T.SCORE_BPM_MAX], [40, 160], 'come min e max del campo BPM');

  // zip (.mxl): elenco dei file e scelta di quello da leggere
  const crc = (buf) => { const t = []; let c, x = 0xffffffff; for (let n = 0; n < 256; n++) { c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } for (const b of buf) x = t[(x ^ b) & 255] ^ (x >>> 8); return (x ^ 0xffffffff) >>> 0; };
  function makeZip(files, opts = {}) {
    const chunks = [], cd = [];
    let off = 0;
    files.forEach(({ name, data, store }) => {
      const raw = Buffer.from(data), comp = store ? raw : zlib.deflateRawSync(raw), nm = Buffer.from(name), method = store ? 0 : 8, xl = opts.extra || 0;
      const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(opts.flags || 0, 6); lh.writeUInt16LE(method, 8); lh.writeUInt32LE(crc(raw), 14); lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(raw.length, 22); lh.writeUInt16LE(nm.length, 26); lh.writeUInt16LE(xl, 28);
      const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(opts.flags || 0, 8); ch.writeUInt16LE(method, 10); ch.writeUInt32LE(crc(raw), 16); ch.writeUInt32LE(comp.length, 20); ch.writeUInt32LE(raw.length, 24); ch.writeUInt16LE(nm.length, 28); ch.writeUInt32LE(off, 42);
      cd.push(Buffer.concat([ch, nm]));
      chunks.push(lh, nm, Buffer.alloc(xl), comp);
      off += 30 + nm.length + xl + comp.length;
    });
    const cdBuf = Buffer.concat(cd), eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(files.length, 8); eocd.writeUInt16LE(files.length, 10); eocd.writeUInt32LE(cdBuf.length, 12); eocd.writeUInt32LE(off, 16);
    return new Uint8Array(Buffer.concat([...chunks, cdBuf, eocd]));
  }
  const container = '<?xml version="1.0"?><container><rootfiles><rootfile full-path="score/brano.xml" media-type="application/vnd.recordare.musicxml+xml"/></rootfiles></container>';
  const zip = makeZip([{ name: 'mimetype', data: 'application/vnd.recordare.musicxml', store: true }, { name: 'META-INF/container.xml', data: container }, { name: 'score/brano.xml', data: good }]);
  const ents = T.zipEntries(zip);
  assert.deepStrictEqual(ents.map((e) => [e.name, e.method]), [['mimetype', 0], ['META-INF/container.xml', 8], ['score/brano.xml', 8]]);
  const bytesOf = (e) => { const sl = Buffer.from(zip.subarray(e.dataStart, e.dataStart + e.compressedSize)); return e.method === 0 ? sl : zlib.inflateRawSync(sl); };
  ents.forEach((e) => assert.strictEqual(bytesOf(e).length, e.size, e.name));
  assert.strictEqual(bytesOf(ents[2]).toString(), good, 'il contenuto torna');
  assert.strictEqual(T.zipEntries(makeZip([{ name: 'a.xml', data: 'x', store: true }], { extra: 7 }))[0].dataStart, 30 + 5 + 7, 'campo extra del local header');
  assert.strictEqual(T.mxlRootPath(container), 'score/brano.xml');
  assert.strictEqual(T.mxlRootPath('<container><rootfiles><rootfile media-type="x" full-path=\'a b/c.xml\'/></rootfiles></container>'), 'a b/c.xml');
  assert.strictEqual(T.mxlRootPath('<container/>'), null);
  assert.strictEqual(T.mxlFallback(ents), 'score/brano.xml', 'senza container: il primo .xml fuori da META-INF');
  assert.strictEqual(T.mxlFallback([{ name: 'META-INF/container.xml' }, { name: 'x.png' }]), null);
  assert.strictEqual(T.mxlFallback([{ name: 'a.musicxml' }, { name: 'b.xml' }]), 'a.musicxml');
  assert.throws(() => T.zipEntries(new Uint8Array([1, 2, 3])), /zip/i);
  assert.throws(() => T.zipEntries(new Uint8Array(0)), /zip/i);
  assert.throws(() => T.zipEntries(makeZip([{ name: 'a.xml', data: 'x' }], { flags: 1 })), /cifrat/);
  assert.throws(() => T.zipEntries(zip.slice(0, zip.length - 30)), /zip/i, 'troncato');
}
