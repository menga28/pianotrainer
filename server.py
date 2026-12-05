#!/usr/bin/env python3
"""Server di Pianotrainer: serve i file della cartella e salva progressi e prove in un database SQLite.

    python3 server.py                      # http://localhost:8000, dati in data/pianotrainer.db
    python3 server.py --host 0.0.0.0       # raggiungibile anche dalle altre macchine della rete
    python3 server.py --data /percorso     # cartella dei dati (o il vecchio file progress.json: il DB sta nella stessa cartella)
    python3 server.py --scores /percorso   # cartella dei file degli spartiti importati (default spartiti/miei)
    python3 server.py --import-legacy      # rilegge i vecchi file JSON e aggiunge ciò che manca al DB (non cancella né sovrascrive nulla)

Solo libreria standard (sqlite3). Nessun login: chi raggiunge il server può leggere e scrivere i dati. Per questo di default ascolta
solo su 127.0.0.1.

I dati stanno in <cartella>/pianotrainer.db (modalità WAL: accanto compaiono pianotrainer.db-wal e -shm, la cartella deve essere scrivibile;
per un backup copiare i tre file a server fermo, oppure `sqlite3 pianotrainer.db ".backup copia.db"`).
- Progressi: un oggetto JSON in una riga (GET e PUT /api/progress), che il server non interpreta (lo valida la pagina, trainer.js).
  L'ETag serve ad accorgersi di due macchine che scrivono insieme (PUT con If-Match, 412): controllo e scrittura stanno in una sola transazione.
- Prove: una riga per prova con il dettaglio (note, tasti, registro) come JSON e qualche colonna di riepilogo, con indici per lo spartito e la
  modalità. GET /api/runs = elenco degli id e di quelli cancellati; con limit/offset/score/mode = pagina di riepiloghi (dalla più recente) con il totale;
  GET, PUT e DELETE /api/runs/<id>; POST /api/runs/fetch (più dettagli in una richiesta) e POST /api/runs/batch (più prove da inviare e da cancellare in una richiesta).
  Una prova non cambia mai (stesso id = stessa prova). DELETE toglie la prova e lascia una «lapide» (tabella deleted): da allora quell'id non si può
  più creare (PUT = 410) e le altre macchine, leggendo l'elenco, tolgono la loro copia invece di rimandarla.
- Spartiti importati (GET /api/scores = metadati, GET /api/scores/<id> = il MusicXML, POST /api/scores {name, xml, bpm?, filename?}, DELETE /api/scores/<id>): riga nella tabella scores
  e, best effort, file spartiti/miei/<slug>.musicxml (+ <slug>.json con nome e bpm). Il server controlla tutto da solo (dimensione, XML ben formato, nessun DOCTYPE/ENTITY, slug del file,
  nome unico). All'avvio importa nel DB i file di spartiti/miei che mancano. Dettaglio: docs/claude/importa-spartiti.md.
- Migrazione: al primo avvio con la cartella dei vecchi file (progress.json, runs/<id>.json, runs/<id>.deleted) li importa nel DB e li lascia dove sono (mai cancellati).
  L'importazione è idempotente e non sovrascrive ciò che c'è già nel DB. Un DB rovinato si rinomina (pianotrainer.db.corrotto-<data>) e si riparte, reimportando i vecchi file se ci sono.
"""
import argparse
import hashlib
import json
import math
import os
import re
import sqlite3
import sys
import time
import unicodedata
import urllib.parse
import xml.etree.ElementTree as ET
from contextlib import contextmanager
from functools import partial
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

ROOT = os.path.dirname(os.path.abspath(__file__))
DEFAULT_DATA = os.path.join(ROOT, 'data')
DB_NAME = 'pianotrainer.db'
LEGACY_PROGRESS = 'progress.json'
LEGACY_RUNS = 'runs'
API = '/api/progress'
RUNS_API = '/api/runs'
SCORES_API = '/api/scores'
SCORES_DIR = os.path.join(ROOT, 'spartiti', 'miei')
MAX_BYTES = 2 * 1024 * 1024
MAX_RUN_BYTES = 1024 * 1024
MAX_BATCH_BYTES = 16 * 1024 * 1024
MAX_FETCH_BYTES = 64 * 1024
MAX_BATCH_IDS = 100
MAX_BATCH_DELETE = 1000
MAX_PAGE = 200
MAX_SCORE_BYTES = 2 * 1024 * 1024
MAX_SCORE_BODY = 3 * MAX_SCORE_BYTES
SCORE_NAME_MAX = 80
SCORE_BPM_MIN, SCORE_BPM_MAX, SCORE_BPM_DEFAULT = 40, 160, 80
SCORE_CATEGORY = 'Miei'
SCORE_ID = re.compile(r'[a-z0-9]+(?:-[a-z0-9]+)*')
SCORE_ID_MAX = 70
RUN_ID = re.compile(r'\d{10,14}-(wait|timed)-[0-9a-f]{8}')
NONE_ETAG = '"none"'
SCHEMA_VERSION = 1

