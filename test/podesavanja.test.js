// 16.12.2026 – migracija 008: ko vidi odgovore za nastavnike i delimično bodovanje pitanja sa više tačnih odgovora.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { primeniMigracije } from '../src/migracije.js';
import { napraviAplikaciju } from '../src/app.js';
import { deoZaVise } from '../src/sadrzaj.js';
import { napraviTestBazu, testPodesavanja, tihLog } from './pomocno.js';

const TV = 'https://tehnikavozila.com', SP = 'https://svetprogramiranja.com';
let baza, app, adm, nastavnik, ucenik, odeljenje;
const kolacic = (r) => r.headers['set-cookie'].find((x) => x.startsWith('sp_sesija=')).split(';')[0];
const zahtev = (metod, putanja, c, telo, poreklo = TV) => {
  const z = request(app)[metod](putanja).set('Origin', poreklo);
  if (c) z.set('Cookie', c);
  return telo === undefined ? z : z.send(telo);
};
async function registruj(nadimak, uloga) {
  const r = await zahtev('post', '/v1/nalog/registracija', null, { nadimak, lozinka: 'tajna-lozinka-1', prihvatam: true });
  if (uloga) await baza.query('UPDATE korisnici SET uloga = $2 WHERE id = $1', [r.body.korisnik.id, uloga]);
  return kolacic(r);
}
const vidi = async (c, poreklo) => (await zahtev('get', '/v1/podesavanja', c, undefined, poreklo)).body.odgovori;
const postavi = (c, odgovori) => zahtev('post', '/v1/admin/podesavanja', c, { odgovori });
let n = 0;
async function udji(dodatak, broj = 1, saglasan = true) {
  const r = await zahtev('post', '/v1/admin/testiranja', adm, { odeljenje_id: odeljenje, test: 'test_transmisija', naslov: 'Test', ...dodatak });
  assert.equal(r.status, 201);
  await zahtev('post', `/v1/admin/testiranja/${r.body.testiranje.id}/otvori`, adm, { sati: 1 });
  const u = await zahtev('post', `/v1/testiranja/${r.body.testiranje.id}/ulazak`, null, { broj, sifra: r.body.sifra, saglasan_odgovori: saglasan });
  assert.equal(u.status, 201);
  return { id: r.body.testiranje.id, c: kolacic(u), ulazak: u.body.testiranje };
}
// pitanje 1: 4 tačna od 5 ponuđenih; pitanje 2: jedan tačan
const predaj = (c, izabrano, dodatak = {}) => zahtev('post', '/v1/rezultati', c, {
  test: 'test_transmisija', naslov: 'Test', kljuc: `izrada-${++n}-bodovanje`, max_poeni: 2,
  odgovori: [{ pitanje: 1, tema: 'A', tacno: false, poeni: 1 }, { pitanje: 2, tema: 'A', tacno: true, poeni: 1 }],
  sadrzaj: [
    { pitanje: 1, tip: 'vise', tekst: 'P', ponudjeno: ['a', 'b', 'c', 'd', 'e'], izabrano, tacno: [0, 1, 2, 3] },
    { pitanje: 2, tip: 'jedan', tekst: 'P', ponudjeno: ['a', 'b'], izabrano: [0], tacno: [0] }
  ], ...dodatak
});

before(async () => {
  baza = await napraviTestBazu();
  await primeniMigracije(baza, { log: tihLog });
  app = napraviAplikaciju({ podesavanja: testPodesavanja({ RATE_LIMIT_PER_MINUTE: '5000' }), baza, log: tihLog });
  ucenik = await registruj('Obican_Ucenik');
  nastavnik = await registruj('Buduci_Nastavnik', 'nastavnik');
  adm = await registruj('Glavni_Admin', 'admin');
  odeljenje = (await zahtev('post', '/v1/admin/odeljenja', adm, { naziv: 'M46', godina: 2026, ucenika: 5 })).body.odeljenje.id;
});
after(async () => { await baza.zatvori(); });

test('podešavanja menja i čita samo admin', async () => {
  for (const [c, status] of [[null, 401], [ucenik, 403], [nastavnik, 403]]) {
    assert.equal((await postavi(c, 'svi')).status, status);
    assert.equal((await zahtev('get', '/v1/admin/podesavanja', c)).status, status);
  }
  assert.equal((await zahtev('get', '/v1/admin/podesavanja', adm)).body.odgovori, 'admin');
  assert.equal((await postavi(adm, 'bilo-ko')).status, 400);
});

