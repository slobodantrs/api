// 11.12.2026 – polje sajt (migracija 004): sajt testa iz zaglavlja Origin, filteri po sajtu u admin pregledu, sajt u „moji podaci“.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, copyFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import request from 'supertest';
import { primeniMigracije } from '../src/migracije.js';
import { napraviAplikaciju } from '../src/app.js';
import { odrediSajt } from '../src/routes/rezultati.js';
import { napraviTestBazu, testPodesavanja, tihLog } from './pomocno.js';

const MIGRACIJE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'migrations');
const SP = 'https://svetprogramiranja.com';
const TV = 'https://tehnikavozila.com';

let baza, app, cUcenik, cAdmin;
const kolacic = (r) => (r.headers['set-cookie'] || []).find((x) => x.startsWith('sp_sesija=')).split(';')[0];

async function registruj(nadimak, lozinka = 'tajna-lozinka-1') {
  const r = await request(app).post('/v1/nalog/registracija').set('Origin', TV).send({ nadimak, lozinka, prihvatam: true });
  return { id: r.body.korisnik.id, c: kolacic(r) };
}

// isti test (ista oznaka) na oba sajta; tačna prva dva od tri pitanja
const rezultat = (dodatak = {}) => ({
  test: 'test_kocenje', verzija: 1, jezik: 'sr', naslov: 'Test – Kočenje', max_poeni: 3,
  odgovori: [
    { pitanje: 4, tema: 'ABS', tacno: true, poeni: 1 },
    { pitanje: 7, tema: 'Diskovi', tacno: true, poeni: 1 },
    { pitanje: 11, tema: 'Diskovi', tacno: false, poeni: 1 }
  ],
  ...dodatak
});
const posalji = (poreklo, c, telo) => {
  const z = request(app).post('/v1/rezultati').set('Cookie', c);
  return (poreklo ? z.set('Origin', poreklo) : z).send(telo);
};

before(async () => {
  baza = await napraviTestBazu();
  await primeniMigracije(baza, { log: tihLog });
  app = napraviAplikaciju({ podesavanja: testPodesavanja(), baza, log: tihLog });
  cUcenik = (await registruj('Vozac_1')).c;
  const a = await registruj('Admin_Vozila', 'admin-lozinka-1');
  await baza.query("UPDATE korisnici SET uloga = 'admin' WHERE id = $1", [a.id]);
  cAdmin = a.c;
});
after(async () => { await baza.zatvori(); });

test('migracija 004: stari zapisi (domen) dobijaju kratku oznaku sajta', async () => {
  // baza sa migracijama 001–003, kao pre ove izmene
  const folder = await mkdtemp(path.join(tmpdir(), 'migracije-'));
  const b = await napraviTestBazu();
  try {
    for (const f of (await readdir(MIGRACIJE)).filter((f) => /^00[1-3]_/.test(f))) await copyFile(path.join(MIGRACIJE, f), path.join(folder, f));
    await primeniMigracije(b, { log: tihLog, folder });
    await b.query(`INSERT INTO testovi (oznaka, sajt, jezik, naslov, broj_pitanja) VALUES
      ('python_osnove_test', 'svetprogramiranja.com', 'sr', 'A', 15), ('test_kocenje', 'tehnikavozila.com', 'sr', 'B', 10)`);
    const nove = await primeniMigracije(b, { log: tihLog });
    assert.ok(nove.includes('004_sajt_testa.sql'));
    const { rows } = await b.query('SELECT oznaka, sajt FROM testovi ORDER BY oznaka');
    assert.deepEqual(rows, [{ oznaka: 'python_osnove_test', sajt: 'svetprogramiranja' }, { oznaka: 'test_kocenje', sajt: 'tehnikavozila' }]);
    await assert.rejects(b.query("INSERT INTO testovi (oznaka, sajt, jezik, naslov, broj_pitanja) VALUES ('x_test', 'drugi', 'sr', 'C', 1)"));
  } finally {
    await b.zatvori();
    await rm(folder, { recursive: true, force: true });
  }
});

test('odrediSajt: Origin ima prednost, telo samo za lokalnu probu', () => {
  assert.equal(odrediSajt(TV, 'svetprogramiranja'), 'tehnikavozila');
  assert.equal(odrediSajt('https://www.tehnikavozila.com'), 'tehnikavozila');
  assert.equal(odrediSajt('https://simulacije.svetprogramiranja.com', 'tehnikavozila'), 'simulacije');
  assert.equal(odrediSajt(SP, 'tehnikavozila.com'), 'svetprogramiranja');
  assert.equal(odrediSajt('http://localhost:4322', 'tehnikavozila'), 'tehnikavozila');
  assert.equal(odrediSajt('http://127.0.0.1:4321', 'svetprogramiranja.com'), 'svetprogramiranja');   // stari oblik iz testOblast.js
  assert.equal(odrediSajt(undefined, 'simulacije.svetprogramiranja.com'), 'simulacije');
  assert.equal(odrediSajt(undefined, 'nepoznat.com'), 'svetprogramiranja');
  assert.equal(odrediSajt(undefined, undefined), 'svetprogramiranja');
});