SCHEMA = '''
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS progress (id INTEGER PRIMARY KEY CHECK (id = 1), body BLOB NOT NULL, etag TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS runs (
    id TEXT PRIMARY KEY,
    score TEXT, mode TEXT, at TEXT, percent REAL, stars INTEGER, bpm REAL, from_beat REAL, beats_per_bar INTEGER,
    detail BLOB NOT NULL
);
CREATE INDEX IF NOT EXISTS runs_score_id ON runs (score, id);
CREATE INDEX IF NOT EXISTS runs_score_mode_id ON runs (score, mode, id);
CREATE INDEX IF NOT EXISTS runs_mode_id ON runs (mode, id);
CREATE TABLE IF NOT EXISTS deleted (id TEXT PRIMARY KEY, at TEXT) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS scores (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, name_key TEXT NOT NULL UNIQUE, category TEXT NOT NULL, bpm INTEGER NOT NULL,
    time_sig TEXT NOT NULL, beats_per_bar INTEGER NOT NULL, filename TEXT, xml BLOB NOT NULL, at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS score_tombstones (id TEXT PRIMARY KEY) WITHOUT ROWID;
'''


def warn(msg):
    print('[server] ' + msg, file=sys.stderr, flush=True)


def info(msg):
    print('[server] ' + msg, flush=True)


def etag_of(raw):
    return '"%s"' % hashlib.sha1(raw).hexdigest()[:16]


def is_object(raw):
    """True se raw è JSON valido e un oggetto."""
    try:
        return isinstance(json.loads(raw), dict)
    except ValueError:
        return False


class Database:
    """Il file SQLite: una connessione per operazione (le richieste girano in thread diversi), scritture in transazioni IMMEDIATE."""

    def __init__(self, directory):
        self.dir = directory
        self.path = os.path.join(directory, DB_NAME)
        try:
            os.makedirs(directory, exist_ok=True)
        except OSError as e:
            raise SystemExit('Cartella dei dati non utilizzabile (%s): %s' % (directory, e))
        try:
            self._init()
        except sqlite3.DatabaseError as e:
            text = str(e).lower()
            if 'not a database' not in text and 'malformed' not in text:
                raise SystemExit('Impossibile aprire il database %s: %s (la cartella deve essere scrivibile)' % (self.path, e))
            self._quarantine(e)
            try:
                self._init()
            except sqlite3.Error as e2:
                raise SystemExit('Impossibile creare il database %s: %s' % (self.path, e2))

    def connect(self):
        return sqlite3.connect(self.path, timeout=30, isolation_level=None)

    def _init(self):
        con = self.connect()
        try:
            con.execute('PRAGMA journal_mode=WAL')
            con.executescript(SCHEMA)
            if con.execute('PRAGMA user_version').fetchone()[0] == 0:
                con.execute('PRAGMA user_version=%d' % SCHEMA_VERSION)
        finally:
            con.close()

    def _quarantine(self, err):
        stamp = time.strftime('%Y%m%dT%H%M%S')
        target = self.path + '.corrotto-' + stamp
        n = 1
        while os.path.exists(target):
            n += 1
            target = '%s.corrotto-%s-%d' % (self.path, stamp, n)
        for suffix in ('', '-wal', '-shm'):
            if os.path.exists(self.path + suffix):
                os.replace(self.path + suffix, target + suffix)
        warn('database corrotto (%s): messo da parte in %s, riparto da uno nuovo' % (err, target))

    @contextmanager
    def read(self):
        con = self.connect()
        try:
            yield con
        finally:
            con.close()

    @contextmanager
    def write(self):
        con = self.connect()
        try:
            con.execute('BEGIN IMMEDIATE')
            try:
                yield con
                con.execute('COMMIT')
            except BaseException:
                try:
                    con.execute('ROLLBACK')
                except sqlite3.Error:
                    pass
                raise
        finally:
            con.close()

    def meta(self, key):
        with self.read() as con:
            row = con.execute('SELECT value FROM meta WHERE key = ?', (key,)).fetchone()
        return row[0] if row else None


def _text(v):
    return v if isinstance(v, str) and len(v) <= 400 else None


def _num(v):
    return v if isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v) else None


def summary_of(obj):
    """Le colonne di riepilogo di una prova (None se mancano o non sono del tipo atteso: il server non impone il formato)."""
    stars, bar = _num(obj.get('stars')), _num(obj.get('beatsPerBar'))
    return (_text(obj.get('score')), _text(obj.get('mode')), _text(obj.get('at')), _num(obj.get('percent')),
            int(stars) if stars is not None else None, _num(obj.get('bpm')), _num(obj.get('fromBeat')), int(bar) if bar is not None else None)


def _read_limited(path, limit):
    with open(path, 'rb') as f:
        raw = f.read(limit + 1)
    if len(raw) > limit:
        raise ValueError('più grande di %d byte' % limit)
    return raw


