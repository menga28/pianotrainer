#!/usr/bin/env python3
"""Server di Pianotrainer: serve i file della cartella e salva i progressi in un JSON.

    python3 server.py                      # http://localhost:8000, dati in data/progress.json
    python3 server.py --host 0.0.0.0       # raggiungibile anche dalle altre macchine della rete

Nessun login: chi raggiunge il server può leggere e scrivere i progressi. Per questo di default ascolta
solo su 127.0.0.1. Il server non conosce il formato dei progressi (lo valida la pagina, trainer.js): tiene
un oggetto JSON e usa l'ETag per accorgersi di due macchine che scrivono insieme (PUT con If-Match).

Il dettaglio di ogni prova (note, tasti, registro) sta a parte, un file immutabile per prova in
data/runs/<id>.json (GET /api/runs = elenco degli id e di quelli cancellati, GET e PUT /api/runs/<id>): così
i progressi restano piccoli e le prove possono essere quante si vuole. Anche qui il formato lo conosce la pagina.
DELETE /api/runs/<id> toglie il file e lascia data/runs/<id>.deleted (la «lapide»): da allora quell'id non si
può più creare (PUT = 410) e le altre macchine, leggendo l'elenco, tolgono la loro copia invece di rimandarla.
"""
import argparse
import hashlib
import json
import os
import re
import tempfile
import threading
from functools import partial
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

ROOT = os.path.dirname(os.path.abspath(__file__))
DEFAULT_DATA = os.path.join(ROOT, 'data', 'progress.json')
API = '/api/progress'
RUNS_API = '/api/runs'
MAX_BYTES = 2 * 1024 * 1024
MAX_RUN_BYTES = 1024 * 1024
RUN_ID = re.compile(r'\d{10,14}-(wait|timed)-[0-9a-f]{8}')
NONE_ETAG = '"none"'


def etag_of(raw):
    return '"%s"' % hashlib.sha1(raw).hexdigest()[:16]


class Store:
    """Il file dei progressi: lettura e scrittura atomica, controllo ETag sotto lock."""

    def __init__(self, path):
        self.path = path
        self.lock = threading.Lock()

    def _read_unlocked(self):
        try:
            with open(self.path, 'rb') as f:
                raw = f.read()
            if not isinstance(json.loads(raw), dict):
                raise ValueError('non è un oggetto')
            return raw, etag_of(raw)
        except FileNotFoundError:
            return b'{}', NONE_ETAG
        except (ValueError, OSError):
            # File rovinato (modificato a mano o scrittura interrotta): si riparte vuoti, il file vecchio resta finché non si scrive.
            return b'{}', NONE_ETAG

    def read(self):
        with self.lock:
            return self._read_unlocked()

    def write_if_match(self, raw, etag):
        """Scrive raw se etag è quello attuale. Ritorna (scritto, etag_attuale_o_nuovo)."""
        with self.lock:
            _, current = self._read_unlocked()
            if etag != current:
                return False, current
            os.makedirs(os.path.dirname(self.path), exist_ok=True)
            fd, tmp = tempfile.mkstemp(dir=os.path.dirname(self.path), prefix='.progress-', suffix='.tmp')
            try:
                with os.fdopen(fd, 'wb') as f:
                    f.write(raw)
                os.replace(tmp, self.path)
            except BaseException:
                if os.path.exists(tmp):
                    os.unlink(tmp)
                raise
            return True, etag_of(raw)


class RunStore:
    """Le prove: un file <id>.json per prova, mai riscritto (stesso id = stessa prova). Una prova cancellata lascia <id>.deleted e non si ricrea."""

    def __init__(self, directory):
        self.dir = directory

    def _names(self, suffix):
        try:
            names = os.listdir(self.dir)
        except FileNotFoundError:
            return []
        return sorted(n[:-len(suffix)] for n in names if n.endswith(suffix) and RUN_ID.fullmatch(n[:-len(suffix)]))

    def deleted_ids(self):
        return self._names('.deleted')

    def ids(self):
        gone = set(self.deleted_ids())
        return [i for i in self._names('.json') if i not in gone]

    def is_deleted(self, rid):
        return os.path.exists(os.path.join(self.dir, rid + '.deleted'))

    def read(self, rid):
        if self.is_deleted(rid):
            return None
        try:
            with open(os.path.join(self.dir, rid + '.json'), 'rb') as f:
                return f.read()
        except FileNotFoundError:
            return None

    def create(self, rid, raw):
        """Crea il file se non esiste (atomico: scrive in un temporaneo e lo aggancia con link). Ritorna 'created', 'exists' o 'gone' (cancellata)."""
        if self.is_deleted(rid):
            return 'gone'
        os.makedirs(self.dir, exist_ok=True)
        fd, tmp = tempfile.mkstemp(dir=self.dir, prefix='.run-', suffix='.tmp')
        path = os.path.join(self.dir, rid + '.json')
        try:
            with os.fdopen(fd, 'wb') as f:
                f.write(raw)
            try:
                os.link(tmp, path)
            except FileExistsError:
                return 'exists'
            if self.is_deleted(rid):
                # cancellata proprio mentre si scriveva: la lapide vince
                self._unlink(path)
                return 'gone'
            return 'created'
        finally:
            self._unlink(tmp)

    def delete(self, rid):
        """Lascia la lapide (prima, così nessuno la ricrea nel frattempo) e toglie il file. Si può ripetere, anche se la prova non c'era."""
        os.makedirs(self.dir, exist_ok=True)
        with open(os.path.join(self.dir, rid + '.deleted'), 'ab'):
            pass
        self._unlink(os.path.join(self.dir, rid + '.json'))

    @staticmethod
    def _unlink(path):
        try:
            os.unlink(path)
        except FileNotFoundError:
            pass


