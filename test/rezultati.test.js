// 10.12.2026 – faza 3: čuvanje rezultata testa i admin pregled „Ko je radio testove“ (filteri, detalji, CSV, statistika).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { primeniMigracije } from '../src/migracije.js';
import { napraviAplikaciju } from '../src/app.js';
import { izracunajOcenu, procitajSkalu } from '../src/routes/rezultati.js';
import { napraviTestBazu, testPodesavanja, tihLog } from './pomocno.js';

let baza, app, cUcenik, cDrugi, cAdmin;
const SAJT = 'https://svetprogramiranja.com';

const kolacic = (r) => (r.headers['set-cookie'] || []).find((x) => x.startsWith('sp_sesija=')).split(';')[0];

async function registruj(nadimak, lozinka = 'tajna-lozinka-1') {
  const r = await request(app).post('/v1/nalog/registracija').set('Origin', SAJT).send({ nadimak, lozinka, prihvatam: true });
  return { id: r.body.korisnik.id, c: kolacic(r) };
}

// rezultat kao što ga šalje testOblast.js: 4 pitanja po 1 poen, tačna prva tri
function rezultat(dodatak = {}) {
  return {
    test: 'python_osnove_test', verzija: 1, jezik: 'sr', sajt: 'svetprogramiranja.com', naslov: 'Test: osnovni Python',
    max_poeni: 4, trajanje_s: 300, skala: [50, 65, 80, 90],
    odgovori: [
      { pitanje: 1, tema: 'ispis', tacno: true, poeni: 1 },
      { pitanje: 2, tema: 'petlje', tacno: true, poeni: 1 },
      { pitanje: 3, tema: 'petlje', tacno: true, poeni: 1 },
      { pitanje: 4, tema: 'liste', tacno: false, poeni: 1 }
    ],
    ...dodatak
  };
}

const posalji = (c, telo) => request(app).post('/v1/rezultati').set('Origin', SAJT).set('Cookie', c || '').send(telo);

before(async () => {
  baza = await napraviTestBazu();
  await primeniMigracije(baza, { log: tihLog });
  app = napraviAplikaciju({ podesavanja: testPodesavanja(), baza, log: tihLog });
  cUcenik = (await registruj('Ucenik_A')).c;
  cDrugi = (await registruj('Ucenik_B')).c;
  const a = await registruj('Glavni_Admin', 'admin-lozinka-1');
  await baza.query("UPDATE korisnici SET uloga = 'admin' WHERE id = $1", [a.id]);
  cAdmin = a.c;
});
after(async () => { await baza.zatvori(); });

test('ocena po skali kao na sajtu', () => {
  assert.equal(izracunajOcenu(49.4, [50, 65, 80, 90]), 1);
  assert.equal(izracunajOcenu(49.6, [50, 65, 80, 90]), 2);   // zaokružuje se kao Math.round u testOblast.js
  assert.equal(izracunajOcenu(75, [50, 65, 80, 90]), 3);
  assert.equal(izracunajOcenu(100, [50, 65, 80, 90]), 5);
  assert.deepEqual(procitajSkalu([90, 80, 65, 50]), [50, 65, 80, 90]);   // neispravna → podrazumevana
  assert.deepEqual(procitajSkalu([40, 55, 70, 85]), [40, 55, 70, 85]);
});

test('bez prijave rezultat se ne čuva (401)', async () => {
  const r = await posalji(null, rezultat());
  assert.equal(r.status, 401);
});

test('prijavljen učenik čuva rezultat; poeni, procenat i ocenu računa servis', async () => {
  const r = await posalji(cUcenik, rezultat({ poeni: 4, procenat: 100, ocena: 5 }));   // lažni zbir se ne uzima u obzir
  assert.equal(r.status, 201);
  assert.equal(r.body.pokusaj.poeni, 3);
  assert.equal(r.body.pokusaj.procenat, 75);
  assert.equal(r.body.pokusaj.ocena, 3);
  const { rows: t } = await baza.query("SELECT naslov, broj_pitanja, jezik FROM testovi WHERE oznaka = 'python_osnove_test'");
  assert.deepEqual(t, [{ naslov: 'Test: osnovni Python', broj_pitanja: 4, jezik: 'sr' }]);
  const { rows: o } = await baza.query('SELECT count(*)::int AS n FROM odgovori WHERE pokusaj_id = $1', [r.body.pokusaj.id]);
  assert.equal(o[0].n, 4);
});

test('neispravan rezultat se odbija', async () => {
  for (const [dodatak, greska] of [
    [{ test: 'Los Test!' }, 'los_test'],
    [{ odgovori: [] }, 'losi_odgovori'],
    [{ odgovori: [{ pitanje: 1, tacno: true, poeni: 1 }, { pitanje: 1, tacno: false, poeni: 1 }] }, 'losi_odgovori'],
    [{ odgovori: [{ pitanje: 1, tacno: 'da', poeni: 1 }] }, 'losi_odgovori'],
    [{ max_poeni: 0 }, 'losi_poeni'],
    [{ max_poeni: 2 }, 'losi_poeni']   // osvojeno 3 > 2
  ]) {
    const r = await posalji(cUcenik, rezultat(dodatak));
    assert.equal(r.status, 400, JSON.stringify(dodatak));
    assert.equal(r.body.greska, greska);
  }
});