def import_legacy(db, data_dir, progress_path):
    """Importa i vecchi file nel DB: progress.json (solo se il DB non ha ancora i progressi), runs/<id>.json (le prove già presenti restano come sono) e
    runs/<id>.deleted (lapidi: tolgono anche la prova dal DB). Non tocca i file. Si può ripetere: non duplica e non sovrascrive. Ritorna i conteggi."""
    report = {'progress': False, 'runs': 0, 'deleted': 0, 'skipped': 0}
    runs_dir = os.path.join(data_dir, LEGACY_RUNS)
    try:
        names = sorted(os.listdir(runs_dir))
    except OSError:
        names = []
    suffix_ids = lambda suffix: [n[:-len(suffix)] for n in names if n.endswith(suffix) and RUN_ID.fullmatch(n[:-len(suffix)])]
    with db.write() as con:
        if os.path.isfile(progress_path) and not con.execute('SELECT 1 FROM progress').fetchone():
            try:
                raw = _read_limited(progress_path, MAX_BYTES)
                if not is_object(raw):
                    raise ValueError('non è un oggetto JSON')
                con.execute('INSERT INTO progress (id, body, etag) VALUES (1, ?, ?)', (raw, etag_of(raw)))
                report['progress'] = True
            except (OSError, ValueError) as e:
                report['skipped'] += 1
                warn('%s non importato (resta dov\'è): %s' % (progress_path, e))
        for rid in suffix_ids('.deleted'):
            report['deleted'] += con.execute('INSERT OR IGNORE INTO deleted (id, at) VALUES (?, ?)', (rid, time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()))).rowcount
            con.execute('DELETE FROM runs WHERE id = ?', (rid,))
        gone = {r[0] for r in con.execute('SELECT id FROM deleted')}
        for rid in suffix_ids('.json'):
            if rid in gone:
                continue
            path = os.path.join(runs_dir, rid + '.json')
            try:
                raw = _read_limited(path, MAX_RUN_BYTES)
                obj = json.loads(raw)
                if not isinstance(obj, dict):
                    raise ValueError('non è un oggetto JSON')
            except (OSError, ValueError) as e:
                report['skipped'] += 1
                warn('prova %s non importata (il file resta dov\'è): %s' % (rid, e))
                continue
            report['runs'] += con.execute('INSERT OR IGNORE INTO runs (id, score, mode, at, percent, stars, bpm, from_beat, beats_per_bar, detail) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
                                          (rid,) + summary_of(obj) + (raw,)).rowcount
        con.execute('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)', ('legacy_imported', json.dumps({'at': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()), **report})))
    return report


class Store:
    """I progressi: una riga nel DB, controllo ETag e scrittura nella stessa transazione."""

    def __init__(self, db):
        self.db = db

    def read(self):
        with self.db.read() as con:
            row = con.execute('SELECT body, etag FROM progress WHERE id = 1').fetchone()
        return (bytes(row[0]), row[1]) if row else (b'{}', NONE_ETAG)

    def write_if_match(self, raw, etag):
        """Scrive raw se etag è quello attuale. Ritorna (scritto, etag_attuale_o_nuovo)."""
        with self.db.write() as con:
            row = con.execute('SELECT etag FROM progress WHERE id = 1').fetchone()
            current = row[0] if row else NONE_ETAG
            if etag != current:
                return False, current
            new = etag_of(raw)
            con.execute('INSERT OR REPLACE INTO progress (id, body, etag) VALUES (1, ?, ?)', (raw, new))
            return True, new


class RunStore:
    """Le prove: una riga per prova, mai riscritta (stesso id = stessa prova). Una prova cancellata lascia la lapide e non si ricrea."""

    COLUMNS = 'id, score, mode, percent, stars, bpm, at, from_beat, beats_per_bar'
    LIST_SQL = 'SELECT ' + COLUMNS + ' FROM runs WHERE {where} ORDER BY id DESC LIMIT ? OFFSET ?'

    def __init__(self, db):
        self.db = db

    def deleted_ids(self):
        with self.db.read() as con:
            return [r[0] for r in con.execute('SELECT id FROM deleted ORDER BY id')]

    def ids(self):
        with self.db.read() as con:
            return [r[0] for r in con.execute('SELECT id FROM runs ORDER BY id')]

    def page(self, limit, offset, score=None, mode=None):
        """(totale, righe) delle prove dalla più recente, filtrate per spartito e modalità se dati."""
        conds, args = [], []
        for col, val in (('score', score), ('mode', mode)):
            if val is not None:
                conds.append(col + ' = ?')
                args.append(val)
        where = ' AND '.join(conds) or '1'
        with self.db.read() as con:
            total = con.execute('SELECT COUNT(*) FROM runs WHERE ' + where, args).fetchone()[0]
            rows = con.execute(self.LIST_SQL.format(where=where), args + [limit, offset]).fetchall()
        keys = ('id', 'score', 'mode', 'percent', 'stars', 'bpm', 'at', 'fromBeat', 'beatsPerBar')
        return total, [dict(zip(keys, r)) for r in rows]

    def read(self, rid):
        with self.db.read() as con:
            row = con.execute('SELECT detail FROM runs WHERE id = ?', (rid,)).fetchone()
        return bytes(row[0]) if row else None

    def read_many(self, ids):
        """({id: dettaglio JSON grezzo}, [id mancanti o cancellati])."""
        found = {}
        with self.db.read() as con:
            for rid in dict.fromkeys(ids):
                row = con.execute('SELECT detail FROM runs WHERE id = ?', (rid,)).fetchone()
                if row:
                    found[rid] = bytes(row[0])
        return found, [rid for rid in dict.fromkeys(ids) if rid not in found]

    @staticmethod
    def _insert(con, rid, raw):
        """'created', 'exists' o 'gone' (cancellata). Dentro una transazione."""
        if con.execute('SELECT 1 FROM deleted WHERE id = ?', (rid,)).fetchone():
            return 'gone'
        cur = con.execute('INSERT OR IGNORE INTO runs (id, score, mode, at, percent, stars, bpm, from_beat, beats_per_bar, detail) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
                          (rid,) + summary_of(json.loads(raw)) + (raw,))
        return 'created' if cur.rowcount else 'exists'

    @staticmethod
    def _tombstone(con, rid):
        con.execute('INSERT OR IGNORE INTO deleted (id, at) VALUES (?, ?)', (rid, time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())))
        con.execute('DELETE FROM runs WHERE id = ?', (rid,))

    def create(self, rid, raw):
        with self.db.write() as con:
            return self._insert(con, rid, raw)

    def delete(self, rid):
        """Lascia la lapide e toglie la prova, insieme. Si può ripetere, anche se la prova non c'era."""
        with self.db.write() as con:
            self._tombstone(con, rid)

    def batch(self, put, delete):
        """put = {id: dettaglio JSON grezzo}, delete = [id]: tutto in una transazione, prima le cancellazioni (se un id è in entrambi vince la lapide)."""
        out = {'created': [], 'exists': [], 'gone': [], 'deleted': []}
        with self.db.write() as con:
            for rid in dict.fromkeys(delete):
                self._tombstone(con, rid)
                out['deleted'].append(rid)
            for rid, raw in put.items():
                out[self._insert(con, rid, raw)].append(rid)
        return out