class Handler(SimpleHTTPRequestHandler):
    store = None
    runs = None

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

    def _is_api(self):
        return self.path.split('?', 1)[0].startswith('/api/')

    def _reserved(self):
        # Cartelle e file che non vanno serviti: nascosti (.git), dati, script Python. Si controlla il percorso già risolto, quindi %2e e .. non aggirano.
        rel = os.path.relpath(self.translate_path(self.path), ROOT)
        parts = rel.split(os.sep)
        return parts[0] == '..' or any(p.startswith('.') and p != '.' for p in parts) or parts[0] == 'data' or rel.endswith('.py')

    def _run_id(self, path):
        rid = path[len(RUNS_API) + 1:]
        if not RUN_ID.fullmatch(rid):
            self._send(HTTPStatus.BAD_REQUEST, b'{"error":"id prova non valido"}')
            return None
        return rid

    def _body(self, limit):
        """Il corpo della richiesta, o None dopo aver già risposto (411 senza Content-Length, 413 se più grande di limit)."""
        try:
            n = int(self.headers.get('Content-Length', ''))
        except ValueError:
            self._send(HTTPStatus.LENGTH_REQUIRED, b'{"error":"manca Content-Length"}')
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
            self._send(HTTPStatus.REQUEST_ENTITY_TOO_LARGE, b'{"error":"troppo grande"}')
            return None
        return self.rfile.read(n)

    def do_GET(self):
        if self._is_api():
            path = self.path.split('?', 1)[0]
            if path == RUNS_API:
                return self._send(HTTPStatus.OK, json.dumps({'ids': self.runs.ids(), 'deleted': self.runs.deleted_ids()}).encode())
            if path.startswith(RUNS_API + '/'):
                rid = self._run_id(path)
                if rid is None:
                    return
                raw = self.runs.read(rid)
                return self._send(HTTPStatus.OK, raw) if raw is not None else self._send(HTTPStatus.NOT_FOUND, b'{"error":"prova non trovata"}')
            if path != API:
                return self._send(HTTPStatus.NOT_FOUND, b'{"error":"non trovato"}')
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
            return self._send(HTTPStatus.NOT_FOUND, b'{"error":"non trovato"}')
        etag = self.headers.get('If-Match')
        if not etag:
            return self._send(HTTPStatus.PRECONDITION_REQUIRED, b'{"error":"manca If-Match"}')
        raw = self._body(MAX_BYTES)
        if raw is None:
            return
        try:
            if not isinstance(json.loads(raw), dict):
                raise ValueError('non è un oggetto')
        except ValueError:
            return self._send(HTTPStatus.BAD_REQUEST, b'{"error":"serve un oggetto JSON"}')
        ok, current = self.store.write_if_match(raw, etag)
        if not ok:
            return self._send(HTTPStatus.PRECONDITION_FAILED, b'{"error":"dati cambiati da un altro dispositivo"}', current)
        return self._send(HTTPStatus.OK, b'{}', current)

    def _put_run(self, path):
        rid = self._run_id(path)
        if rid is None:
            return
        raw = self._body(MAX_RUN_BYTES)
        if raw is None:
            return
        try:
            if not isinstance(json.loads(raw), dict):
                raise ValueError('non è un oggetto')
        except ValueError:
            return self._send(HTTPStatus.BAD_REQUEST, b'{"error":"serve un oggetto JSON"}')
        state = self.runs.create(rid, raw)
        if state == 'gone':
            return self._send(HTTPStatus.GONE, b'{"error":"prova cancellata"}')
        return self._send(HTTPStatus.CREATED if state == 'created' else HTTPStatus.OK, b'{}')

    def do_DELETE(self):
        path = self.path.split('?', 1)[0]
        if not path.startswith(RUNS_API + '/'):
            return self._no_method()
        rid = self._run_id(path)
        if rid is None:
            return
        self.runs.delete(rid)
        return self._send(HTTPStatus.OK, b'{}')

    def _no_method(self):
        if self._is_api():
            return self._send(HTTPStatus.METHOD_NOT_ALLOWED, b'{"error":"metodo non permesso"}')
        return self.send_error(HTTPStatus.NOT_IMPLEMENTED)

    do_POST = do_PATCH = _no_method


def make_server(host, port, data_file):
    runs = RunStore(os.path.join(os.path.dirname(os.path.abspath(data_file)), 'runs'))
    handler = type('PianotrainerHandler', (Handler,), {'store': Store(data_file), 'runs': runs})
    return ThreadingHTTPServer((host, port), partial(handler, directory=ROOT))


if __name__ == '__main__':
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--host', default='127.0.0.1')
    ap.add_argument('--port', type=int, default=8000)
    ap.add_argument('--data', default=DEFAULT_DATA, help='file JSON dei progressi (default: data/progress.json)')
    a = ap.parse_args()
    httpd = make_server(a.host, a.port, a.data)
    print('Pianotrainer su http://%s:%d  (progressi in %s)' % (a.host, a.port, a.data))
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