test('učenik vidi svoj rezultat u „moji podaci“, a ne vidi admin pregled', async () => {
  const m = await request(app).get('/v1/nalog/moji-podaci').set('Cookie', cUcenik);
  assert.equal(m.body.pokusaji.length, 1);
  assert.equal(m.body.pokusaji[0].naslov, 'Test: osnovni Python');
  assert.equal((await request(app).get('/v1/admin/pokusaji').set('Cookie', cUcenik)).status, 403);
  assert.equal((await request(app).get('/v1/admin/pokusaji.csv').set('Cookie', cUcenik)).status, 403);
});

test('admin: ko je radio testove – nadimak, test, vreme, rezultat; filteri', async () => {
  await posalji(cDrugi, rezultat({
    test: 'python_basics_test', jezik: 'en', naslov: 'Test: Python Basics',
    odgovori: [1, 2, 3, 4].map((pitanje) => ({ pitanje, tema: 'ispis', tacno: true, poeni: 1 }))
  }));
  await posalji(cUcenik, rezultat());   // drugi pokušaj istog učenika

  const sve = await request(app).get('/v1/admin/pokusaji').set('Cookie', cAdmin);
  assert.equal(sve.status, 200);
  assert.equal(sve.body.ukupno, 3);
  const prvi = sve.body.pokusaji[0];
  for (const polje of ['nadimak', 'test', 'naslov', 'zavrseno', 'trajanje_s', 'procenat', 'ocena']) assert.ok(polje in prvi, polje);

  const poNadimku = await request(app).get('/v1/admin/pokusaji?nadimak=ucenik_a').set('Cookie', cAdmin);
  assert.equal(poNadimku.body.ukupno, 2);
  assert.ok(poNadimku.body.pokusaji.every((p) => p.nadimak === 'Ucenik_A'));

  const poTestu = await request(app).get('/v1/admin/pokusaji?test=python_basics_test').set('Cookie', cAdmin);
  assert.equal(poTestu.body.ukupno, 1);
  assert.equal(poTestu.body.pokusaji[0].ocena, 5);

  const danas = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Belgrade' });
  assert.equal((await request(app).get(`/v1/admin/pokusaji?od=${danas}&do=${danas}`).set('Cookie', cAdmin)).body.ukupno, 3);
  assert.equal((await request(app).get('/v1/admin/pokusaji?do=2020-01-01').set('Cookie', cAdmin)).body.ukupno, 0);

  // detalji jednog pokušaja: odgovor na svako pitanje
  const d = await request(app).get(`/v1/admin/pokusaji/${prvi.id}`).set('Cookie', cAdmin);
  assert.equal(d.status, 200);
  assert.equal(d.body.odgovori.length, 4);
  assert.equal((await request(app).get('/v1/admin/pokusaji/999999').set('Cookie', cAdmin)).status, 404);
});

test('admin: katalog testova, statistika po pitanju, CSV za Excel', async () => {
  const t = await request(app).get('/v1/admin/testovi').set('Cookie', cAdmin);
  const py = t.body.testovi.find((x) => x.oznaka === 'python_osnove_test');
  assert.equal(py.broj_pokusaja, 2);
  assert.equal(py.prosek_procenat, 75);

  const s = await request(app).get('/v1/admin/statistika?test=python_osnove_test').set('Cookie', cAdmin);
  assert.deepEqual(s.body.pitanja.map((p) => p.procenat_tacnih), [100, 100, 100, 0]);

  const csv = await request(app).get('/v1/admin/pokusaji.csv?test=python_osnove_test').set('Cookie', cAdmin);
  assert.equal(csv.status, 200);
  assert.match(csv.headers['content-type'], /text\/csv/);
  const redovi = csv.text.replace(/^﻿/, '').trim().split('\r\n');
  // 15.12.2026 – nove kolone (migracija 006) su na kraju; ranije se red završavao sa „ocena“
  assert.equal(redovi[0], 'id;nadimak;sajt;test;naslov;jezik;zavrseno;trajanje_s;poeni;max_poeni;procenat;ocena;broj;predmet;smer;stanje;poslato;ocenjeno;nastavnik_poeni;nastavnik_ocena;nastavnik_komentar;testiranje');   // 11.12.2026 – kolona sajt
  assert.equal(redovi.length, 3);
  assert.match(redovi[1], /;Ucenik_A;svetprogramiranja;python_osnove_test;/);
});

test('brisanje naloga briše i njegove rezultate iz admin pregleda', async () => {
  await request(app).delete('/v1/nalog').set('Origin', SAJT).set('Cookie', cDrugi).send({ lozinka: 'tajna-lozinka-1' });
  const r = await request(app).get('/v1/admin/pokusaji?test=python_basics_test').set('Cookie', cAdmin);
  assert.equal(r.body.ukupno, 0);
});

// 10.12.2026 – nalog bez prijave 2 godine se briše (politika privatnosti); admin i aktivni nalozi ostaju
import { ocistiStareNaloge } from '../src/ciscenje.js';
test('čišćenje briše naloge bez prijave 2 godine, ali ne admina', async () => {
  await baza.query("UPDATE korisnici SET poslednja_prijava = now() - interval '25 months' WHERE nadimak IN ('Ucenik_A', 'Glavni_Admin')");
  const { nalozi } = await ocistiStareNaloge(baza);
  assert.equal(nalozi, 1);
  const { rows } = await baza.query('SELECT nadimak FROM korisnici ORDER BY nadimak');
  assert.deepEqual(rows.map((r) => r.nadimak), ['Glavni_Admin']);
  const { rows: p } = await baza.query('SELECT count(*)::int AS n FROM pokusaji');
  assert.equal(p[0].n, 0);
});