class ScoreError(Exception):
    """Spartito rifiutato: status HTTP, frase leggibile e, se serve, il campo che ha dato il problema."""

    def __init__(self, status, message, field=None):
        super().__init__(message)
        self.status, self.message, self.field = status, message, field


def clean_name(name):
    """Il nome come lo salva il server: spazi e caratteri di controllo ridotti a uno spazio, senza spazi ai bordi."""
    return re.sub(r'[\x00-\x1f\x7f\s]+', ' ', name).strip() if isinstance(name, str) else ''


def check_name(name):
    """Il nome pulito, o ScoreError(400)."""
    if not isinstance(name, str):
        raise ScoreError(400, 'serve un nome (testo)', 'name')
    c = clean_name(name)
    if not c:
        raise ScoreError(400, 'scrivi un nome per lo spartito', 'name')
    if len(c) > SCORE_NAME_MAX:
        raise ScoreError(400, 'nome troppo lungo: al massimo %d caratteri' % SCORE_NAME_MAX, 'name')
    if not any(ch.isalnum() for ch in c):
        raise ScoreError(400, 'il nome deve contenere almeno una lettera o un numero', 'name')
    return c


def slugify(name):
    """Nome del file e id: solo a-z, 0-9 e trattini (accenti tolti), al più 60 caratteri; senza lettere latine, 'spartito-' + impronta del nome. Mai un percorso."""
    s = unicodedata.normalize('NFKD', name).encode('ascii', 'ignore').decode('ascii').lower()
    s = re.sub(r'[^a-z0-9]+', '-', s).strip('-')[:60].strip('-')
    return s or 'spartito-' + hashlib.sha1(name.encode('utf-8', 'replace')).hexdigest()[:8]


def valid_score_id(sid):
    return isinstance(sid, str) and len(sid) <= SCORE_ID_MAX and SCORE_ID.fullmatch(sid) is not None


def clamp_bpm(v):
    return min(SCORE_BPM_MAX, max(SCORE_BPM_MIN, int(round(v))))


