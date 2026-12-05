# Esegui con: python3 test_server.py
import hashlib
import json
import os
import sqlite3
import tempfile
import threading
import unittest
import urllib.error
import urllib.parse
import urllib.request

import server

server.Handler.log_message = lambda *args: None

RID = '1796377200000-timed-0a1b2c3d'


def rid_at(n, mode='timed', h='0a1b2c3d'):
    """Id valido e ordinato per n (millisecondi)."""
    return '%013d-%s-%s' % (1796377200000 + n, mode, h)


class Base(unittest.TestCase):
    """Un server su una cartella temporanea: self.data = progress.json (il file della vecchia versione, ora solo da importare), il DB gli sta accanto."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = os.path.join(self.tmp.name, 'sub')
        self.data = os.path.join(self.dir, 'progress.json')
        self.db = os.path.join(self.dir, 'pianotrainer.db')
        self.scores_dir = os.path.join(self.tmp.name, 'miei')
        self.warnings, self.infos = [], []
        self._warn, self._info = server.warn, server.info
        server.warn, server.info = self.warnings.append, self.infos.append
        self.httpd = None
        self.start()

    def tearDown(self):
        self.stop()
        server.warn, server.info = self._warn, self._info
        self.tmp.cleanup()

    def start(self, data=None):
        self.httpd = server.make_server('127.0.0.1', 0, data or self.data, scores_dir=self.scores_dir)
        self.base = 'http://127.0.0.1:%d' % self.httpd.server_address[1]
        threading.Thread(target=self.httpd.serve_forever, kwargs={'poll_interval': 0.01}, daemon=True).start()

    def stop(self):
        if self.httpd:
            self.httpd.shutdown()
            self.httpd.server_close()
            self.httpd = None

    def restart(self, data=None):
        self.stop()
        self.start(data)

    def req(self, method, path, body=None, headers=None):
        r = urllib.request.Request(self.base + path, data=body, method=method, headers=headers or {})
        try:
            with urllib.request.urlopen(r) as resp:
                return resp.status, resp.read(), resp.headers
        except urllib.error.HTTPError as e:
            with e:
                return e.code, e.read(), e.headers

    def put(self, obj, etag, raw=None):
        body = raw if raw is not None else json.dumps(obj).encode()
        h = {'Content-Type': 'application/json'}
        if etag is not None:
            h['If-Match'] = etag
        return self.req('PUT', '/api/progress', body, h)

    def put_run(self, rid, obj=None, raw=None):
        body = raw if raw is not None else json.dumps(obj).encode()
        return self.req('PUT', '/api/runs/' + rid, body, {'Content-Type': 'application/json'})

    def post(self, path, obj=None, raw=None):
        body = raw if raw is not None else json.dumps(obj).encode()
        return self.req('POST', path, body, {'Content-Type': 'application/json'})

    def getj(self, path):
        st, body, _ = self.req('GET', path)
        return st, json.loads(body)

    def run_obj(self, i, score='S', mode='timed', **extra):
        o = {'score': score, 'mode': mode, 'percent': 50 + i % 50, 'stars': i % 4, 'bpm': 60 if mode == 'timed' else None, 'at': '2026-12-0%dT10:00:00.000Z' % (1 + i % 9),
             'fromBeat': 0, 'beatsPerBar': 2, 'notes': [{'i': 0}], 'events': [], 'log': []}
        o.update(extra)
        return o

    def sql(self, query, args=()):
        con = sqlite3.connect(self.db)
        try:
            return con.execute(query, args).fetchall()
        finally:
            con.close()


class ServerTest(Base):
    def test_primo_get_vuoto(self):
        st, body, h = self.req('GET', '/api/progress')
        self.assertEqual(st, 200)
        self.assertEqual(json.loads(body), {})
        self.assertTrue(h['ETag'])
        self.assertIn('no-store', h['Cache-Control'])

    def test_put_e_get(self):
        _, _, h = self.req('GET', '/api/progress')
        st, _, h2 = self.put({'version': 1, 'records': {}, 'history': []}, h['ETag'])
        self.assertEqual(st, 200)
        st, body, h3 = self.req('GET', '/api/progress')
        self.assertEqual(json.loads(body), {'version': 1, 'records': {}, 'history': []})
        self.assertEqual(h3['ETag'], h2['ETag'])
        self.assertNotEqual(h3['ETag'], h['ETag'])
        self.assertTrue(os.path.exists(self.db))
        self.assertFalse(os.path.exists(self.data), 'i progressi vanno nel DB: il vecchio JSON non si riscrive')

    def test_put_senza_if_match_rifiutato(self):
        st, _, _ = self.put({'a': 1}, None)
        self.assertEqual(st, 428)
        self.assertEqual(self.getj('/api/progress')[1], {})

    def test_put_con_etag_vecchio_rifiutato_e_dati_intatti(self):
        _, _, h0 = self.req('GET', '/api/progress')
        self.assertEqual(self.put({'v': 1}, h0['ETag'])[0], 200)
        st, _, h = self.put({'v': 2}, h0['ETag'])
        self.assertEqual(st, 412)
        self.assertTrue(h['ETag'])
        self.assertEqual(json.loads(self.req('GET', '/api/progress')[1]), {'v': 1})

    def test_put_non_json_o_non_oggetto(self):
        _, _, h = self.req('GET', '/api/progress')
        self.assertEqual(self.put(None, h['ETag'], raw=b'non json')[0], 400)
        self.assertEqual(self.put(None, h['ETag'], raw=b'[1,2]')[0], 400)
        self.assertEqual(self.put(None, h['ETag'], raw=b'')[0], 400)
        self.assertEqual(self.getj('/api/progress')[1], {})

    def test_put_troppo_grande(self):
        _, _, h = self.req('GET', '/api/progress')
        big = json.dumps({'x': 'a' * (server.MAX_BYTES + 1)}).encode()
        self.assertEqual(self.put(None, h['ETag'], raw=big)[0], 413)
        self.assertEqual(self.getj('/api/progress')[1], {})

    def test_progressi_restano_dopo_il_riavvio(self):
        _, _, h = self.req('GET', '/api/progress')
        raw = b'{"version": 1,  "records": {}}'
        st, _, h2 = self.put(None, h['ETag'], raw=raw)
        self.assertEqual(st, 200)
        self.restart()
        st, body, h3 = self.req('GET', '/api/progress')
        self.assertEqual((body, h3['ETag']), (raw, h2['ETag']))

    def test_file_statici(self):
        st, body, _ = self.req('GET', '/index.html')
        self.assertEqual(st, 200)
        self.assertIn(b'Pianotrainer', body)
        self.assertEqual(self.req('GET', '/trainer.js')[0], 200)

    def test_ogni_file_della_pagina_e_servito(self):
        # stile e script citati da index.html (style.css, js/, trainer/, vendor/) devono esistere e arrivare con 200: una divisione in file sbagliata non deve passare inosservata
        import re
        html = self.req('GET', '/index.html')[1].decode('utf-8')
        refs = re.findall(r'<script src="([^"]+)"', html) + re.findall(r'<link rel="stylesheet" href="([^"]+)"', html)
        self.assertGreater(len(refs), 40)
        for ref in refs:
            st, body, h = self.req('GET', '/' + ref)
            self.assertEqual(st, 200, ref)
            self.assertGreater(len(body), 0, ref)
        self.assertIn('text/css', self.req('GET', '/style.css')[2].get('Content-Type', ''))

    def test_file_statici_si_riconvalidano_a_ogni_ricarico(self):
        for path in ['/index.html', '/trainer.js']:
            self.assertEqual(self.req('GET', path)[2].get('Cache-Control'), 'no-cache', path)

    def test_file_riservati_non_serviti(self):
        for path in ['/server.py', '/test_server.py', '/.git/config', '/data/progress.json', '/data/pianotrainer.db', '/%2egit/config', '/spartiti/../server.py', '/pianotrainer.db', '/pianotrainer.db-wal']:
            self.assertEqual(self.req('GET', path)[0], 404, path)

    def test_altri_metodi_su_api(self):
        self.assertEqual(self.req('POST', '/api/progress', b'{}')[0], 405)
        self.assertEqual(self.req('DELETE', '/api/progress')[0], 405)
        self.assertEqual(self.req('GET', '/api/altro')[0], 404)

    # ---- /api/runs: una prova = una riga immutabile, il dettaglio è un oggetto JSON che il server non interpreta (legge solo qualche campo del riepilogo)
    def test_prove_elenco_vuoto(self):
        st, body, h = self.req('GET', '/api/runs')
        self.assertEqual(st, 200)
        self.assertEqual(json.loads(body), {'ids': [], 'deleted': []})
        self.assertIn('no-store', h['Cache-Control'])

    def test_prova_crea_legge_e_non_si_sovrascrive(self):
        raw = b'{"score":  "A", "n": 1}'
        st, _, _ = self.put_run(RID, raw=raw)
        self.assertEqual(st, 201)
        self.assertEqual(self.req('GET', '/api/runs/' + RID)[1], raw, 'il dettaglio torna com\'è stato inviato')
        self.assertEqual(json.loads(self.req('GET', '/api/runs')[1]), {'ids': [RID], 'deleted': []})
        st, _, _ = self.put_run(RID, {'score': 'A', 'n': 2})
        self.assertEqual(st, 200)
        self.assertEqual(self.req('GET', '/api/runs/' + RID)[1], raw)

    def test_prove_nel_db_e_nessun_file_per_prova(self):
        self.put_run(RID, {'a': 1})
        self.assertEqual(self.sql('SELECT COUNT(*) FROM runs'), [(1,)])
        self.assertFalse(os.path.exists(os.path.join(self.dir, 'runs')))

    def test_prove_elenco_ordinato(self):
        ids = [rid_at(300, 'wait', 'ffffffff'), RID, rid_at(-100, 'timed', '00000000')]
        for i in ids:
            self.assertEqual(self.put_run(i, {'i': i})[0], 201)
        self.assertEqual(json.loads(self.req('GET', '/api/runs')[1])['ids'], sorted(ids))

    def test_prove_restano_dopo_il_riavvio_comprese_le_cancellate(self):
        other = rid_at(5)
        self.put_run(RID, {'a': 1})
        self.put_run(other, {'a': 2})
        self.req('DELETE', '/api/runs/' + other)
        self.restart()
        self.assertEqual(self.getj('/api/runs')[1], {'ids': [RID], 'deleted': [other]})
        self.assertEqual(self.put_run(other, {'a': 2})[0], 410)

    def test_prova_id_non_valido_e_inesistente(self):
        for bad in ('..', '..%2f..%2fprogress', 'abc', 'x' * 80, '1796377200000-altro-0a1b2c3d', '1796377200000-timed-0A1B2C3D', '1796377200000-timed-0a1b2c3d.json'):
            self.assertEqual(self.put_run(bad, {'a': 1})[0], 400, bad)
            self.assertEqual(self.req('GET', '/api/runs/' + bad)[0], 400, bad)
        self.assertEqual(self.req('GET', '/api/runs/' + RID)[0], 404)
        self.assertEqual(self.sql('SELECT COUNT(*) FROM runs'), [(0,)])

    def test_prova_corpo_non_valido_o_troppo_grande(self):
        self.assertEqual(self.put_run(RID, raw=b'non json')[0], 400)
        self.assertEqual(self.put_run(RID, raw=b'[1,2]')[0], 400)
        big = json.dumps({'x': 'a' * (server.MAX_RUN_BYTES + 1)}).encode()
        self.assertEqual(self.put_run(RID, raw=big)[0], 413)
        self.assertEqual(json.loads(self.req('GET', '/api/runs')[1]), {'ids': [], 'deleted': []})

    def test_prove_non_toccano_i_progressi_e_i_dati_non_si_servono(self):
        self.put_run(RID, {'a': 1})
        self.assertEqual(json.loads(self.req('GET', '/api/progress')[1]), {})
        self.assertEqual(self.req('GET', '/data/runs/' + RID + '.json')[0], 404)

    def test_prova_cancellata_sparisce_e_lascia_la_lapide(self):
        self.put_run(RID, {'a': 1})
        st, _, h = self.req('DELETE', '/api/runs/' + RID)
        self.assertEqual(st, 200)
        self.assertIn('no-store', h['Cache-Control'])
        self.assertEqual(self.req('GET', '/api/runs/' + RID)[0], 404)
        self.assertEqual(json.loads(self.req('GET', '/api/runs')[1]), {'ids': [], 'deleted': [RID]})
        self.assertEqual(self.sql('SELECT COUNT(*) FROM runs'), [(0,)])
        self.assertEqual(self.sql('SELECT id FROM deleted'), [(RID,)])

    def test_prova_cancellata_non_si_puo_ricreare(self):
        self.put_run(RID, {'a': 1})
        self.req('DELETE', '/api/runs/' + RID)
        self.assertEqual(self.put_run(RID, {'a': 1})[0], 410)
        self.assertEqual(json.loads(self.req('GET', '/api/runs')[1]), {'ids': [], 'deleted': [RID]})
        self.assertEqual(self.req('GET', '/api/runs/' + RID)[0], 404)

    def test_cancellare_e_idempotente_anche_senza_la_prova(self):
        self.assertEqual(self.req('DELETE', '/api/runs/' + RID)[0], 200)
        self.assertEqual(self.req('DELETE', '/api/runs/' + RID)[0], 200)
        self.assertEqual(json.loads(self.req('GET', '/api/runs')[1]), {'ids': [], 'deleted': [RID]})
        self.assertEqual(self.put_run(RID, {'a': 1})[0], 410)

    def test_cancellare_una_prova_non_tocca_le_altre_e_l_elenco_e_ordinato(self):
        other, later = rid_at(-100, 'timed', '00000000'), rid_at(100, 'wait', 'ffffffff')
        for i in (RID, other, later):
            self.put_run(i, {'i': i})
        self.req('DELETE', '/api/runs/' + later)
        self.req('DELETE', '/api/runs/' + other)
        self.assertEqual(json.loads(self.req('GET', '/api/runs')[1]), {'ids': [RID], 'deleted': sorted([other, later])})
        self.assertEqual(json.loads(self.req('GET', '/api/runs/' + RID)[1]), {'i': RID})

    def test_cancellare_id_non_valido_e_altri_metodi_ancora_vietati(self):
        for bad in ('..', '..%2f..%2fprogress', 'abc', '1796377200000-timed-0A1B2C3D', '1796377200000-timed-0a1b2c3d.json'):
            self.assertEqual(self.req('DELETE', '/api/runs/' + bad)[0], 400, bad)
        self.assertEqual(self.req('DELETE', '/api/runs')[0], 405)
        self.assertEqual(self.req('POST', '/api/runs/' + RID, b'{}')[0], 405)
        self.assertEqual(self.req('DELETE', '/api/progress')[0], 405)

    # ---- elenco paginato di riepiloghi
    def fill(self, n=25):
        """n prove: spartiti S/T alternati, modalità timed/wait, id crescenti con l'indice."""
        ids = []
        for i in range(n):
            rid = rid_at(i * 1000, 'wait' if i % 3 == 0 else 'timed', '%08x' % i)
            self.assertEqual(self.put_run(rid, self.run_obj(i, score='S' if i % 2 == 0 else 'T', mode='wait' if i % 3 == 0 else 'timed'))[0], 201)
            ids.append(rid)
        return ids

    def test_elenco_paginato_dal_piu_recente_con_totale(self):
        ids = self.fill(25)
        st, p = self.getj('/api/runs?limit=10&offset=0')
        self.assertEqual(st, 200)
        self.assertEqual((p['total'], p['limit'], p['offset']), (25, 10, 0))
        self.assertEqual([r['id'] for r in p['runs']], ids[::-1][:10])
        self.assertEqual([r['id'] for r in self.getj('/api/runs?limit=10&offset=20')[1]['runs']], ids[::-1][20:])
        p = self.getj('/api/runs?limit=10&offset=30')[1]
        self.assertEqual((p['total'], p['runs']), (25, []))
        # pagine consecutive = elenco intero, senza buchi né doppioni
        seen = []
        for off in range(0, 25, 10):
            seen += [r['id'] for r in self.getj('/api/runs?limit=10&offset=%d' % off)[1]['runs']]
        self.assertEqual(seen, ids[::-1])

    def test_elenco_paginato_riepilogo_senza_dettaglio(self):
        rid = rid_at(0)
        self.put_run(rid, self.run_obj(7, score='Scala', mode='timed', events=[{'t': 1}] * 50, log=['x'] * 50))
        r = self.getj('/api/runs?limit=5')[1]['runs'][0]
        self.assertEqual(r, {'id': rid, 'score': 'Scala', 'mode': 'timed', 'percent': 57, 'stars': 3, 'bpm': 60, 'at': '2026-12-08T10:00:00.000Z', 'fromBeat': 0, 'beatsPerBar': 2})
        # una prova senza quei campi (il server non conosce il formato) si elenca lo stesso, con null
        self.put_run(rid_at(1), {'qualcosa': 1})
        r = self.getj('/api/runs?limit=1')[1]['runs'][0]
        self.assertEqual((r['id'], r['score'], r['percent']), (rid_at(1), None, None))

    def test_elenco_paginato_filtri(self):
        ids = self.fill(25)
        s_ids = [i for k, i in enumerate(ids) if k % 2 == 0][::-1]
        p = self.getj('/api/runs?limit=100&score=S')[1]
        self.assertEqual((p['total'], [r['id'] for r in p['runs']]), (13, s_ids))
        p = self.getj('/api/runs?limit=5&offset=5&score=S')[1]
        self.assertEqual((p['total'], [r['id'] for r in p['runs']]), (13, s_ids[5:10]))
        wait = [i for k, i in enumerate(ids) if k % 3 == 0][::-1]
        p = self.getj('/api/runs?limit=100&mode=wait')[1]
        self.assertEqual((p['total'], [r['id'] for r in p['runs']]), (len(wait), wait))
        both = [i for k, i in enumerate(ids) if k % 2 == 0 and k % 3 == 0][::-1]
        p = self.getj('/api/runs?limit=100&score=S&mode=wait')[1]
        self.assertEqual((p['total'], [r['id'] for r in p['runs']]), (len(both), both))
        p = self.getj('/api/runs?limit=100&score=' + urllib.parse.quote('Mouse è «così»'))[1]
        self.assertEqual((p['total'], p['runs']), (0, []))
        self.put_run(rid_at(99999), self.run_obj(1, score='Mouse è «così»'))
        self.assertEqual(self.getj('/api/runs?limit=100&score=' + urllib.parse.quote('Mouse è «così»'))[1]['total'], 1)

    def test_elenco_paginato_senza_cancellate_e_parametri_non_validi(self):
        ids = self.fill(5)
        self.req('DELETE', '/api/runs/' + ids[4])
        p = self.getj('/api/runs?limit=10')[1]
        self.assertEqual((p['total'], [r['id'] for r in p['runs']]), (4, ids[:4][::-1]))
        for bad in ('limit=0', 'limit=-1', 'limit=abc', 'limit=201', 'limit=10&offset=-1', 'limit=10&offset=x', 'offset=1.5'):
            self.assertEqual(self.req('GET', '/api/runs?' + bad)[0], 400, bad)
        # senza parametri di paginazione resta l'elenco di tutti gli id (compatibilità con la pagina di prima)
        self.assertEqual(sorted(self.getj('/api/runs')[1]), ['deleted', 'ids'])
        self.assertEqual(len(self.getj('/api/runs?limit=1&offset=0')[1]['runs']), 1)

    def test_elenco_paginato_usa_gli_indici(self):
        self.fill(3)
        idx = {r[1] for r in self.sql("PRAGMA index_list('runs')")}
        self.assertTrue({'runs_score_id', 'runs_score_mode_id', 'runs_mode_id'} <= idx, idx)
        plan = ' '.join(str(r) for r in self.sql('EXPLAIN QUERY PLAN ' + server.RunStore.LIST_SQL.format(where='score = ? AND mode = ?'), ('S', 'timed', 10, 0)))
        self.assertIn('runs_score_mode_id', plan)
        self.assertNotIn('TEMP B-TREE', plan, 'niente ordinamento a parte')

    # ---- scambio a blocchi
    def test_scarica_piu_prove_in_una_richiesta(self):
        ids = self.fill(6)
        self.req('DELETE', '/api/runs/' + ids[5])
        st, r = self.getj_post('/api/runs/fetch', {'ids': [ids[0], ids[2], ids[5], rid_at(424242), ids[0]]})
        self.assertEqual(st, 200)
        self.assertEqual(sorted(r['runs']), sorted([ids[0], ids[2]]))
        self.assertEqual(r['runs'][ids[0]], self.run_obj(0, score='S', mode='wait'))
        self.assertEqual(sorted(r['missing']), sorted([ids[5], rid_at(424242)]))
        self.assertEqual(self.getj_post('/api/runs/fetch', {'ids': []})[1], {'runs': {}, 'missing': []})

    def getj_post(self, path, obj=None, raw=None):
        st, body, _ = self.post(path, obj, raw)
        return st, json.loads(body)

    def test_scarica_a_blocchi_non_valido(self):
        for body in ({'ids': 'x'}, {'ids': ['abc']}, {'ids': [RID, '../x']}, {'ids': [5]}, {}, [1], {'ids': [rid_at(i) for i in range(server.MAX_BATCH_IDS + 1)]}):
            self.assertEqual(self.post('/api/runs/fetch', body)[0], 400, str(body)[:60])
        self.assertEqual(self.post('/api/runs/fetch', raw=b'non json')[0], 400)
        self.assertEqual(self.post('/api/runs/fetch', {'ids': [rid_at(i) for i in range(server.MAX_BATCH_IDS)]})[0], 200)

    def test_invia_piu_prove_in_una_richiesta(self):
        a, b, c = rid_at(1), rid_at(2), rid_at(3)
        self.put_run(b, {'old': True})
        self.req('DELETE', '/api/runs/' + c)
        st, r = self.getj_post('/api/runs/batch', {'put': {a: {'score': 'A'}, b: {'new': True}, c: {'score': 'C'}}})
        self.assertEqual(st, 200)
        self.assertEqual({k: sorted(v) for k, v in r.items()}, {'created': [a], 'exists': [b], 'gone': [c], 'deleted': []})
        self.assertEqual(self.getj('/api/runs/' + a)[1], {'score': 'A'})
        self.assertEqual(self.getj('/api/runs/' + b)[1], {'old': True})
        self.assertEqual(self.getj('/api/runs')[1], {'ids': [a, b], 'deleted': [c]})

    def test_cancella_piu_prove_in_una_richiesta(self):
        a, b, c, d = rid_at(1), rid_at(2), rid_at(3), rid_at(4)
        self.put_run(a, {'a': 1}); self.put_run(b, {'a': 2})
        st, r = self.getj_post('/api/runs/batch', {'delete': [a, c, a]})
        self.assertEqual(st, 200)
        self.assertEqual(sorted(r['deleted']), [a, c])
        self.assertEqual(self.getj('/api/runs')[1], {'ids': [b], 'deleted': [a, c]})
        # cancellare e inviare insieme: la lapide vince; ripetere è innocuo
        st, r = self.getj_post('/api/runs/batch', {'put': {d: {'x': 1}}, 'delete': [d, d]})
        self.assertEqual((r['created'], r['gone']), ([], [d]))
        self.assertEqual(self.getj_post('/api/runs/batch', {'delete': [a]})[0], 200)
        self.assertEqual(self.getj('/api/runs')[1], {'ids': [b], 'deleted': [a, c, d]})

    def test_invia_a_blocchi_non_valido_non_scrive_niente(self):
        good = rid_at(1)
        for body in ({'put': {good: {'a': 1}, 'abc': {'a': 1}}}, {'put': {good: [1]}}, {'put': {good: {'a': 1}}, 'delete': ['..']}, {'put': [good]}, {'delete': 'x'}, {'put': 5}, [1], {'put': {good: {'x': 'a' * (server.MAX_RUN_BYTES + 1)}}},
                     {'put': {rid_at(i): {} for i in range(server.MAX_BATCH_IDS + 1)}}):
            self.assertEqual(self.post('/api/runs/batch', body)[0], 400, str(body)[:60])
        self.assertEqual(self.post('/api/runs/batch', raw=b'{rotto')[0], 400)
        self.assertEqual(self.getj('/api/runs')[1], {'ids': [], 'deleted': []})

    def test_invia_a_blocchi_troppo_grande(self):
        self.assertEqual(self.post('/api/runs/batch', raw=b' ' * (server.MAX_BATCH_BYTES + 1))[0], 413)
        self.assertEqual(self.post('/api/runs/fetch', raw=b' ' * (server.MAX_BYTES + 1))[0], 413)

    def test_blocchi_con_altri_percorsi_e_metodi(self):
        self.assertEqual(self.req('GET', '/api/runs/batch')[0], 400, 'non è un id di prova')
        self.assertEqual(self.req('PUT', '/api/runs/batch', b'{}')[0], 400)
        self.assertEqual(self.req('POST', '/api/altro', b'{}')[0], 405)

    # ---- concorrenza
    def in_threads(self, fns):
        out = [None] * len(fns)

        def run(i):
            out[i] = fns[i]()
        ts = [threading.Thread(target=run, args=(i,)) for i in range(len(fns))]
        for t in ts: t.start()
        for t in ts: t.join()
        return out

    def test_scritture_contemporanee_dei_progressi_una_sola_vince(self):
        _, _, h = self.req('GET', '/api/progress')
        res = self.in_threads([lambda i=i: self.put({'v': i}, h['ETag'])[0] for i in range(12)])
        self.assertEqual(sorted(res), [200] + [412] * 11)
        v = self.getj('/api/progress')[1]['v']
        self.assertIn(v, range(12))

    def test_catena_di_scritture_con_etag_non_perde_aggiornamenti(self):
        # ogni thread rilegge, aggiunge il suo numero e riscrive; su 412 riprova: alla fine ci sono tutti
        def worker(i):
            for _ in range(200):
                st, body, h = self.req('GET', '/api/progress')
                cur = json.loads(body).get('n', [])
                if self.put({'n': cur + [i]}, h['ETag'])[0] == 200:
                    return True
            return False
        self.assertEqual(self.in_threads([lambda i=i: worker(i) for i in range(8)]), [True] * 8)
        self.assertEqual(sorted(self.getj('/api/progress')[1]['n']), list(range(8)))

    def test_stessa_prova_inviata_insieme_una_sola_creazione(self):
        res = self.in_threads([lambda: self.put_run(RID, {'a': 1})[0] for _ in range(12)])
        self.assertEqual(sorted(res), [200] * 11 + [201])
        self.assertEqual(self.sql('SELECT COUNT(*) FROM runs'), [(1,)])

    def test_prove_diverse_inviate_insieme(self):
        ids = [rid_at(i) for i in range(30)]
        res = self.in_threads([lambda r=r: self.put_run(r, {'r': r})[0] for r in ids])
        self.assertEqual(res, [201] * 30)
        self.assertEqual(self.getj('/api/runs')[1]['ids'], ids)

    def test_cancellare_e_inviare_insieme_lascia_uno_stato_coerente(self):
        for n in range(10):
            rid = rid_at(n)
            self.in_threads([lambda: self.put_run(rid, {'a': 1})[0], lambda: self.req('DELETE', '/api/runs/' + rid)[0], lambda: self.put_run(rid, {'a': 1})[0]])
            st = self.req('GET', '/api/runs/' + rid)[0]
            self.assertEqual(st, 404, 'dopo una cancellazione la prova non c\'è, qualunque sia l\'ordine')
            self.assertEqual(self.put_run(rid, {'a': 1})[0], 410)
        self.assertEqual(self.getj('/api/runs')[1]['ids'], [])
        self.assertEqual(len(self.getj('/api/runs')[1]['deleted']), 10)

    def test_letture_mentre_si_scrive(self):
        ids = [rid_at(i) for i in range(20)]
        stop = threading.Event()
        errors = []

        def reader():
            while not stop.is_set():
                st, body, _ = self.req('GET', '/api/runs?limit=5')
                if st != 200:
                    errors.append(st)
        t = threading.Thread(target=reader)
        t.start()
        try:
            self.assertEqual(self.in_threads([lambda r=r: self.put_run(r, {'r': r})[0] for r in ids]), [201] * 20)
        finally:
            stop.set()
            t.join()
        self.assertEqual(errors, [])


