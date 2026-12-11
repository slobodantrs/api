// 11.12.2026 – oblast testa i nazivi tema (migracija 005) i admin pregled po učenicima i temama (GET /v1/admin/pregled).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { primeniMigracije } from '../src/migracije.js';
import { napraviAplikaciju } from '../src/app.js';
import { napraviTestBazu, testPodesavanja, tihLog } from './pomocno.js';

let baza, app, cA, cB, cAdmin, idA;
const SAJT = 'https://svetprogramiranja.com';
const TV = 'https://tehnikavozila.com';
const kolacic = (r) => (r.headers['set-cookie'] || []).find((x) => x.startsWith('sp_sesija=')).split(';')[0];

async function registruj(nadimak, lozinka = 'tajna-lozinka-1') {
  const r = await request(app).post('/v1/nalog/registracija').set('Origin', SAJT).send({ nadimak, lozinka, prihvatam: true });
  return { id: r.body.korisnik.id, c: kolacic(r) };
}

const telo = (tacni, dodatak = {}) => ({
  test: 'python_osnove_test', verzija: 1, jezik: 'sr', naslov: 'Test: osnovni Python', oblast: 'Osnovni Python',
  teme: { petlje: 'Petlje', liste: 'Liste' }, max_poeni: 4, skala: [50, 65, 80, 90],
  odgovori: [
    { pitanje: 1, tema: 'petlje', tacno: tacni[0], poeni: 1 },
    { pitanje: 2, tema: 'petlje', tacno: tacni[1], poeni: 1 },
    { pitanje: 3, tema: 'liste', tacno: tacni[2], poeni: 1 },
    { pitanje: 4, tema: 'liste', tacno: tacni[3], poeni: 1 }
  ],
  ...dodatak
});
const posalji = (c, t, origin = SAJT) => request(app).post('/v1/rezultati').set('Origin', origin).set('Cookie', c).send(t);
const pregled = (upit = '') => request(app).get('/v1/admin/pregled' + upit).set('Cookie', cAdmin);

before(async () => {
  baza = await napraviTestBazu();
  await primeniMigracije(baza, { log: tihLog });
  app = napraviAplikaciju({ podesavanja: testPodesavanja(), baza, log: tihLog });
  const a = await registruj('Ucenik_A'); cA = a.c; idA = a.id;
  cB = (await registruj('Ucenik_B')).c;
  const ad = await registruj('Glavni_Admin', 'admin-lozinka-1');
  await baza.query("UPDATE korisnici SET uloga = 'admin' WHERE id = $1", [ad.id]);
  cAdmin = ad.c;
  assert.equal((await posalji(cA, telo([true, true, true, false]))).status, 201);
  assert.equal((await posalji(cA, telo([true, false, false, false]))).status, 201);
  assert.equal((await posalji(cB, telo([false, false, true, true]))).status, 201);
  // test sa drugog sajta, bez oblasti – u pregledu ide pod naslov testa
  assert.equal((await posalji(cB, { ...telo([true, true, true, true]), test: 'test_kocnice', naslov: 'Test: kočnice', oblast: undefined, teme: undefined }, TV)).status, 201);
});
after(async () => { await baza.zatvori(); });

test('oblast i nazivi tema se upisuju uz test', async () => {
  const { rows: [t] } = await baza.query("SELECT oblast, teme FROM testovi WHERE oznaka = 'python_osnove_test'");
  assert.equal(t.oblast, 'Osnovni Python');
  assert.deepEqual(t.teme, { petlje: 'Petlje', liste: 'Liste' });
});

test('rezultat bez oblasti ne briše postojeću oblast', async () => {
  assert.equal((await posalji(cA, { ...telo([true, true, true, true]), oblast: undefined, teme: undefined })).status, 201);
  const { rows: [t] } = await baza.query("SELECT oblast, teme FROM testovi WHERE oznaka = 'python_osnove_test'");
  assert.equal(t.oblast, 'Osnovni Python');
  assert.equal(t.teme.petlje, 'Petlje');
});

test('pregled: samo admin', async () => {
  assert.equal((await request(app).get('/v1/admin/pregled')).status, 401);
  assert.equal((await request(app).get('/v1/admin/pregled').set('Cookie', cA)).status, 403);
});

test('pregled: učenici, teme i ćelije', async () => {
  const r = await pregled();
  assert.equal(r.status, 200);
  const a = r.body.korisnici.find((k) => k.nadimak === 'Ucenik_A');
  assert.equal(a.broj_pokusaja, 3);
  assert.deepEqual(a.oblasti, ['Osnovni Python']);
  const b = r.body.korisnici.find((k) => k.nadimak === 'Ucenik_B');
  assert.deepEqual([...b.oblasti].sort(), ['Osnovni Python', 'Test: kočnice']);
  const petlje = r.body.teme.find((t) => t.oblast === 'Osnovni Python' && t.tema === 'petlje');
  assert.equal(petlje.naziv, 'Petlje');
  // Ucenik_A, petlje: 3 pokušaja × 2 pitanja = 6 odgovora, tačnih 2 + 1 + 2 = 5
  const c = r.body.celije.find((x) => x.korisnik_id === idA && x.tema === 'petlje');
  assert.equal(c.ukupno, 6);
  assert.equal(c.tacnih, 5);
});

test('pregled: filteri sajt i oblast', async () => {
  const tv = await pregled('?sajt=tehnikavozila');
  assert.deepEqual(tv.body.korisnici.map((k) => k.nadimak), ['Ucenik_B']);
  assert.ok(tv.body.teme.every((t) => t.oblast === 'Test: kočnice'));
  const py = await pregled('?oblast=' + encodeURIComponent('Osnovni Python'));
  assert.equal(py.body.korisnici.length, 2);
  assert.ok(py.body.teme.every((t) => t.oblast === 'Osnovni Python'));
});

test('pokušaji imaju oblast i filter po oblasti', async () => {
  const r = await request(app).get('/v1/admin/pokusaji?oblast=' + encodeURIComponent('Test: kočnice')).set('Cookie', cAdmin);
  assert.equal(r.body.ukupno, 1);
  assert.equal(r.body.pokusaji[0].oblast, 'Test: kočnice');
});

test('pitanja bez teme idu u kolonu „ceo test“', async () => {
  const t = { ...telo([true, false, true, true]), test: 'kviz_bez_tema', naslov: 'Kviz bez tema', oblast: undefined, teme: undefined };
  t.odgovori = t.odgovori.map((o) => ({ ...o, tema: null }));
  assert.equal((await posalji(cA, t)).status, 201);
  const r = await pregled('?oblast=' + encodeURIComponent('Kviz bez tema'));
  assert.deepEqual(r.body.teme, [{ oblast: 'Kviz bez tema', tema: '', naziv: 'ceo test' }]);
  assert.equal(r.body.celije[0].tacnih, 3);
});