test('rezultat sa tehnikavozila.com se beleži kao sajt tehnikavozila (bez obzira na telo)', async () => {
  const r = await posalji(TV, cUcenik, rezultat({ sajt: 'svetprogramiranja.com' }));
  assert.equal(r.status, 201);
  assert.equal(r.body.pokusaj.sajt, 'tehnikavozila');
  assert.equal(r.body.pokusaj.ocena, 3);   // 2 od 3 = 66,67 % → 3
});

test('ista oznaka testa na dva sajta su dva testa; statistika i pregled se ne mešaju', async () => {
  const sve = rezultat().odgovori.map((o) => ({ ...o, tacno: true }));
  assert.equal((await posalji(SP, cUcenik, rezultat({ odgovori: sve }))).status, 201);
  // bez Origin-a (lokalna proba, zahtev bez pregledača) uzima se sajt iz tela
  assert.equal((await posalji(null, cUcenik, rezultat({ sajt: 'tehnikavozila' }))).status, 201);

  const { rows } = await baza.query("SELECT sajt, count(*)::int AS n FROM testovi WHERE oznaka = 'test_kocenje' GROUP BY sajt ORDER BY sajt");
  assert.deepEqual(rows, [{ sajt: 'svetprogramiranja', n: 1 }, { sajt: 'tehnikavozila', n: 1 }]);

  const tv = await request(app).get('/v1/admin/pokusaji?sajt=tehnikavozila').set('Cookie', cAdmin);
  assert.equal(tv.body.ukupno, 2);
  assert.ok(tv.body.pokusaji.every((p) => p.sajt === 'tehnikavozila'));
  assert.equal((await request(app).get('/v1/admin/pokusaji?sajt=svetprogramiranja').set('Cookie', cAdmin)).body.ukupno, 1);
  assert.equal((await request(app).get('/v1/admin/pokusaji?sajt=simulacije').set('Cookie', cAdmin)).body.ukupno, 0);
  assert.equal((await request(app).get('/v1/admin/pokusaji?sajt=nepoznat').set('Cookie', cAdmin)).body.ukupno, 3);   // nepoznat filter se ne primenjuje

  const testovi = await request(app).get('/v1/admin/testovi?sajt=tehnikavozila').set('Cookie', cAdmin);
  assert.deepEqual(testovi.body.testovi.map((t) => [t.sajt, t.oznaka, t.broj_pokusaja]), [['tehnikavozila', 'test_kocenje', 2]]);
  assert.equal((await request(app).get('/v1/admin/testovi').set('Cookie', cAdmin)).body.testovi.length, 2);

  // statistika po pitanju (redni broj pitanja = broj pitanja u spisku testa)
  const sTv = await request(app).get('/v1/admin/statistika?test=test_kocenje&sajt=tehnikavozila').set('Cookie', cAdmin);
  assert.equal(sTv.body.sajt, 'tehnikavozila');
  assert.deepEqual(sTv.body.pitanja.map((p) => [p.pitanje, p.procenat_tacnih]), [[4, 100], [7, 100], [11, 0]]);
  const sSp = await request(app).get('/v1/admin/statistika?test=test_kocenje&sajt=svetprogramiranja').set('Cookie', cAdmin);
  assert.deepEqual(sSp.body.pitanja.map((p) => p.procenat_tacnih), [100, 100, 100]);
  const sOba = await request(app).get('/v1/admin/statistika?test=test_kocenje').set('Cookie', cAdmin);
  assert.deepEqual(sOba.body.pitanja.map((p) => p.odgovora), [3, 3, 3]);

  const csv = await request(app).get('/v1/admin/pokusaji.csv?sajt=svetprogramiranja').set('Cookie', cAdmin);
  const redovi = csv.text.replace(/^﻿/, '').trim().split('\r\n');
  assert.equal(redovi.length, 2);
  assert.match(redovi[1], /;Vozac_1;svetprogramiranja;test_kocenje;/);
});

test('„moji podaci“ za svaki rezultat vraćaju i sajt', async () => {
  const m = await request(app).get('/v1/nalog/moji-podaci').set('Cookie', cUcenik);
  assert.equal(m.body.pokusaji.length, 3);
  assert.deepEqual(m.body.pokusaji.map((p) => p.sajt).sort(), ['svetprogramiranja', 'tehnikavozila', 'tehnikavozila']);
});

test('učenik ne vidi admin filter po sajtu', async () => {
  assert.equal((await request(app).get('/v1/admin/pokusaji?sajt=tehnikavozila').set('Cookie', cUcenik)).status, 403);
  assert.equal((await request(app).get('/v1/admin/testovi?sajt=tehnikavozila').set('Cookie', cUcenik)).status, 403);
});