def parse_score(raw):
    """Controlla un MusicXML (byte UTF-8) senza fidarsi della pagina: dimensione, nessun DOCTYPE/ENTITY (XXE, «billion laughs»), XML ben formato,
    radice score-partwise, tempo in chiave semplice con battuta di un numero intero di quarti. Ritorna {title, beats, beat_type, beats_per_bar, tempo}."""
    if len(raw) > MAX_SCORE_BYTES:
        raise ScoreError(413, 'file troppo grande (al massimo %d MB)' % (MAX_SCORE_BYTES // (1024 * 1024)), 'xml')
    try:
        text = raw.decode('utf-8')
    except UnicodeDecodeError:
        raise ScoreError(400, 'il file deve essere in UTF-8', 'xml')
    low = text.lower()
    if '<!doctype' in low or '<!entity' in low:
        raise ScoreError(400, 'il file contiene dichiarazioni DOCTYPE/ENTITY non ammesse', 'xml')
    try:
        root = ET.fromstring(raw)
    except (ET.ParseError, ValueError) as e:
        raise ScoreError(400, 'XML non ben formato: %s' % e, 'xml')
    if root.tag != 'score-partwise':
        raise ScoreError(400, 'non è un MusicXML score-partwise', 'xml')
    t = root.find('.//time')
    beats, beat_type = ((t.findtext('beats') or '').strip(), (t.findtext('beat-type') or '').strip()) if t is not None else ('', '')
    if not (beats.isdigit() and beat_type.isdigit() and int(beats) > 0 and int(beat_type) > 0):
        raise ScoreError(400, 'manca il tempo in chiave o non è un tempo semplice (come 4/4, 3/4, 6/8)', 'xml')
    bpb = int(beats) * 4 / int(beat_type)
    if bpb != int(bpb) or not 1 <= bpb <= 16:
        raise ScoreError(400, 'il tempo %s/%s non ha un numero intero di quarti per battuta' % (beats, beat_type), 'xml')
    title = (root.findtext('movement-title') or root.findtext('work/work-title') or '').strip() or None
    tempo = None
    for snd in root.iter('sound'):
        try:
            v = float(snd.get('tempo', ''))
        except ValueError:
            continue
        if v > 0:
            tempo = v
            break
    return {'title': title, 'beats': int(beats), 'beat_type': int(beat_type), 'beats_per_bar': int(bpb), 'tempo': tempo}


class ScoreStore:
    """Spartiti importati: la riga nel DB è la copia che comanda; il file <slug>.musicxml (con <slug>.json: nome e bpm) in spartiti/miei è una copia
    in più, best effort (cartella non scrivibile = solo DB), che un clone della repo ritrova all'avvio (import_scores)."""

    KEYS = ('id', 'name', 'category', 'bpm', 'timeSig', 'beatsPerBar', 'filename', 'at')

    def __init__(self, db, directory):
        self.db = db
        self.dir = directory

    def list(self):
        with self.db.read() as con:
            rows = con.execute('SELECT id, name, category, bpm, time_sig, beats_per_bar, filename, at FROM scores ORDER BY rowid').fetchall()
        return [dict(zip(self.KEYS, r)) for r in rows]

    def read(self, sid):
        with self.db.read() as con:
            row = con.execute('SELECT xml FROM scores WHERE id = ?', (sid,)).fetchone()
        return bytes(row[0]) if row else None

    def _paths(self, sid):
        return os.path.join(self.dir, sid + '.musicxml'), os.path.join(self.dir, sid + '.json')

    def create(self, name, raw, bpm=None, filename=None):
        """Valida e salva. Ritorna i metadati (con file = percorso o None, e fileError se il file non si è potuto scrivere). Mai sovrascrive."""
        meta = parse_score(raw)
        name = check_name(name)
        if bpm is None:
            bpm = clamp_bpm(meta['tempo']) if meta['tempo'] else SCORE_BPM_DEFAULT
        elif isinstance(bpm, bool) or not isinstance(bpm, (int, float)) or not math.isfinite(bpm) or not SCORE_BPM_MIN <= bpm <= SCORE_BPM_MAX:
            raise ScoreError(400, 'bpm di partenza non valido (da %d a %d)' % (SCORE_BPM_MIN, SCORE_BPM_MAX), 'bpm')
        bpm = int(round(bpm))
        filename = filename[:200] if isinstance(filename, str) else None
        sid, key = slugify(name), name.casefold()
        time_sig = '%d/%d' % (meta['beats'], meta['beat_type'])
        with self.db.write() as con:
            if con.execute('SELECT 1 FROM scores WHERE name_key = ?', (key,)).fetchone():
                raise ScoreError(409, 'esiste già uno spartito importato chiamato «%s»' % name, 'name')
            if con.execute('SELECT 1 FROM scores WHERE id = ?', (sid,)).fetchone():
                raise ScoreError(409, 'esiste già uno spartito importato con un nome che dà lo stesso file (%s): scegli un nome diverso' % sid, 'name')
            tomb = con.execute('SELECT 1 FROM score_tombstones WHERE id = ?', (sid,)).fetchone()
            if not tomb and os.path.exists(self._paths(sid)[0]):
                raise ScoreError(409, 'in spartiti/miei c\'è già un file %s.musicxml che non è nel database: scegli un nome diverso' % sid, 'file')
            at = time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())
            con.execute('INSERT INTO scores (id, name, name_key, category, bpm, time_sig, beats_per_bar, filename, xml, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
                        (sid, name, key, SCORE_CATEGORY, bpm, time_sig, meta['beats_per_bar'], filename, raw, at))
            con.execute('DELETE FROM score_tombstones WHERE id = ?', (sid,))
        out = {'id': sid, 'name': name, 'category': SCORE_CATEGORY, 'bpm': bpm, 'timeSig': time_sig, 'beatsPerBar': meta['beats_per_bar'], 'filename': filename, 'at': at}
        try:
            os.makedirs(self.dir, exist_ok=True)
            xml_path, side_path = self._paths(sid)
            side = json.dumps({'name': name, 'bpm': bpm, 'category': SCORE_CATEGORY}, ensure_ascii=False, indent=2).encode('utf-8')
            for path, data in ((xml_path, raw), (side_path, side)):
                with open(path + '.tmp', 'wb') as f:
                    f.write(data)
                os.replace(path + '.tmp', path)
            out['file'] = 'spartiti/miei/%s.musicxml' % sid
        except OSError as e:
            warn('spartito %s salvato solo nel database, file non scritto in %s: %s' % (sid, self.dir, e))
            out['file'], out['fileError'] = None, 'non ho potuto scrivere in %s (%s): lo spartito resta nel database' % (self.dir, e.strerror or e)
        return out

    def delete(self, sid):
        """Toglie la riga e i file. Se un file non si può togliere (cartella di sola lettura) lascia una lapide, così all'avvio non rientra. False se non c'era."""
        with self.db.write() as con:
            if not con.execute('SELECT 1 FROM scores WHERE id = ?', (sid,)).fetchone():
                return False
            con.execute('DELETE FROM scores WHERE id = ?', (sid,))
            stuck = False
            for path in self._paths(sid):
                try:
                    os.remove(path)
                except FileNotFoundError:
                    pass
                except OSError as e:
                    stuck = True
                    warn('file %s non eliminato (%s): resta in spartiti/miei ma non verrà reimportato' % (path, e))
            if stuck:
                con.execute('INSERT OR IGNORE INTO score_tombstones (id) VALUES (?)', (sid,))
        return True


def import_scores(db, directory):
    """Importa nel DB i file <slug>.musicxml di spartiti/miei che mancano (nome e bpm da <slug>.json se c'è, altrimenti dal titolo del file e da <sound tempo>).
    Idempotente: ciò che il DB ha già non cambia; salta (con un avviso) file con nome non valido, collegamenti simbolici, file non validi o eliminati senza poterli togliere. Ritorna {imported, skipped}."""
    report = {'imported': 0, 'skipped': 0}
    try:
        names = sorted(os.listdir(directory))
    except OSError:
        return report
    with db.write() as con:
        tomb = {r[0] for r in con.execute('SELECT id FROM score_tombstones')}
        known = {r[0] for r in con.execute('SELECT id FROM scores')}
        keys = {r[0] for r in con.execute('SELECT name_key FROM scores')}
        for fname in names:
            if not fname.endswith('.musicxml'):
                continue
            sid, path = fname[:-len('.musicxml')], os.path.join(directory, fname)
            if sid in known or sid in tomb:
                continue
            try:
                if os.path.islink(path) or not os.path.isfile(path):
                    raise ScoreError(400, 'è un collegamento simbolico o non è un file')
                if not valid_score_id(sid):
                    raise ScoreError(400, 'il nome del file deve essere minuscolo, con solo lettere, numeri e trattini')
                raw = _read_limited(path, MAX_SCORE_BYTES)
                meta = parse_score(raw)
            except (OSError, ValueError, ScoreError) as e:
                report['skipped'] += 1
                warn('spartito %s non importato (il file resta dov\'è): %s' % (fname, getattr(e, 'message', e)))
                continue
            try:
                with open(os.path.join(directory, sid + '.json'), encoding='utf-8') as f:
                    side = json.load(f)
                if not isinstance(side, dict):
                    side = {}
            except (OSError, ValueError):
                side = {}
            base = (clean_name(side.get('name')) or clean_name(meta['title']) or sid.replace('-', ' '))[:SCORE_NAME_MAX].strip() or sid
            name, n = base, 1
            while name.casefold() in keys:
                n += 1
                suffix = ' (%d)' % n
                name = base[:SCORE_NAME_MAX - len(suffix)].strip() + suffix
            sbpm = side.get('bpm')
            if isinstance(sbpm, (int, float)) and not isinstance(sbpm, bool) and math.isfinite(sbpm):
                bpm = clamp_bpm(sbpm)
            else:
                bpm = clamp_bpm(meta['tempo']) if meta['tempo'] else SCORE_BPM_DEFAULT
            con.execute('INSERT INTO scores (id, name, name_key, category, bpm, time_sig, beats_per_bar, filename, xml, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
                        (sid, name, name.casefold(), SCORE_CATEGORY, bpm, '%d/%d' % (meta['beats'], meta['beat_type']), meta['beats_per_bar'], fname, raw, time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())))
            keys.add(name.casefold())
            report['imported'] += 1
    return report