class MigrationTest(Base):
    """Importazione dei vecchi file (progress.json, runs/<id>.json, runs/<id>.deleted) nel DB: non distruttiva, idempotente."""

    PROGRESS = b'{"version": 1, "records": {"timed|A": {"percent": 90, "stars": 2, "bpm": 60, "at": "2026-12-01T10:00:00.000Z"}}, "history": [], "deleted": []}'

    def setUp(self):
        # la cartella dei dati viene preparata con i vecchi file PRIMA di avviare il server: lo avvia il test
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = os.path.join(self.tmp.name, 'sub')
        self.data = os.path.join(self.dir, 'progress.json')
        self.db = os.path.join(self.dir, 'pianotrainer.db')
        self.scores_dir = os.path.join(self.tmp.name, 'miei')
        self.runs_dir = os.path.join(self.dir, 'runs')
        self.warnings, self.infos = [], []
        self._warn, self._info = server.warn, server.info
        server.warn, server.info = self.warnings.append, self.infos.append
        self.httpd = None

    def legacy(self, runs=3, deleted=(), progress=True, stray=True):
        os.makedirs(self.runs_dir)
        ids = [rid_at(i * 10) for i in range(runs)]
        for k, i in enumerate(ids):
            with open(os.path.join(self.runs_dir, i + '.json'), 'wb') as f:
                f.write(json.dumps({'score': 'A', 'mode': 'timed', 'percent': 10 + k, 'n': k}, indent=1).encode())
        for i in deleted:
            open(os.path.join(self.runs_dir, i + '.deleted'), 'wb').close()
        if progress:
            with open(self.data, 'wb') as f:
                f.write(self.PROGRESS)
        if stray:
            for s in ('note.txt', '.run-x.tmp', 'ABC.json', '1796-timed-xx.json', 'note.deleted', 'ABC.deleted'):
                with open(os.path.join(self.runs_dir, s), 'w') as f:
                    f.write('{}')
        return ids

    def snapshot(self):
        """Elenco e contenuto di tutti i file sotto la cartella dei dati escluso il DB: per vedere che i vecchi file non cambiano."""
        out = {}
        for root, _, files in os.walk(self.dir):
            for n in files:
                if n.startswith('pianotrainer.db'):
                    continue
                p = os.path.join(root, n)
                with open(p, 'rb') as f:
                    out[os.path.relpath(p, self.dir)] = (hashlib.sha1(f.read()).hexdigest(), os.stat(p).st_mtime_ns)
        return out

    def test_importa_prove_e_progressi_e_lascia_i_vecchi_file(self):
        ids = self.legacy()
        before = self.snapshot()
        self.start()
        st, body, h = self.req('GET', '/api/progress')
        self.assertEqual((st, body), (200, self.PROGRESS))
        self.assertEqual(h['ETag'], server.etag_of(self.PROGRESS), 'stesso ETag di prima: i client già aperti continuano a funzionare')
        self.assertEqual(self.getj('/api/runs')[1], {'ids': ids, 'deleted': []})
        self.assertEqual(self.getj('/api/runs/' + ids[1])[1], {'score': 'A', 'mode': 'timed', 'percent': 11, 'n': 1})
        with open(os.path.join(self.runs_dir, ids[1] + '.json'), 'rb') as f:
            self.assertEqual(self.req('GET', '/api/runs/' + ids[1])[1], f.read(), 'contenuto identico al file')
        self.assertEqual(self.snapshot(), before, 'nessun vecchio file toccato (contenuto e data)')
        self.assertEqual(self.warnings, [])
        self.assertTrue(any('3 prove' in i for i in self.infos), self.infos)

    def test_importa_le_lapidi_e_non_ricrea_le_prove_cancellate(self):
        ids = self.legacy(runs=4, deleted=[rid_at(10), rid_at(500)])
        self.start()
        # rid_at(10) ha sia il file sia la lapide: vince la lapide; rid_at(500) è solo una lapide
        self.assertEqual(self.getj('/api/runs')[1], {'ids': [ids[0], ids[2], ids[3]], 'deleted': [rid_at(10), rid_at(500)]})
        self.assertEqual(self.req('GET', '/api/runs/' + ids[1])[0], 404)
        self.assertEqual(self.put_run(ids[1], {'a': 1})[0], 410)

    def test_riavvio_non_reimporta_e_non_duplica(self):
        ids = self.legacy()
        self.start()
        first = self.sql('SELECT id, detail FROM runs ORDER BY id')
        for _ in range(3):
            self.restart()
        self.assertEqual(self.sql('SELECT id, detail FROM runs ORDER BY id'), first)
        self.assertEqual(self.getj('/api/runs')[1]['ids'], ids)
        self.assertEqual(self.sql('SELECT COUNT(*) FROM progress'), [(1,)])

    def test_dopo_la_migrazione_il_db_comanda(self):
        ids = self.legacy()
        self.start()
        _, _, h = self.req('GET', '/api/progress')
        self.assertEqual(self.put({'version': 1, 'nuovo': True}, h['ETag'])[0], 200)
        self.assertEqual(self.req('DELETE', '/api/runs/' + ids[0])[0], 200)
        self.assertEqual(self.put_run(rid_at(999), {'a': 1})[0], 201)
        self.restart()
        self.assertEqual(self.getj('/api/progress')[1], {'version': 1, 'nuovo': True}, 'i vecchi file non sovrascrivono quanto salvato dopo')
        self.assertEqual(self.getj('/api/runs')[1], {'ids': [ids[1], ids[2], rid_at(999)], 'deleted': [ids[0]]})

    def test_importazione_forzata_e_idempotente_e_rispetta_il_db(self):
        ids = self.legacy()
        self.start()
        self.req('DELETE', '/api/runs/' + ids[0])
        self.put_run(rid_at(999), {'a': 1})
        _, _, h = self.req('GET', '/api/progress')
        self.put({'version': 1, 'nuovo': True}, h['ETag'])
        state = (self.sql('SELECT id, detail FROM runs ORDER BY id'), self.sql('SELECT * FROM deleted'), self.sql('SELECT body FROM progress'))
        self.stop()
        db = server.Database(self.dir)
        for _ in range(2):
            report = server.import_legacy(db, self.dir, self.data)
        self.assertEqual(report['runs'], 0, 'tutto già presente (o cancellato): niente di nuovo')
        self.assertEqual((self.sql('SELECT id, detail FROM runs ORDER BY id'), self.sql('SELECT * FROM deleted'), self.sql('SELECT body FROM progress')), state)

    def test_una_prova_aggiunta_ai_vecchi_file_entra_solo_con_l_importazione_forzata(self):
        ids = self.legacy(runs=1)
        self.start()
        late = rid_at(777)
        with open(os.path.join(self.runs_dir, late + '.json'), 'w') as f:
            json.dump({'score': 'A', 'late': True}, f)
        self.restart()
        self.assertEqual(self.getj('/api/runs')[1]['ids'], ids)
        self.stop()
        report = server.import_legacy(server.Database(self.dir), self.dir, self.data)
        self.assertEqual(report['runs'], 1)
        self.start()
        self.assertEqual(self.getj('/api/runs')[1]['ids'], ids + [late])

    def test_file_corrotti_si_saltano_e_si_dicono(self):
        ids = self.legacy(runs=3)
        with open(os.path.join(self.runs_dir, ids[1] + '.json'), 'w') as f:
            f.write('{rotto')
        with open(os.path.join(self.runs_dir, rid_at(5000) + '.json'), 'w') as f:
            f.write('[1, 2]')
        with open(os.path.join(self.runs_dir, rid_at(6000) + '.json'), 'wb') as f:
            f.write(b'\xff\xfe\x00nonutf8')
        with open(self.data, 'w') as f:
            f.write('{rotto')
        before = self.snapshot()
        self.start()
        self.assertEqual(self.getj('/api/runs')[1]['ids'], [ids[0], ids[2]])
        self.assertEqual(self.getj('/api/progress')[1], {})
        self.assertEqual(self.req('GET', '/api/progress')[2]['ETag'], server.NONE_ETAG)
        text = '\n'.join(self.warnings)
        for needle in (ids[1], rid_at(5000), rid_at(6000), 'progress.json'):
            self.assertIn(needle, text)
        self.assertEqual(self.snapshot(), before, 'anche i file rotti restano dove sono')
        # il server resta usabile: si può scrivere sopra i progressi
        _, _, h = self.req('GET', '/api/progress')
        self.assertEqual(self.put({'version': 1}, h['ETag'])[0], 200)

    def test_prova_troppo_grande_nei_vecchi_file_si_salta(self):
        ids = self.legacy(runs=1, progress=False)
        with open(os.path.join(self.runs_dir, rid_at(5000) + '.json'), 'w') as f:
            json.dump({'x': 'a' * (server.MAX_RUN_BYTES + 1)}, f)
        self.start()
        self.assertEqual(self.getj('/api/runs')[1]['ids'], ids)
        self.assertIn(rid_at(5000), '\n'.join(self.warnings))

    def test_cartella_dati_vuota_o_senza_vecchi_file(self):
        self.start()
        self.assertEqual(self.getj('/api/runs')[1], {'ids': [], 'deleted': []})
        self.assertEqual(self.getj('/api/progress')[1], {})
        self.assertTrue(os.path.exists(self.db))
        self.assertEqual(self.warnings, [])
        self.restart()
        self.assertEqual(self.getj('/api/runs')[1], {'ids': [], 'deleted': []})

    def test_cartella_con_solo_runs_o_solo_progressi(self):
        self.legacy(runs=2, progress=False)
        self.start()
        self.assertEqual(len(self.getj('/api/runs')[1]['ids']), 2)
        self.assertEqual(self.getj('/api/progress')[1], {})
        self.stop()
        os.unlink(self.db)
        for n in os.listdir(self.runs_dir):
            os.unlink(os.path.join(self.runs_dir, n))
        os.rmdir(self.runs_dir)
        with open(self.data, 'wb') as f:
            f.write(self.PROGRESS)
        self.start()
        self.assertEqual(self.req('GET', '/api/progress')[1], self.PROGRESS)
        self.assertEqual(self.getj('/api/runs')[1]['ids'], [])

    def test_db_corrotto_viene_messo_da_parte_e_si_riparte(self):
        ids = self.legacy()
        os.makedirs(self.dir, exist_ok=True)
        junk = b'questo non e un database sqlite ' * 200
        with open(self.db, 'wb') as f:
            f.write(junk)
        self.start()
        side = [n for n in os.listdir(self.dir) if n.startswith('pianotrainer.db.corrotto-')]
        self.assertEqual(len(side), 1, os.listdir(self.dir))
        with open(os.path.join(self.dir, side[0]), 'rb') as f:
            self.assertEqual(f.read(), junk, 'il file rovinato non si cancella')
        self.assertTrue(any('corrott' in w for w in self.warnings), self.warnings)
        self.assertEqual(self.getj('/api/runs')[1]['ids'], ids, 'dai vecchi file si reimporta')
        self.assertEqual(self.req('GET', '/api/progress')[1], self.PROGRESS)
        self.restart()
        self.assertEqual(len([n for n in os.listdir(self.dir) if n.startswith('pianotrainer.db.corrotto-')]), 1, 'al riavvio non se ne crea un altro')

    def test_db_corrotto_senza_vecchi_file_riparte_vuoto(self):
        os.makedirs(self.dir)
        with open(self.db, 'wb') as f:
            f.write(b'\x00garbage' * 500)
        self.start()
        self.assertEqual(self.getj('/api/runs')[1], {'ids': [], 'deleted': []})
        self.assertEqual(self.put_run(RID, {'a': 1})[0], 201)

    def test_db_di_zero_byte_e_come_nuovo(self):
        os.makedirs(self.dir)
        open(self.db, 'wb').close()
        self.start()
        self.assertEqual(self.put_run(RID, {'a': 1})[0], 201)
        self.assertEqual(self.warnings, [])

    @unittest.skipIf(os.geteuid() == 0, 'root scrive ovunque')
    def test_cartella_non_scrivibile_da_un_errore_chiaro(self):
        os.makedirs(self.dir)
        os.chmod(self.dir, 0o500)
        try:
            with self.assertRaises(SystemExit) as cm:
                server.make_server('127.0.0.1', 0, self.data, scores_dir=self.scores_dir)
            self.assertIn(self.dir, str(cm.exception))
        finally:
            os.chmod(self.dir, 0o700)

    def test_data_puo_essere_una_cartella(self):
        ids = self.legacy()
        self.start(self.dir)
        self.assertEqual(self.getj('/api/runs')[1]['ids'], ids)
        self.assertEqual(self.req('GET', '/api/progress')[1], self.PROGRESS)
        self.assertTrue(os.path.exists(self.db))

    def test_molte_prove(self):
        os.makedirs(self.runs_dir)
        n = 1500
        for i in range(n):
            with open(os.path.join(self.runs_dir, rid_at(i) + '.json'), 'w') as f:
                json.dump({'score': 'S%d' % (i % 3), 'mode': 'wait', 'percent': i % 100}, f)
        self.start()
        p = self.getj('/api/runs?limit=10&offset=100&score=S1')[1]
        self.assertEqual(p['total'], n // 3)
        self.assertEqual(len(p['runs']), 10)
        self.assertEqual(len(self.getj('/api/runs')[1]['ids']), n)


def score_xml(beats=3, beat_type=4, title=None, tempo=None, extra='', declaration='<?xml version="1.0" encoding="UTF-8"?>'):
    """Un MusicXML minimo valido (due battute complete)."""
    div = 2
    note = '<note><pitch><step>C</step><octave>4</octave></pitch><duration>%d</duration></note>' % (div * 4 * beats // beat_type)
    head = '<movement-title>%s</movement-title>' % title if title else ''
    sound = '<direction><sound tempo="%s"/></direction>' % tempo if tempo else ''
    return ('%s<score-partwise version="3.1">%s<part-list><score-part id="P1"/></part-list><part id="P1">'
            '<measure number="1"><attributes><divisions>%d</divisions><time><beats>%d</beats><beat-type>%d</beat-type></time></attributes>%s%s</measure>'
            '<measure number="2">%s</measure></part>%s</score-partwise>') % (declaration, head, div, beats, beat_type, sound, note, note, extra)


class ScoresTest(Base):
    """Spartiti importati: tabella scores nel DB, file in spartiti/miei (best effort), niente di ciò che arriva dalla pagina si fida."""

    def post_score(self, name='Mia canzone', xml=None, **extra):
        body = {'name': name, 'xml': score_xml() if xml is None else xml}
        body.update(extra)
        return self.post('/api/scores', body)

    def files(self):
        return sorted(os.listdir(self.scores_dir)) if os.path.isdir(self.scores_dir) else []

    def tree(self):
        out = []
        for root, _, names in os.walk(self.tmp.name):
            out.extend(os.path.join(root, n) for n in names)
        return sorted(out)

    def test_elenco_vuoto(self):
        st, body = self.getj('/api/scores')
        self.assertEqual((st, body), (200, {'scores': []}))

    def test_import_salva_nel_db_e_nel_file(self):
        xml = score_xml(title='Titolo', tempo=100)
        st, body, _ = self.post_score('Mia canzone', xml, bpm=72, filename='x.musicxml')
        self.assertEqual(st, 201)
        res = json.loads(body)
        self.assertEqual(res['id'], 'mia-canzone')
        self.assertEqual({k: res[k] for k in ('name', 'category', 'bpm', 'timeSig', 'beatsPerBar')}, {'name': 'Mia canzone', 'category': 'Miei', 'bpm': 72, 'timeSig': '3/4', 'beatsPerBar': 3})
        self.assertEqual(res['file'], 'spartiti/miei/mia-canzone.musicxml')
        with open(os.path.join(self.scores_dir, 'mia-canzone.musicxml'), encoding='utf-8') as f:
            self.assertEqual(f.read(), xml)
        st, lst = self.getj('/api/scores')
        self.assertEqual([s['id'] for s in lst['scores']], ['mia-canzone'])
        self.assertEqual(lst['scores'][0]['filename'], 'x.musicxml')
        self.assertNotIn('xml', lst['scores'][0])
        st, raw, h = self.req('GET', '/api/scores/mia-canzone')
        self.assertEqual(st, 200)
        self.assertEqual(raw.decode('utf-8'), xml)
        self.assertIn('xml', h['Content-Type'])
        self.assertTrue(h['ETag'])
        self.assertEqual(self.sql('SELECT id, name, category, bpm FROM scores'), [('mia-canzone', 'Mia canzone', 'Miei', 72)])

    def test_tempo_dal_file_non_dalla_pagina(self):
        res = json.loads(self.post_score('Sei ottavi', score_xml(6, 8), timeSig='9/9', beatsPerBar=99, category='Esercizi')[1])
        self.assertEqual((res['timeSig'], res['beatsPerBar'], res['category']), ('6/8', 3, 'Miei'))

    def test_bpm_mancante_dal_file_o_80(self):
        self.assertEqual(json.loads(self.post_score('A', score_xml(tempo=96))[1])['bpm'], 96)
        self.assertEqual(json.loads(self.post_score('B', score_xml())[1])['bpm'], 80)
        self.assertEqual(json.loads(self.post_score('C', score_xml(tempo=500))[1])['bpm'], 160)

    def test_nome_pulito_e_unico_senza_maiuscole(self):
        self.assertEqual(json.loads(self.post_score('  Mia \t  canzone ')[1])['name'], 'Mia canzone')
        st, body, _ = self.post_score('MIA CANZONE')
        self.assertEqual(st, 409)
        self.assertEqual(json.loads(body)['field'], 'name')
        self.assertEqual(len(self.getj('/api/scores')[1]['scores']), 1)

    def test_stesso_file_con_nome_diverso_e_rifiutato(self):
        self.assertEqual(self.post_score('Do re')[0], 201)
        st, body, _ = self.post_score('Do-re')
        self.assertEqual(st, 409)
        self.assertEqual(json.loads(body)['field'], 'name')
        self.assertEqual(self.files(), ['do-re.json', 'do-re.musicxml'])

    def test_nomi_non_validi(self):
        for name in (None, '', '   ', '\x00\x01', '...', 'x' * 81, 5, ['a']):
            st, body, _ = self.post('/api/scores', {'name': name, 'xml': score_xml()})
            self.assertEqual(st, 400, repr(name))
            self.assertIn('error', json.loads(body))
        self.assertEqual(self.sql('SELECT COUNT(*) FROM scores'), [(0,)])

    def test_bpm_non_valido(self):
        for bpm in (39, 161, 'veloce', True, [1]):
            self.assertEqual(self.post_score('B%s' % hash(str(bpm)), bpm=bpm)[0], 400, repr(bpm))

    def test_slug_non_esce_dalla_cartella(self):
        before = self.tree()
        names = ['../../etc/passwd', '..', '../x', 'a/b\\c', '/abs/path', 'C:\\win', '%2e%2e%2f', 'x\x00y', '.hidden', 'a b.musicxml']
        for i, name in enumerate(names):
            st, body, _ = self.post_score(name)
            if st == 400:
                continue
            self.assertEqual(st, 201, name)
            self.assertRegex(json.loads(body)['id'], r'^[a-z0-9]+(-[a-z0-9]+)*$')
        for f in self.files():
            self.assertRegex(f, r'^[a-z0-9]+(-[a-z0-9]+)*\.(musicxml|json)$')
        new = set(self.tree()) - set(before)
        self.assertTrue(all(os.path.dirname(p) == self.scores_dir for p in new if not p.startswith(self.dir)), new)
        self.assertFalse(os.path.exists(os.path.join(self.tmp.name, 'etc')))
        self.assertFalse(os.path.exists('/etc/passwd.musicxml'))

    def test_slug_di_nomi_con_accenti_e_solo_simboli(self):
        self.assertEqual(json.loads(self.post_score('È più bello, già: ñandú!')[1])['id'], 'e-piu-bello-gia-nandu')
        res = json.loads(self.post_score('日本語の曲')[1])
        self.assertRegex(res['id'], r'^spartito-[0-9a-f]{8}$')
        self.assertEqual(res['name'], '日本語の曲')
        long = json.loads(self.post_score('a' * 70 + ' b')[1])
        self.assertLessEqual(len(long['id']), 70)

    def test_id_non_valido_nelle_rotte(self):
        for bad in ('..', '%2e%2e', '..%2f..%2fetc%2fpasswd', 'A', 'a_b', 'a--b', '-a', 'a-', 'x' * 100, 'a%00b', 'a.musicxml'):
            self.assertEqual(self.req('GET', '/api/scores/' + bad)[0], 400, bad)
            self.assertEqual(self.req('DELETE', '/api/scores/' + bad)[0], 400, bad)
        self.assertEqual(self.req('GET', '/api/scores/non-esiste')[0], 404)

    def test_xml_non_valido(self):
        cases = {
            'rotto': '<score-partwise><part></score-partwise>',
            'non xml': 'ciao',
            'vuoto': '',
            'altra radice': '<html><body/></html>',
            'timewise': '<score-timewise><part id="P1"/></score-timewise>',
            'senza tempo': '<score-partwise><part id="P1"><measure number="1"/></part></score-partwise>',
            'tempo a metà': score_xml(5, 8),
            'utf-16': score_xml().replace('UTF-8', 'UTF-16'),
        }
        for label, xml in cases.items():
            st, body, _ = self.post_score('Prova ' + label.replace(' ', ''), xml)
            self.assertEqual(st, 400, label)
            self.assertIn('error', json.loads(body), label)
        self.assertEqual(self.sql('SELECT COUNT(*) FROM scores'), [(0,)])
        self.assertEqual(self.files(), [])

    def test_xml_non_stringa(self):
        for v in (None, 5, ['x'], {'a': 1}):
            self.assertEqual(self.post('/api/scores', {'name': 'X', 'xml': v})[0], 400)

    def test_doctype_ed_entity_rifiutati(self):
        pub = '<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 3.1 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">'
        bomb = '<!DOCTYPE lolz [<!ENTITY lol "lol"><!ENTITY lol2 "&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;">]>'
        xxe = '<!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]>'
        for label, decl in (('pubblico', pub), ('bomba', bomb), ('xxe', xxe), ('minuscolo', pub.lower())):
            xml = score_xml(declaration='<?xml version="1.0"?>' + decl)
            st, body, _ = self.post_score('Doctype ' + label, xml)
            self.assertEqual(st, 400, label)
            self.assertRegex(json.loads(body)['error'], r'DOCTYPE|ENTITY')
        st, _, _ = self.post_score('In commento', score_xml(extra='<!-- <!ENTITY a "b"> -->'))
        self.assertEqual(st, 400)
        self.assertEqual(self.sql('SELECT COUNT(*) FROM scores'), [(0,)])

    def test_troppo_grande(self):
        big = score_xml(extra='<!--' + 'x' * (server.MAX_SCORE_BYTES + 10) + '-->')
        st, body, _ = self.post_score('Grande', big)
        self.assertEqual(st, 413)
        self.assertEqual(self.sql('SELECT COUNT(*) FROM scores'), [(0,)])
        ok = score_xml(extra='<!--' + 'x' * (server.MAX_SCORE_BYTES - 5000) + '-->')
        self.assertEqual(self.post_score('Quasi', ok)[0], 201)

    def test_corpo_non_oggetto(self):
        self.assertEqual(self.post('/api/scores', raw=b'[1,2]')[0], 400)
        self.assertEqual(self.post('/api/scores', raw=b'non json')[0], 400)

    def test_elimina_toglie_db_e_file_ma_non_progressi_e_prove(self):
        self.assertEqual(self.post_score('Da togliere')[0], 201)
        rid = rid_at(1)
        self.assertEqual(self.put_run(rid, self.run_obj(1, score='Da togliere'))[0], 201)
        self.assertEqual(self.put({'records': {'wait|Da togliere': {'percent': 90}}}, self.req('GET', '/api/progress')[2]['ETag'])[0], 200)
        self.assertEqual(self.files(), ['da-togliere.json', 'da-togliere.musicxml'])
        st, _, _ = self.req('DELETE', '/api/scores/da-togliere')
        self.assertEqual(st, 200)
        self.assertEqual(self.files(), [])
        self.assertEqual(self.getj('/api/scores')[1], {'scores': []})
        self.assertEqual(self.req('GET', '/api/scores/da-togliere')[0], 404)
        self.assertEqual(self.req('DELETE', '/api/scores/da-togliere')[0], 404)
        self.assertEqual(self.getj('/api/runs')[1]['ids'], [rid], 'le prove restano')
        self.assertIn('Da togliere', json.dumps(self.getj('/api/progress')[1]), 'i progressi restano')
        # lo stesso nome si può importare di nuovo
        self.assertEqual(self.post_score('Da togliere')[0], 201)

    def test_dopo_il_riavvio_il_db_comanda(self):
        self.assertEqual(self.post_score('Resta', bpm=66)[0], 201)
        for f in self.files():
            os.remove(os.path.join(self.scores_dir, f))
        self.restart()
        lst = self.getj('/api/scores')[1]['scores']
        self.assertEqual([(s['id'], s['bpm']) for s in lst], [('resta', 66)])
        self.assertEqual(self.req('GET', '/api/scores/resta')[0], 200)

    def test_cartella_non_scrivibile_il_db_basta(self):
        with open(self.scores_dir, 'w') as f:
            f.write('sono un file, non una cartella')
        st, body, _ = self.post_score('Solo db')
        self.assertEqual(st, 201)
        res = json.loads(body)
        self.assertIsNone(res['file'])
        self.assertTrue(res['fileError'])
        self.assertEqual(self.req('GET', '/api/scores/solo-db')[0], 200)
        self.assertEqual(self.req('DELETE', '/api/scores/solo-db')[0], 200)
        self.assertEqual(self.getj('/api/scores')[1], {'scores': []})

    def test_file_gia_presente_non_si_sovrascrive(self):
        os.makedirs(self.scores_dir)
        path = os.path.join(self.scores_dir, 'mia-canzone.musicxml')
        with open(path, 'w') as f:
            f.write('contenuto di un altro')
        # il file senza nome valido non entra nel DB (vedi import all'avvio): qui è arrivato dopo l'avvio
        st, body, _ = self.post_score('Mia canzone')
        self.assertEqual(st, 409)
        self.assertEqual(json.loads(body)['field'], 'file')
        with open(path) as f:
            self.assertEqual(f.read(), 'contenuto di un altro')
        self.assertEqual(self.sql('SELECT COUNT(*) FROM scores'), [(0,)])

    def test_import_all_avvio_dai_file(self):
        os.makedirs(self.scores_dir)
        def w(n, s):
            with open(os.path.join(self.scores_dir, n), 'w', encoding='utf-8') as f:
                f.write(s)
        w('con-titolo.musicxml', score_xml(title='Titolo dal file', tempo=90))
        w('senza-titolo.musicxml', score_xml())
        w('con-sidecar.musicxml', score_xml(title='Altro'))
        w('con-sidecar.json', json.dumps({'name': 'Nome scelto', 'bpm': 55, 'category': 'Esercizi'}))
        w('rotto.musicxml', '<score-partwise><part>')
        w('Nome Sbagliato.musicxml', score_xml())
        w('doctype.musicxml', score_xml(declaration='<!DOCTYPE a [<!ENTITY x "y">]>'))
        w('note.txt', 'ignorato')
        w('.gitkeep', '')
        os.symlink('/etc/hostname', os.path.join(self.scores_dir, 'link.musicxml'))
        self.restart()
        lst = {s['id']: s for s in self.getj('/api/scores')[1]['scores']}
        self.assertEqual(sorted(lst), ['con-sidecar', 'con-titolo', 'senza-titolo'])
        self.assertEqual((lst['con-titolo']['name'], lst['con-titolo']['bpm']), ('Titolo dal file', 90))
        self.assertEqual((lst['senza-titolo']['name'], lst['senza-titolo']['bpm']), ('senza titolo', 80))
        self.assertEqual((lst['con-sidecar']['name'], lst['con-sidecar']['bpm'], lst['con-sidecar']['category']), ('Nome scelto', 55, 'Miei'))
        self.assertTrue(any('rotto' in m for m in self.warnings))
        self.assertTrue(any('doctype' in m.lower() for m in self.warnings))
        self.assertTrue(any('link' in m for m in self.warnings))
        self.assertEqual(self.req('GET', '/api/scores/con-titolo')[2]['ETag'], self.req('GET', '/api/scores/con-titolo')[2]['ETag'])
        # idempotente e senza sovrascrivere ciò che il DB ha già
        con = sqlite3.connect(self.db)
        con.execute("UPDATE scores SET bpm = 123 WHERE id = 'con-titolo'")
        con.commit()
        con.close()
        self.restart()
        lst2 = self.getj('/api/scores')[1]['scores']
        self.assertEqual(len(lst2), 3)
        self.assertEqual([s['bpm'] for s in lst2 if s['id'] == 'con-titolo'], [123])

    def test_import_all_avvio_nome_gia_usato_non_perde_nessuno(self):
        self.assertEqual(self.post_score('Brano')[0], 201)
        os.makedirs(self.scores_dir, exist_ok=True)
        with open(os.path.join(self.scores_dir, 'altro.musicxml'), 'w', encoding='utf-8') as f:
            f.write(score_xml(title='brano'))
        self.restart()
        names = sorted(s['name'] for s in self.getj('/api/scores')[1]['scores'])
        self.assertEqual(len(names), 2)
        self.assertEqual(len({n.lower() for n in names}), 2)

    @unittest.skipIf(os.geteuid() == 0, 'root scrive ovunque')
    def test_file_non_cancellabile_non_risorge_al_riavvio(self):
        self.assertEqual(self.post_score('Ostinato')[0], 201)
        os.chmod(self.scores_dir, 0o500)
        try:
            self.assertEqual(self.req('DELETE', '/api/scores/ostinato')[0], 200)
            self.assertTrue(os.path.exists(os.path.join(self.scores_dir, 'ostinato.musicxml')))
            self.restart()
            self.assertEqual(self.getj('/api/scores')[1], {'scores': []})
        finally:
            os.chmod(self.scores_dir, 0o700)
        # se si importa di nuovo lo stesso nome, il file lasciato indietro si sostituisce (l'utente l'aveva eliminato)
        st, body, _ = self.post_score('Ostinato', score_xml(title='Nuovo'))
        self.assertEqual(st, 201)
        with open(os.path.join(self.scores_dir, 'ostinato.musicxml'), encoding='utf-8') as f:
            self.assertIn('Nuovo', f.read())

    def test_metodi_non_permessi(self):
        self.assertEqual(self.req('PUT', '/api/scores/x', b'{}')[0], 404)
        self.assertEqual(self.post('/api/scores/x', {})[0], 405)


if __name__ == '__main__':
    unittest.main()