test('odgovore podrazumevano vidi samo admin; prekidač važi odmah i samo za svoj sajt', async () => {
  const ne = { dugme: false, sifra: false };
  assert.deepEqual(await vidi(adm), { dugme: true, sifra: false });
  for (const c of [null, ucenik, nastavnik]) assert.deepEqual(await vidi(c), ne);
  await postavi(adm, 'sifra');
  for (const c of [null, ucenik]) assert.deepEqual(await vidi(c), { dugme: true, sifra: true });
  assert.deepEqual(await vidi(adm), { dugme: true, sifra: false });
  assert.deepEqual(await vidi(null, SP), ne);
  await postavi(adm, 'svi');
  assert.deepEqual(await vidi(ucenik), { dugme: true, sifra: false });
  const t = await udji({});
  assert.deepEqual(await vidi(t.c), ne, 'učenik u testiranju nikad');
  assert.equal((await postavi(t.c, 'svi')).status, 403);
  await postavi(adm, 'admin');
  assert.deepEqual(await vidi(ucenik), ne);
});

test('deo boda: primer vlasnika, kazna i granice', () => {
  const T4 = [0, 1, 2, 3];
  assert.equal(deoZaVise([0, 1, 2], T4, 100), 0.75);
  assert.equal(deoZaVise([0, 1, 2, 4], T4, 100), 0.5);
  assert.equal(deoZaVise([0, 1, 2, 4], T4, 0), 0.75);
  assert.equal(deoZaVise([0, 1, 2, 4], T4, 200), 0.25);
  assert.equal(deoZaVise(T4, T4, 100), 1);
  assert.equal(deoZaVise([4], T4, 100), 0);
  assert.equal(deoZaVise([], T4, 100), 0);
  assert.equal(deoZaVise([0, 1, 2], [0, 1, 2], 100), 1);
  assert.equal(deoZaVise([0], [0, 1, 2], 100), 0.33);
});

test('testiranje: podrazumevano strogo, izbor se čuva i stiže učeniku, loš izbor se odbija', async () => {
  const strogo = await udji({});
  assert.deepEqual([strogo.ulazak.vise_nacin, strogo.ulazak.vise_kazna], ['strogo', 100]);
  assert.equal((await predaj(strogo.c, [0, 1, 2])).body.pokusaj.poeni, 1);
  const t = await udji({ vise_nacin: 'delimicno', vise_kazna: 50 });
  const ja = (await zahtev('get', '/v1/nalog/ja', t.c)).body.testiranje;
  assert.deepEqual([ja.vise_nacin, ja.vise_kazna, ja.redni_broj > 0, !!ja.otvoreno_do], ['delimicno', 50, true, true]);
  for (const los of [{ vise_nacin: 'blago' }, { vise_nacin: 'delimicno', vise_kazna: -1 }, { vise_nacin: 'delimicno', vise_kazna: 301 }, { vise_kazna: '50' }]) {
    assert.equal((await zahtev('post', '/v1/admin/testiranja', adm, { odeljenje_id: odeljenje, test: 'test_transmisija', ...los })).status, 400);
  }
});

test('delimično bodovanje: servis računa iz odgovora, i bez dozvole za čuvanje teksta', async () => {
  const t = await udji({ vise_nacin: 'delimicno', vise_kazna: 100 });
  const r = await predaj(t.c, [0, 1, 2], { odgovori: [{ pitanje: 1, tema: 'A', tacno: true, poeni: 1, osvojeno: 1 }, { pitanje: 2, tema: 'A', tacno: true, poeni: 1 }] });
  assert.deepEqual([r.status, r.body.pokusaj.poeni, r.body.pokusaj.procenat], [201, 1.75, 87.5]);
  const p = (await zahtev('get', `/v1/admin/pokusaji/${r.body.pokusaj.id}`, adm)).body;
  assert.deepEqual(p.odgovori.map((o) => [o.tacno, o.osvojeno === null ? null : Number(o.osvojeno)]), [[false, 0.75], [true, null]]);
  const bez = await udji({ vise_nacin: 'delimicno', vise_kazna: 100 }, 2, false);
  const r2 = await predaj(bez.c, [0, 1, 4]);
  assert.deepEqual([r2.body.pokusaj.poeni, r2.body.odgovori_sacuvani], [1.25, false]);
});

test('van testiranja i pri strogom bodovanju osvojeno sa sajta nema uticaja', async () => {
  const odg = { odgovori: [{ pitanje: 1, tacno: false, poeni: 1, osvojeno: 0.75 }, { pitanje: 2, tacno: true, poeni: 1 }] };
  assert.equal((await predaj(ucenik, [0, 1, 2], odg)).body.pokusaj.poeni, 1);
  assert.equal((await predaj((await udji({})).c, [0, 1, 2], odg)).body.pokusaj.poeni, 1);
});