class Handler(SimpleHTTPRequestHandler):
    store = None
    runs = None
    scores = None

    def _send(self, status, body=b'', etag=None, ctype='application/json'):
        self.send_response(status)
        self.send_header('Content-Type', ctype)
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        if etag:
            self.send_header('ETag', etag)
        self.end_headers()
        if self.command != 'HEAD':
            self.wfile.write(body)

    def end_headers(self):
        # File statici: il browser li riconvalida a ogni ricarico (304 se non cambiati), così dopo un aggiornamento non resta la pagina vecchia.
        if not self._is_api() and 'Cache-Control' not in self._headers_buffer_names():
            self.send_header('Cache-Control', 'no-cache')
        super().end_headers()

    def _headers_buffer_names(self):
        return [l.split(b':', 1)[0].decode() for l in getattr(self, '_headers_buffer', []) if b':' in l]

    def _json(self, status, obj, etag=None):
        return self._send(status, json.dumps(obj, ensure_ascii=False).encode(), etag)

    def _bad(self, msg):
        return self._json(HTTPStatus.BAD_REQUEST, {'error': msg})

    def _is_api(self):
        return self.path.split('?', 1)[0].startswith('/api/')

    def _reserved(self):
        # Cartelle e file che non vanno serviti: nascosti (.git), dati, script Python, database. Si controlla il percorso già risolto, quindi %2e e .. non aggirano.
        rel = os.path.relpath(self.translate_path(self.path), ROOT)
        parts = rel.split(os.sep)
        return (parts[0] == '..' or any(p.startswith('.') and p != '.' for p in parts) or parts[0] == 'data' or rel.endswith('.py')
                or any(p.endswith(('.db', '.db-wal', '.db-shm')) or '.db.corrotto-' in p for p in parts))

    def _run_id(self, path):
        rid = urllib.parse.unquote(path[len(RUNS_API) + 1:])
        if not RUN_ID.fullmatch(rid):
            self._bad('id prova non valido')
            return None
        return rid

    def _score_id(self, path):
        sid = urllib.parse.unquote(path[len(SCORES_API) + 1:])
        if not valid_score_id(sid):
            self._bad('id spartito non valido')
            return None
        return sid

    def _body(self, limit):
        """Il corpo della richiesta, o None dopo aver già risposto (411 senza Content-Length, 413 se più grande di limit)."""
        try:
            n = int(self.headers.get('Content-Length', ''))
        except ValueError:
            self._json(HTTPStatus.LENGTH_REQUIRED, {'error': 'manca Content-Length'})
            return None
        if n > limit:
            # Il corpo si legge e si scarta (con un tetto) prima di rispondere: se il server chiude subito, il client può vedere EPIPE/reset invece del 413.
            left = min(n, 16 * limit)
            while left > 0:
                chunk = self.rfile.read(min(65536, left))
                if not chunk:
                    break
                left -= len(chunk)
            self.close_connection = True
            self._json(HTTPStatus.REQUEST_ENTITY_TOO_LARGE, {'error': 'troppo grande'})
            return None
        return self.rfile.read(n)

    def _json_body(self, limit):
        """Il corpo come oggetto JSON, o None dopo aver già risposto."""
        raw = self._body(limit)
        if raw is None:
            return None
        try:
            obj = json.loads(raw)
        except ValueError:
            obj = None
        if not isinstance(obj, dict):
            self._bad('serve un oggetto JSON')
            return None
        return obj

    @staticmethod
    def _valid_ids(v, limit):
        return isinstance(v, list) and len(v) <= limit and all(isinstance(i, str) and RUN_ID.fullmatch(i) for i in v)

    def _runs_page(self, query):
        def num(name, default, lo, hi):
            vals = query.get(name)
            if not vals:
                return default
            if not re.fullmatch(r'\d{1,9}', vals[-1]) or not lo <= int(vals[-1]) <= hi:
                raise ValueError(name)
            return int(vals[-1])
        try:
            limit, offset = num('limit', 20, 1, MAX_PAGE), num('offset', 0, 0, 10 ** 9)
        except ValueError as e:
            return self._bad('parametro non valido: %s' % e)
        score, mode = (query[k][-1] if query.get(k) else None for k in ('score', 'mode'))
        total, rows = self.runs.page(limit, offset, score, mode)
        return self._json(HTTPStatus.OK, {'total': total, 'limit': limit, 'offset': offset, 'runs': rows})

    def do_GET(self):
        if self._is_api():
            url = urllib.parse.urlsplit(self.path)
            path = url.path
            if path == RUNS_API:
                query = urllib.parse.parse_qs(url.query, keep_blank_values=True)
                if any(k in query for k in ('limit', 'offset', 'score', 'mode')):
                    return self._runs_page(query)
                return self._json(HTTPStatus.OK, {'ids': self.runs.ids(), 'deleted': self.runs.deleted_ids()})
            if path.startswith(RUNS_API + '/'):
                rid = self._run_id(path)
                if rid is None:
                    return
                raw = self.runs.read(rid)
                return self._send(HTTPStatus.OK, raw) if raw is not None else self._json(HTTPStatus.NOT_FOUND, {'error': 'prova non trovata'})
            if path == SCORES_API:
                return self._json(HTTPStatus.OK, {'scores': self.scores.list()})
            if path.startswith(SCORES_API + '/'):
                sid = self._score_id(path)
                if sid is None:
                    return
                raw = self.scores.read(sid)
                if raw is None:
                    return self._json(HTTPStatus.NOT_FOUND, {'error': 'spartito non trovato'})
                return self._send(HTTPStatus.OK, raw, etag_of(raw), 'application/xml; charset=utf-8')
            if path != API:
                return self._json(HTTPStatus.NOT_FOUND, {'error': 'non trovato'})
            raw, etag = self.store.read()
            return self._send(HTTPStatus.OK, raw, etag)
        if self._reserved():
            return self.send_error(HTTPStatus.NOT_FOUND)
        return super().do_GET()

    def do_HEAD(self):
        if self._is_api() or self._reserved():
            return self.send_error(HTTPStatus.NOT_FOUND)
        return super().do_HEAD()

    def do_PUT(self):
        path = self.path.split('?', 1)[0]
        if path.startswith(RUNS_API + '/'):
            return self._put_run(path)
        if path != API:
            return self._json(HTTPStatus.NOT_FOUND, {'error': 'non trovato'})
        etag = self.headers.get('If-Match')
        if not etag:
            return self._json(HTTPStatus.PRECONDITION_REQUIRED, {'error': 'manca If-Match'})
        raw = self._body(MAX_BYTES)
        if raw is None:
            return
        if not is_object(raw):
            return self._bad('serve un oggetto JSON')
        ok, current = self.store.write_if_match(raw, etag)
        if not ok:
            return self._json(HTTPStatus.PRECONDITION_FAILED, {'error': 'dati cambiati da un altro dispositivo'}, current)
        return self._send(HTTPStatus.OK, b'{}', current)

    def _put_run(self, path):
        rid = self._run_id(path)
        if rid is None:
            return
        raw = self._body(MAX_RUN_BYTES)
        if raw is None:
            return
        if not is_object(raw):
            return self._bad('serve un oggetto JSON')
        state = self.runs.create(rid, raw)
        if state == 'gone':
            return self._json(HTTPStatus.GONE, {'error': 'prova cancellata'})
        return self._send(HTTPStatus.CREATED if state == 'created' else HTTPStatus.OK, b'{}')

    def do_POST(self):
        path = self.path.split('?', 1)[0]
        if path == SCORES_API:
            return self._post_score()
        if path == RUNS_API + '/fetch':
            return self._fetch_runs()
        if path == RUNS_API + '/batch':
            return self._batch_runs()
        return self._no_method()

    def _post_score(self):
        """{"name", "xml", "bpm"?, "filename"?} -> 201 con i metadati. Il server controlla tutto da solo (nome, XML, slug del file, bpm, tempo letto dal file)."""
        obj = self._json_body(MAX_SCORE_BODY)
        if obj is None:
            return
        xml = obj.get('xml')
        if not isinstance(xml, str) or not xml.strip():
            return self._json(HTTPStatus.BAD_REQUEST, {'error': 'manca il file MusicXML (xml)', 'field': 'xml'})
        try:
            raw = xml.encode('utf-8')
            res = self.scores.create(obj.get('name'), raw, obj.get('bpm'), obj.get('filename'))
        except UnicodeEncodeError:
            return self._json(HTTPStatus.BAD_REQUEST, {'error': 'il file contiene caratteri non validi', 'field': 'xml'})
        except ScoreError as e:
            body = {'error': e.message}
            if e.field:
                body['field'] = e.field
            return self._json(e.status, body)
        return self._json(HTTPStatus.CREATED, res)

    def _fetch_runs(self):
        """{"ids": [...]} -> {"runs": {id: dettaglio}, "missing": [id mancanti o cancellati]}. Il dettaglio è quello salvato, non ricodificato."""
        obj = self._json_body(MAX_FETCH_BYTES)
        if obj is None:
            return
        ids = obj.get('ids')
        if not self._valid_ids(ids, MAX_BATCH_IDS):
            return self._bad('serve ids: al massimo %d id di prova validi' % MAX_BATCH_IDS)
        found, missing = self.runs.read_many(ids)
        body = b'{"runs":{' + b','.join(json.dumps(rid).encode() + b':' + raw for rid, raw in found.items()) + b'},"missing":' + json.dumps(missing).encode() + b'}'
        return self._send(HTTPStatus.OK, body)

    def _batch_runs(self):
        """{"put": {id: dettaglio}, "delete": [id]} -> {"created", "exists", "gone", "deleted"} (liste di id). Se qualcosa non è valido non si scrive niente."""
        obj = self._json_body(MAX_BATCH_BYTES)
        if obj is None:
            return
        put, delete = obj.get('put', {}), obj.get('delete', [])
        if not isinstance(put, dict) or not self._valid_ids(list(put), MAX_BATCH_IDS) or not self._valid_ids(delete, MAX_BATCH_DELETE):
            return self._bad('put: oggetto id -> prova (al massimo %d), delete: lista di id (al massimo %d), tutti id di prova validi' % (MAX_BATCH_IDS, MAX_BATCH_DELETE))
        raws = {}
        for rid, run in put.items():
            raw = json.dumps(run, separators=(',', ':'), ensure_ascii=False).encode()
            if not isinstance(run, dict) or len(raw) > MAX_RUN_BYTES:
                return self._bad('prova %s non valida o troppo grande' % rid)
            raws[rid] = raw
        return self._json(HTTPStatus.OK, self.runs.batch(raws, delete))

    def do_DELETE(self):
        path = self.path.split('?', 1)[0]
        if path.startswith(SCORES_API + '/'):
            sid = self._score_id(path)
            if sid is None:
                return
            if not self.scores.delete(sid):
                return self._json(HTTPStatus.NOT_FOUND, {'error': 'spartito non trovato'})
            return self._send(HTTPStatus.OK, b'{}')
        if not path.startswith(RUNS_API + '/'):
            return self._no_method()
        rid = self._run_id(path)
        if rid is None:
            return
        self.runs.delete(rid)
        return self._send(HTTPStatus.OK, b'{}')

    def _no_method(self):
        if self._is_api():
            return self._json(HTTPStatus.METHOD_NOT_ALLOWED, {'error': 'metodo non permesso'})
        return self.send_error(HTTPStatus.NOT_IMPLEMENTED)

    do_PATCH = _no_method


