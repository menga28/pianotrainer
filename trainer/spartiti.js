// Catalogo per categorie e «Importa spartito»: controllo del MusicXML, nomi, BPM, lettura degli archivi .mxl.
// Parte di trainer.js (logica pura, nessun accesso a DOM, MIDI o audio): legge i nomi delle parti da cui dipende e ne espone altri in `api` (pubblici, tutti in T) e `shared` (solo per le altre parti).
(function (factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./note.js'));
  else { const P = (window.TrainerParts = window.TrainerParts || {}); P['spartiti'] = factory(P['note']); }
})(function (note) {
  'use strict';

  const { STEP } = { ...note.api, ...note.shared };

  // Categorie degli spartiti, dal più semplice al più difficile: l'ordine qui è quello mostrato nella pagina.
  // «Miei» sta in fondo: gli spartiti importati dall'utente (docs/claude/importa-spartiti.md), non presenti nella repo.
  const SCORE_CATEGORIES = ['Esercizi', 'Principiante', 'Intermedio', 'Avanzato', 'Miei'];

  // Raggruppa gli spartiti per categoria: [{ category, items: [{ score, index }] }], categorie vuote omesse, index = posizione nella lista originale.
  function groupByCategory(list) {
    list.forEach((s) => {
      if (!SCORE_CATEGORIES.includes(s.category)) throw new Error(`Spartito «${s.name}»: categoria «${s.category}» non valida (ammesse: ${SCORE_CATEGORIES.join(', ')})`);
    });
    return SCORE_CATEGORIES
      .map((category) => ({ category, items: list.map((score, index) => ({ score, index })).filter((x) => x.score.category === category) }))
      .filter((g) => g.items.length);
  }

  // ---- Importa spartito (docs/claude/importa-spartiti.md): funzioni pure; la lettura vera con OSMD sta in js/controller/importa.js, il salvataggio in server.py
  // Controllo di un MusicXML con gli stessi criteri dei file in spartiti/ (test.js): battute complete, tempo coerente, un solo strumento con uno o due righi, una voce per rigo.
  // Ritorna { problems: [frasi leggibili], info: { title, bars, beats, beatType, beatsPerBar, staves, notes, tempo, finalBar } }; problems vuoto = supportato.
  // Legge il testo con espressioni regolari (nessun DOM: si prova con node); i commenti XML si ignorano. La barra finale non è un requisito dell'import (info.finalBar).
  const XML_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
  const xmlText = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (m, e) => {
    if (e[0] !== '#') return XML_ENTITIES[e.toLowerCase()];
    const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
  }).trim();
  const CHECK_MAX_PROBLEMS = 8;
  function checkMusicXml(source) {
    const problems = [], info = { title: null, bars: 0, beats: null, beatType: null, beatsPerBar: null, staves: 1, notes: 0, tempo: null, finalBar: false };
    const done = () => {
      if (problems.length > CHECK_MAX_PROBLEMS) problems.splice(CHECK_MAX_PROBLEMS, problems.length, `… e altri problemi dello stesso tipo`);
      return { problems, info };
    };
    const xml = String(source == null ? '' : source).replace(/<!--[\s\S]*?-->/g, '');
    if (/<score-timewise\b/.test(xml)) { problems.push('Il file è in formato score-timewise: è supportato solo score-partwise (in MuseScore: File > Esporta > MusicXML non compresso).'); return done(); }
    if (!/<score-partwise\b/.test(xml)) { problems.push('Il file non è un MusicXML leggibile (manca <score-partwise>).'); return done(); }
    const partTags = [...xml.matchAll(/<part\s[^>]*>/g)];
    if (partTags.length > 1) { problems.push(`Il file ha più strumenti (${partTags.length} parti): ne serve uno solo, con uno o due righi.`); return done(); }
    if (!partTags.length) { problems.push('Il file non ha nessuna battuta (nessuna parte).'); return done(); }
    const title = xml.match(/<movement-title>([^<]*)<\/movement-title>/) || xml.match(/<work-title>([^<]*)<\/work-title>/);
    info.title = title && xmlText(title[1]) ? xmlText(title[1]) : null;
    const tempo = xml.match(/<sound\b[^>]*\btempo="([\d.]+)"/);
    info.tempo = tempo && Number(tempo[1]) > 0 ? Math.round(Number(tempo[1])) : null;
    const end = xml.indexOf('</part>', partTags[0].index), partXml = xml.slice(partTags[0].index, end < 0 ? undefined : end);
    const measures = [...partXml.matchAll(/<measure(\s[^>]*)?>([\s\S]*?)<\/measure>/g)];
    info.bars = measures.length;
    if (!measures.length) { problems.push('Il file non ha nessuna battuta.'); return done(); }
    if (/<repeat\b|<ending\b/.test(partXml)) problems.push('Ritornelli e volte (ripetizioni) non sono supportati: scrivi il brano per esteso.');
    const declared = partXml.match(/<staves>\s*(\d+)\s*<\/staves>/);
    const STEP = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
    const TIME = /<time(?:\s[^>]*)?>\s*<beats>([^<]*)<\/beats>\s*<beat-type>([^<]*)<\/beat-type>/;
    let divisions = null, time = null, usedStaff = 1, unpitched = false;
    for (let i = 0; i < measures.length; i++) {
      const n = i + 1, num = ((measures[i][1] || '').match(/\bnumber="([^"]*)"/) || [])[1], body = measures[i][2];
      if (num !== String(n)) problems.push(`battuta ${n}: numero «${num === undefined ? 'mancante' : num}» invece di ${n} (le battute devono essere numerate 1, 2, 3...)`);
      const dv = body.match(/<divisions>\s*([\d.]+)\s*<\/divisions>/);
      if (dv && Number(dv[1]) > 0) divisions = Number(dv[1]);
      const tm = body.match(TIME);
      if (tm) {
        if (!/^\d+$/.test(tm[1].trim()) || !/^\d+$/.test(tm[2].trim()) || !Number(tm[1]) || !Number(tm[2])) { problems.push(`tempo in chiave non riconosciuto (${tm[1].trim()}/${tm[2].trim()}): serve un tempo semplice come 4/4, 3/4, 6/8`); return done(); }
        const t = [Number(tm[1]), Number(tm[2])];
        if (!time) time = t;
        else if (t[0] !== time[0] || t[1] !== time[1]) { problems.push(`il tempo in chiave cambia durante il brano (battuta ${n}: ${t[0]}/${t[1]} dopo ${time[0]}/${time[1]}): non è supportato`); return done(); }
      }
      if (!time) { problems.push('manca il tempo in chiave (<time>) nella prima battuta'); return done(); }
      if (!divisions) { problems.push('manca <divisions> nella prima battuta'); return done(); }
      if (i === 0) {
        info.beats = time[0]; info.beatType = time[1]; info.beatsPerBar = (time[0] * 4) / time[1];
        if (!Number.isInteger(info.beatsPerBar) || info.beatsPerBar < 1 || info.beatsPerBar > 16) { problems.push(`il tempo ${time[0]}/${time[1]} ha una battuta di ${info.beatsPerBar} quarti: serve un numero intero di quarti (da 1 a 16)`); return done(); }
      }
      const barLen = (divisions * 4 * time[0]) / time[1], sums = {};
      for (const m of body.matchAll(/<note(?:\s[^>]*)?>[\s\S]*?<\/note>/g)) {
        const t = m[0], tag = (name) => (t.match(new RegExp(`<${name}>\\s*([^<]*?)\\s*</${name}>`)) || [])[1];
        if (/<grace\b/.test(t)) continue; // abbellimento: non si suona e non occupa tempo
        const staff = Number(tag('staff') || 1), voice = tag('voice') || '1', chord = /<chord\s*\/>/.test(t), key = `${staff}:${voice}`;
        usedStaff = Math.max(usedStaff, staff);
        if (!chord) sums[key] = (sums[key] || 0) + Number(tag('duration'));
        if (/<rest\b/.test(t)) continue;
        if (/<unpitched\b/.test(t)) { unpitched = true; continue; }
        const p = t.match(/<step>([A-G])<\/step>\s*(?:<alter>\s*(-?[\d.]+)\s*<\/alter>\s*)?<octave>\s*(-?\d+)\s*<\/octave>/);
        if (!p) continue;
        const midi = 12 * (Number(p[3]) + 1) + STEP[p[1]] + Math.round(Number(p[2] || 0));
        if (midi < 21 || midi > 108) problems.push(`battuta ${n}: nota fuori dal pianoforte (MIDI ${midi})`);
        if (!chord) info.notes++;
      }
      for (const m of body.matchAll(/<forward>[\s\S]*?<\/forward>/g)) {
        const f = m[0], tag = (name) => (f.match(new RegExp(`<${name}>\\s*([^<]*?)\\s*</${name}>`)) || [])[1], key = `${tag('staff') || 1}:${tag('voice') || '1'}`;
        if (sums[key] !== undefined) sums[key] += Number(tag('duration')) || 0;
      }
      const keys = Object.keys(sums);
      if (!keys.length) problems.push(`battuta ${n}: vuota (nessuna nota né pausa)`);
      keys.forEach((k) => {
        const st = k.split(':')[0];
        if (Math.abs(sums[k] - barLen) > 1e-9) {
          const q = (x) => Math.round((x / divisions) * 1000) / 1000;
          problems.push(`battuta ${n} (rigo ${st}): dura ${q(sums[k])} invece di ${q(barLen)} quarti` + (i === 0 && sums[k] < barLen ? ' (l\'anacrusi non è supportata: la prima battuta deve essere completa, anche con pause)' : ''));
        }
      });
    }
    if (unpitched) problems.push('Ci sono note senza altezza (percussioni): non sono supportate.');
    info.staves = Math.max(declared ? Number(declared[1]) : 1, usedStaff);
    if (info.staves > 2) problems.push(`Il file ha più di due righi (${info.staves}): ne servono uno o due.`);
    if (!info.notes && !problems.length) problems.push('Non c\'è nessuna nota da suonare (solo pause).');
    info.finalBar = /<bar-style>\s*light-heavy\s*<\/bar-style>/.test(measures[measures.length - 1][2]);
    return done();
  }

  // Anacrusi: se la prima battuta è più corta delle altre, ogni rigo/voce riceve all'inizio una pausa che la completa; se l'ultima battuta la completa
  // (anacrusi + ultima = una battuta, come nei brani scritti correttamente) riceve in fondo la pausa che manca. Le battute si rinumerano da 1 (MuseScore numera 0 la prima).
  // Ritorna { xml, pickup }: pickup = quarti dell'anacrusi originale, 0 e xml identico se non c'è (o la struttura non torna: lo dirà checkMusicXml).
  function padPickup(source) {
    const src = String(source == null ? '' : source), none = { xml: src, pickup: 0 };
    const xml = src.replace(/<!--[\s\S]*?-->/g, '');
    const parts = [...xml.matchAll(/<part\s[^>]*>([\s\S]*?)<\/part>/g)];
    if (parts.length !== 1) return none;
    const partBase = parts[0].index + parts[0][0].indexOf('>') + 1, partBody = parts[0][1];
    const measures = [...partBody.matchAll(/<measure(\s[^>]*)?>([\s\S]*?)<\/measure>/g)];
    if (measures.length < 2) return none;
    const tag = (t, name) => (t.match(new RegExp(`<${name}>\\s*([^<]*?)\\s*</${name}>`)) || [])[1];
    const tm = measures[0][2].match(/<time(?:\s[^>]*)?>\s*<beats>\s*(\d+)\s*<\/beats>\s*<beat-type>\s*(\d+)\s*<\/beat-type>/);
    if (!tm || !Number(tm[1]) || !Number(tm[2])) return none;
    const divAt = (i) => { let d = null; for (let k = 0; k <= i; k++) { const m = measures[k][2].match(/<divisions>\s*([\d.]+)\s*<\/divisions>/); if (m && Number(m[1]) > 0) d = Number(m[1]); } return d; };
    // sequenze di una battuta: ogni <backup> ne apre una nuova; start/end = dove inserire le pause, sum = durata, backups = posizione e durata dei <backup>
    const sequences = (body) => {
      const seqs = [], backups = [];
      let cur = null;
      const open = () => { cur = { start: -1, end: -1, sum: 0, staff: null, voice: null, notes: 0 }; };
      open();
      for (const m of body.matchAll(/<(note|backup|forward)(?:\s[^>]*)?>[\s\S]*?<\/\1>/g)) {
        const t = m[0], kind = m[1], at = m.index, to = m.index + t.length;
        if (kind === 'backup') {
          if (cur.start >= 0) seqs.push(cur);
          open();
          const d = t.match(/<duration>\s*([\d.]+)\s*<\/duration>/);
          backups.push({ at, to, dur: d ? Number(d[1]) : NaN });
          continue;
        }
        if (cur.start < 0) cur.start = at;
        cur.end = to;
        if (kind === 'note') {
          if (cur.notes === 0) { cur.staff = tag(t, 'staff') || null; cur.voice = tag(t, 'voice') || null; }
          cur.notes++;
          if (!/<chord\s*\/>/.test(t) && !/<grace\b/.test(t)) cur.sum += Number(tag(t, 'duration')) || 0;
        } else cur.sum += Number(tag(t, 'duration')) || 0;
      }
      if (cur.start >= 0) seqs.push(cur);
      return { seqs, backups };
    };
    const same = (a, b) => Math.abs(a - b) < 1e-9;
    const first = sequences(measures[0][2]), lastIdx = measures.length - 1, last = sequences(measures[lastIdx][2]);
    const div0 = divAt(0), barLen = div0 ? (div0 * 4 * Number(tm[1])) / Number(tm[2]) : 0;
    if (!barLen || !first.seqs.length || first.seqs.some((q) => !q.notes) || !first.seqs.every((q) => same(q.sum, first.seqs[0].sum))) return none;
    const head = first.seqs[0].sum;
    if (!(head > 1e-9) || head >= barLen - 1e-9) return none;
    const edits = [];
    const rest = (q, dur) => `<note><rest/><duration>${dur}</duration>${q.voice ? `<voice>${q.voice}</voice>` : ''}${q.staff ? `<staff>${q.staff}</staff>` : ''}</note>`;
    const pad = (m, seqInfo, front, back) => {
      const base = partBase + m.index + m[0].indexOf('>') + 1;
      seqInfo.seqs.forEach((q) => {
        if (front > 0) edits.push({ at: base + q.start, text: rest(q, front) });
        if (back > 0) edits.push({ at: base + q.end, text: rest(q, back) });
      });
      seqInfo.backups.forEach((b) => {
        if (!Number.isFinite(b.dur)) return;
        edits.push({ at: base + b.at, to: base + b.to, text: m[2].slice(b.at, b.to).replace(/<duration>\s*[\d.]+\s*<\/duration>/, `<duration>${b.dur + front + back}</duration>`) });
      });
    };
    pad(measures[0], first, barLen - head, 0);
    const divLast = divAt(lastIdx), lastLen = last.seqs.length && last.seqs.every((q) => q.notes) && last.seqs.every((q) => same(q.sum, last.seqs[0].sum)) && divLast ? last.seqs[0].sum : 0;
    const lastBar = divLast ? (divLast * 4 * Number(tm[1])) / Number(tm[2]) : 0;
    if (lastLen > 1e-9 && lastLen < lastBar - 1e-9 && same(head / div0 + lastLen / divLast, barLen / div0)) pad(measures[lastIdx], last, 0, lastBar - lastLen);
    edits.sort((a, b) => b.at - a.at || (b.to !== undefined) - (a.to !== undefined)); // dalla fine all'inizio; a pari posizione prima la sostituzione del <backup>, poi la pausa inserita davanti
    let out = xml;
    edits.forEach((e) => { out = out.slice(0, e.at) + e.text + out.slice(e.to === undefined ? e.at : e.to); });
    let n = 0;
    out = out.replace(/<measure(\s[^>]*)?>/g, (m, attrs) => `<measure${(attrs || '').replace(/\s+implicit="[^"]*"/, '').replace(/\snumber="[^"]*"/, '') } number="${++n}">`);
    return { xml: out, pickup: Math.round((head / div0) * 1000) / 1000 };
  }

  // I MusicXML di MuseScore e altri hanno un DOCTYPE standard (PUBLIC/SYSTEM, senza sottoinsieme interno): si toglie. Ogni altro DOCTYPE o ENTITY resta e dà un problema
  // (entità esterne o ricorsive = attacchi XXE/«billion laughs»): il server rifiuta comunque ogni file che contenga <!DOCTYPE o <!ENTITY.
  function stripDoctype(source) {
    const xml = String(source == null ? '' : source), out = xml.replace(/<!DOCTYPE\s+[^[>]*>/i, '');
    if (/<!DOCTYPE|<!ENTITY/i.test(out)) return { xml, problem: 'Il file contiene dichiarazioni DOCTYPE/ENTITY non ammesse (potrebbero leggere altri file o appesantire la lettura): esportalo di nuovo da MuseScore.' };
    return { xml: out, problem: null };
  }

  // Nome dello spartito: è la chiave di record, statistiche e impostazioni, quindi unico tra interni e importati (senza distinguere maiuscole e spazi in più).
  const SCORE_NAME_MAX = 80, SCORE_BPM_MIN = 40, SCORE_BPM_MAX = 160;
  const cleanScoreName = (s) => (typeof s === 'string' ? s.replace(/[\u0000-\u001f\u007f\s]+/g, ' ').trim() : '');
  function scoreNameProblem(name, existing) {
    const c = cleanScoreName(name);
    if (!c) return 'Scrivi un nome per lo spartito.';
    if (c.length > SCORE_NAME_MAX) return `Il nome è troppo lungo: al massimo ${SCORE_NAME_MAX} caratteri.`;
    if (!/[\p{L}\p{N}]/u.test(c)) return 'Il nome deve contenere almeno una lettera o un numero.';
    const key = c.toLocaleLowerCase('it');
    if ((existing || []).some((e) => cleanScoreName(e).toLocaleLowerCase('it') === key)) return `Esiste già uno spartito chiamato «${c}»: scegli un nome diverso.`;
    return null;
  }
  // Nome proposto: il titolo del file, altrimenti il nome del file senza estensione.
  function suggestScoreName(title, filename) {
    let t = cleanScoreName(title);
    if (!t) t = cleanScoreName(String(filename || '').replace(/^.*[\\/]/, '').replace(/\.(musicxml|xml|mxl)$/i, '').replace(/[_-]+/g, ' '));
    return t ? t.slice(0, SCORE_NAME_MAX).trim() : 'Spartito importato';
  }
  // Primo nome libero: base, poi «base (2)», «base (3)»...
  function uniqueScoreName(base, existing) {
    const taken = new Set((existing || []).map((e) => cleanScoreName(e).toLocaleLowerCase('it')));
    if (!taken.has(base.toLocaleLowerCase('it'))) return base;
    for (let n = 2; ; n++) {
      const suffix = ` (${n})`, cand = base.slice(0, SCORE_NAME_MAX - suffix.length).trim() + suffix;
      if (!taken.has(cand.toLocaleLowerCase('it'))) return cand;
    }
  }
  // BPM di partenza: intero tra SCORE_BPM_MIN e SCORE_BPM_MAX (i limiti del campo BPM); senza valore valido, fallback (80).
  function cleanScoreBpm(v, fallback = 80) {
    let n = typeof v === 'string' ? (v.trim() === '' ? NaN : Number(v)) : v;
    if (typeof n !== 'number' || !Number.isFinite(n)) n = fallback;
    return Math.min(SCORE_BPM_MAX, Math.max(SCORE_BPM_MIN, Math.round(n)));
  }

  // .mxl = zip con META-INF/container.xml che indica il file MusicXML. Qui solo l'elenco dei file (la decompressione la fa la pagina con DecompressionStream).
  // Ritorna [{ name, method (0 = memorizzato, 8 = deflate), compressedSize, size, dataStart }]; lancia Error con una frase leggibile se l'archivio non è valido.
  function zipEntries(input) {
    const b = input instanceof Uint8Array ? input : new Uint8Array(input), bad = (why) => new Error(`File zip non valido (${why}).`);
    const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
    let e = -1;
    for (let i = b.length - 22; i >= Math.max(0, b.length - 22 - 65535); i--) if (dv.getUint32(i, true) === 0x06054b50) { e = i; break; }
    if (e < 0) throw bad('manca la fine dell\'archivio');
    const count = dv.getUint16(e + 10, true), cdOff = dv.getUint32(e + 16, true);
    if (count === 0xffff || cdOff === 0xffffffff) throw new Error('File zip64 non supportato.');
    const entries = [];
    let p = cdOff;
    for (let k = 0; k < count; k++) {
      if (p + 46 > b.length || dv.getUint32(p, true) !== 0x02014b50) throw bad('elenco dei file rovinato');
      const flags = dv.getUint16(p + 8, true), method = dv.getUint16(p + 10, true), compressedSize = dv.getUint32(p + 20, true), size = dv.getUint32(p + 24, true);
      const nl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true), lo = dv.getUint32(p + 42, true);
      if (flags & 1) throw new Error('Il file zip è cifrato: non posso leggerlo.');
      if (compressedSize === 0xffffffff || size === 0xffffffff) throw new Error('File zip64 non supportato.');
      if (p + 46 + nl > b.length || lo + 30 > b.length || dv.getUint32(lo, true) !== 0x04034b50) throw bad('file mancante o archivio troncato');
      const dataStart = lo + 30 + dv.getUint16(lo + 26, true) + dv.getUint16(lo + 28, true);
      if (dataStart + compressedSize > b.length) throw bad('archivio troncato');
      entries.push({ name: new TextDecoder().decode(b.subarray(p + 46, p + 46 + nl)), method, compressedSize, size, dataStart });
      p += 46 + nl + xl + cl;
    }
    return entries;
  }
  // Percorso del MusicXML dentro l'.mxl, da META-INF/container.xml (null se non c'è); senza container, il primo .xml/.musicxml fuori da META-INF.
  function mxlRootPath(container) {
    const m = String(container || '').match(/<rootfile\b[^>]*\bfull-path\s*=\s*(?:"([^"]*)"|'([^']*)')/);
    return m ? xmlText(m[1] !== undefined ? m[1] : m[2]) || null : null;
  }
  const mxlFallback = (entries) => { const f = entries.find((e) => /\.(xml|musicxml)$/i.test(e.name) && !/^META-INF\//i.test(e.name)); return f ? f.name : null; };

  // Quanti passi tenere di una lettura del cursore di OSMD: fino al primo ritorno a una battuta già letta (D.C., ritornello). Il giro dopo il salto non è nello spartito come stampato.
  // measures = indice di battuta di ogni passo, in ordine di lettura.
  function firstPassLength(measures) {
    for (let i = 1; i < measures.length; i++) if (measures[i] < measures[i - 1]) return i;
    return measures.length;
  }

  return {
    api: { SCORE_CATEGORIES, firstPassLength, groupByCategory, checkMusicXml, padPickup, stripDoctype, SCORE_NAME_MAX, SCORE_BPM_MIN, SCORE_BPM_MAX, cleanScoreName, scoreNameProblem, suggestScoreName, uniqueScoreName, cleanScoreBpm, zipEntries, mxlRootPath, mxlFallback },
    shared: {  },
  };
});
