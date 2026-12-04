# Esegui con: python3 test_server.py
import json
import os
import tempfile
import threading
import unittest
import urllib.error
import urllib.request

import server

server.Handler.log_message = lambda *args: None


class ServerTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.data = os.path.join(self.tmp.name, 'sub', 'progress.json')
        self.httpd = server.make_server('127.0.0.1', 0, self.data)
        self.base = 'http://127.0.0.1:%d' % self.httpd.server_address[1]
        threading.Thread(target=self.httpd.serve_forever, kwargs={'poll_interval': 0.01}, daemon=True).start()

    def tearDown(self):
        self.httpd.shutdown()
        self.httpd.server_close()
        self.tmp.cleanup()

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
        self.assertTrue(os.path.exists(self.data))

    def test_put_senza_if_match_rifiutato(self):
        st, _, _ = self.put({'a': 1}, None)
        self.assertEqual(st, 428)
        self.assertFalse(os.path.exists(self.data))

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
        self.assertFalse(os.path.exists(self.data))

    def test_put_troppo_grande(self):
        _, _, h = self.req('GET', '/api/progress')
        big = json.dumps({'x': 'a' * (server.MAX_BYTES + 1)}).encode()
        self.assertEqual(self.put(None, h['ETag'], raw=big)[0], 413)
        self.assertFalse(os.path.exists(self.data))

    def test_file_corrotto_non_blocca(self):
        os.makedirs(os.path.dirname(self.data))
        with open(self.data, 'w') as f:
            f.write('{rotto')
        st, body, h = self.req('GET', '/api/progress')
        self.assertEqual(st, 200)
        self.assertEqual(json.loads(body), {})
        self.assertEqual(self.put({'v': 1}, h['ETag'])[0], 200)

    def test_file_statici(self):
        st, body, _ = self.req('GET', '/index.html')
        self.assertEqual(st, 200)
        self.assertIn(b'Pianotrainer', body)
        self.assertEqual(self.req('GET', '/trainer.js')[0], 200)

    def test_file_riservati_non_serviti(self):
        for path in ['/server.py', '/test_server.py', '/.git/config', '/data/progress.json', '/%2egit/config', '/spartiti/../server.py']:
            self.assertEqual(self.req('GET', path)[0], 404, path)

    def test_altri_metodi_su_api(self):
        self.assertEqual(self.req('POST', '/api/progress', b'{}')[0], 405)
        self.assertEqual(self.req('DELETE', '/api/progress')[0], 405)
        self.assertEqual(self.req('GET', '/api/altro')[0], 404)

    # ---- /api/runs: una prova = un file immutabile (data/runs/<id>.json), il server non ne conosce il formato
    RID = '1796377200000-timed-0a1b2c3d'

    def put_run(self, rid, obj=None, raw=None):
        body = raw if raw is not None else json.dumps(obj).encode()
        return self.req('PUT', '/api/runs/' + rid, body, {'Content-Type': 'application/json'})

    def test_prove_elenco_vuoto(self):
        st, body, h = self.req('GET', '/api/runs')
        self.assertEqual(st, 200)
        self.assertEqual(json.loads(body), {'ids': [], 'deleted': []})
        self.assertIn('no-store', h['Cache-Control'])

    def test_prova_crea_legge_e_non_si_sovrascrive(self):
        st, _, _ = self.put_run(self.RID, {'score': 'A', 'n': 1})
        self.assertEqual(st, 201)
        self.assertEqual(json.loads(self.req('GET', '/api/runs/' + self.RID)[1]), {'score': 'A', 'n': 1})
        self.assertEqual(json.loads(self.req('GET', '/api/runs')[1]), {'ids': [self.RID], 'deleted': []})
        self.assertTrue(os.path.exists(os.path.join(os.path.dirname(self.data), 'runs', self.RID + '.json')))
        st, _, _ = self.put_run(self.RID, {'score': 'A', 'n': 2})
        self.assertEqual(st, 200)
        self.assertEqual(json.loads(self.req('GET', '/api/runs/' + self.RID)[1]), {'score': 'A', 'n': 1})

    def test_prove_elenco_ordinato_e_senza_file_estranei(self):
        ids = ['1796377300000-wait-ffffffff', self.RID, '1796377100000-timed-00000000']
        for i in ids:
            self.assertEqual(self.put_run(i, {'i': i})[0], 201)
        d = os.path.join(os.path.dirname(self.data), 'runs')
        for stray in ('note.txt', '.run-x.tmp', 'ABC.json', '1796-timed-xx.json'):
            open(os.path.join(d, stray), 'w').write('{}')
        self.assertEqual(json.loads(self.req('GET', '/api/runs')[1])['ids'], sorted(ids))

    def test_prova_id_non_valido_e_inesistente(self):
        for bad in ('..', '..%2f..%2fprogress', 'abc', 'x' * 80, '1796377200000-altro-0a1b2c3d', '1796377200000-timed-0A1B2C3D', '1796377200000-timed-0a1b2c3d.json'):
            self.assertEqual(self.put_run(bad, {'a': 1})[0], 400, bad)
            self.assertEqual(self.req('GET', '/api/runs/' + bad)[0], 400, bad)
        self.assertEqual(self.req('GET', '/api/runs/' + self.RID)[0], 404)
        self.assertFalse(os.path.exists(os.path.join(os.path.dirname(self.data), 'runs', 'abc.json')))

    def test_prova_corpo_non_valido_o_troppo_grande(self):
        self.assertEqual(self.put_run(self.RID, raw=b'non json')[0], 400)
        self.assertEqual(self.put_run(self.RID, raw=b'[1,2]')[0], 400)
        big = json.dumps({'x': 'a' * (server.MAX_RUN_BYTES + 1)}).encode()
        self.assertEqual(self.put_run(self.RID, raw=big)[0], 413)
        self.assertEqual(json.loads(self.req('GET', '/api/runs')[1]), {'ids': [], 'deleted': []})

    def test_prove_non_toccano_i_progressi_e_i_file_dati_non_si_servono(self):
        self.put_run(self.RID, {'a': 1})
        self.assertEqual(json.loads(self.req('GET', '/api/progress')[1]), {})
        self.assertEqual(self.req('GET', '/data/runs/' + self.RID + '.json')[0], 404)

    def runs_dir(self):
        return os.path.join(os.path.dirname(self.data), 'runs')

    def test_prova_cancellata_sparisce_e_lascia_la_lapide(self):
        self.put_run(self.RID, {'a': 1})
        st, _, h = self.req('DELETE', '/api/runs/' + self.RID)
        self.assertEqual(st, 200)
        self.assertIn('no-store', h['Cache-Control'])
        self.assertEqual(self.req('GET', '/api/runs/' + self.RID)[0], 404)
        self.assertEqual(json.loads(self.req('GET', '/api/runs')[1]), {'ids': [], 'deleted': [self.RID]})
        self.assertFalse(os.path.exists(os.path.join(self.runs_dir(), self.RID + '.json')))

    def test_prova_cancellata_non_si_puo_ricreare(self):
        self.put_run(self.RID, {'a': 1})
        self.req('DELETE', '/api/runs/' + self.RID)
        st, _, _ = self.put_run(self.RID, {'a': 1})
        self.assertEqual(st, 410)
        self.assertEqual(json.loads(self.req('GET', '/api/runs')[1]), {'ids': [], 'deleted': [self.RID]})
        self.assertEqual(self.req('GET', '/api/runs/' + self.RID)[0], 404)

    def test_cancellare_e_idempotente_anche_senza_la_prova(self):
        self.assertEqual(self.req('DELETE', '/api/runs/' + self.RID)[0], 200)
        self.assertEqual(self.req('DELETE', '/api/runs/' + self.RID)[0], 200)
        self.assertEqual(json.loads(self.req('GET', '/api/runs')[1]), {'ids': [], 'deleted': [self.RID]})
        self.assertEqual(self.put_run(self.RID, {'a': 1})[0], 410)

    def test_cancellare_una_prova_non_tocca_le_altre_e_l_elenco_e_ordinato(self):
        other = '1796377100000-timed-00000000'
        later = '1796377300000-wait-ffffffff'
        for i in (self.RID, other, later):
            self.put_run(i, {'i': i})
        self.req('DELETE', '/api/runs/' + later)
        self.req('DELETE', '/api/runs/' + other)
        self.assertEqual(json.loads(self.req('GET', '/api/runs')[1]), {'ids': [self.RID], 'deleted': sorted([other, later])})
        self.assertEqual(json.loads(self.req('GET', '/api/runs/' + self.RID)[1]), {'i': self.RID})

    def test_cancellare_id_non_valido_e_altri_metodi_ancora_vietati(self):
        for bad in ('..', '..%2f..%2fprogress', 'abc', '1796377200000-timed-0A1B2C3D', '1796377200000-timed-0a1b2c3d.json'):
            self.assertEqual(self.req('DELETE', '/api/runs/' + bad)[0], 400, bad)
        self.assertEqual(self.req('DELETE', '/api/runs')[0], 405)
        self.assertEqual(self.req('POST', '/api/runs/' + self.RID, b'{}')[0], 405)
        self.assertEqual(self.req('DELETE', '/api/progress')[0], 405)

    def test_elenco_cancellate_senza_file_estranei(self):
        os.makedirs(self.runs_dir())
        for stray in ('note.deleted', '.x.deleted', 'ABC.deleted', '1796-timed-xx.deleted'):
            open(os.path.join(self.runs_dir(), stray), 'w').write('')
        self.assertEqual(json.loads(self.req('GET', '/api/runs')[1]), {'ids': [], 'deleted': []})


if __name__ == '__main__':
    unittest.main()