def split_data(data):
    """--data: cartella dei dati, oppure il vecchio file progress.json (allora i dati stanno nella sua cartella). Ritorna (cartella, percorso del vecchio progress.json)."""
    data = os.path.abspath(data)
    if data.endswith('.json'):
        return os.path.dirname(data), data
    return data, os.path.join(data, LEGACY_PROGRESS)


def open_data(data, force_import=False):
    """Apre il DB (creandolo), importa i vecchi file se non l'ha già fatto. Ritorna il Database."""
    directory, legacy_progress = split_data(data)
    db = Database(directory)
    if force_import or db.meta('legacy_imported') is None:
        report = import_legacy(db, directory, legacy_progress)
        if report['progress'] or report['runs'] or report['deleted'] or report['skipped']:
            info('importati dai vecchi file: progressi %s, %d prove, %d lapidi, %d saltati (i vecchi file non sono stati toccati)' % ('sì' if report['progress'] else 'no', report['runs'], report['deleted'], report['skipped']))
    return db


def make_server(host, port, data, force_import=False, scores_dir=None):
    db = open_data(data, force_import)
    scores_dir = scores_dir or SCORES_DIR
    report = import_scores(db, scores_dir)
    if report['imported'] or report['skipped']:
        info('spartiti da %s: %d importati nel database, %d saltati' % (scores_dir, report['imported'], report['skipped']))
    handler = type('PianotrainerHandler', (Handler,), {'store': Store(db), 'runs': RunStore(db), 'scores': ScoreStore(db, scores_dir)})
    httpd = ThreadingHTTPServer((host, port), partial(handler, directory=ROOT))
    httpd.db = db
    return httpd


if __name__ == '__main__':
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--host', default='127.0.0.1')
    ap.add_argument('--port', type=int, default=8000)
    ap.add_argument('--data', default=DEFAULT_DATA, help='cartella dei dati (default: data/); un percorso che finisce in .json è il vecchio progress.json: il DB sta nella sua cartella')
    ap.add_argument('--scores', default=SCORES_DIR, help='cartella dei file degli spartiti importati (default: spartiti/miei)')
    ap.add_argument('--import-legacy', action='store_true', help='reimporta i vecchi file JSON (progress.json, runs/) aggiungendo ciò che manca al DB')
    a = ap.parse_args()
    httpd = make_server(a.host, a.port, a.data, a.import_legacy, a.scores)
    print('Pianotrainer su http://%s:%d  (dati in %s)' % (a.host, a.port, httpd.db.path))
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
