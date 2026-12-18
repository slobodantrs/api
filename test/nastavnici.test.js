// 17.12.2026 – nalozi nastavnika (migracija 011): pravljenje i aktivacija, prijava samo na svom sajtu, pauza i istek,
// vlasništvo (nastavnik A ne vidi ništa od B, ne vidi lične naloge ni vežbe učenika), ograničenja, brisanje, dnevnik.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { primeniMigracije } from '../src/migracije.js';
import { napraviAplikaciju } from '../src/app.js';
import { napraviTestBazu, testPodesavanja, tihLog } from './pomocno.js';

const SP = 'https://svetprogramiranja.com';
const TV = 'https://tehnikavozila.com';
const TEST = 'python_osnove_test';
let baza, app, adm, ucenik, skola;

const kolacic = (r) => (r.headers['set-cookie'] || []).find((x) => x.startsWith('sp_sesija=')).split(';')[0];
const zahtev = (metod, putanja, c, telo, poreklo = SP) => {
  const z = request(app)[metod](putanja).set('Origin', poreklo);
  if (c) z.set('Cookie', c);
  return telo === undefined ? z : z.send(telo);
};
async function registruj(nadimak) {
  const r = await zahtev('post', '/v1/nalog/registracija', null, { nadimak, lozinka: 'tajna-lozinka-1', prihvatam: true });
  return { id: r.body.korisnik.id, c: kolacic(r) };
}
const LOZINKA = 'nastavnik-lozinka-1';
// admin pravi nastavnika, nastavnik aktivira nalog; vraća { id, nadimak, c }
async function nastavnik(nadimak, dodatak = {}, poreklo = SP) {
  const r = await zahtev('post', '/v1/admin/nastavnici', adm.c, { nadimak, ime: 'Ime Prezime', eposta: `${nadimak}@skola.edu.rs`, skola_id: skola, ...dodatak }, poreklo);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.match(r.body.kod, /^NAST-[A-Z0-9]{4}-[A-Z0-9]{4}$/);
  const a = await zahtev('post', '/v1/nalog/aktivacija', null, { nadimak, kod: r.body.kod.toLowerCase(), lozinka: LOZINKA, prihvatam: true }, poreklo);
  assert.equal(a.status, 200, JSON.stringify(a.body));
  return { id: r.body.nastavnik.id, nadimak, c: kolacic(a) };
}
const rezultat = (n) => ({
  test: TEST, naslov: 'Python osnove', kljuc: `nastavnici-${n}`, max_poeni: 1,
  odgovori: [{ pitanje: 1, tema: 'promenljive', tacno: true, poeni: 1 }]
});
let brojac = 0;
// učenik br. 1 odeljenja uđe u otvoreno testiranje i preda test; vraća id pokušaja
async function predaj(t) {
  const u = await zahtev('post', `/v1/testiranja/${t.id}/ulazak`, null, { broj: 1, sifra: t.sifra });
  assert.equal(u.status, 201, JSON.stringify(u.body));
  const r = await zahtev('post', '/v1/rezultati', kolacic(u), rezultat(++brojac));
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.pokusaj.id;
}
async function odeljenjeSaTestiranjem(c, naziv) {
  const o = await zahtev('post', '/v1/admin/odeljenja', c, { naziv, godina: 2026, ucenika: 3 });
  assert.equal(o.status, 201, JSON.stringify(o.body));
  const t = await zahtev('post', '/v1/admin/testiranja', c, { odeljenje_id: o.body.odeljenje.id, test: TEST, naslov: 'Python osnove' });
  assert.equal(t.status, 201, JSON.stringify(t.body));
  assert.equal((await zahtev('post', `/v1/admin/testiranja/${t.body.testiranje.id}/otvori`, c, { sati: 1 })).status, 200);
  return { odeljenje: o.body.odeljenje, t: { id: t.body.testiranje.id, sifra: t.body.sifra } };
}

let A, B, a, b, licniPokusaj;
before(async () => {
  baza = await napraviTestBazu();
  await primeniMigracije(baza, { log: tihLog });
  app = napraviAplikaciju({ podesavanja: testPodesavanja({ RATE_LIMIT_PER_MINUTE: '5000', LOGIN_ATTEMPTS_PER_15_MIN: '50' }), baza, log: tihLog });
  ucenik = await registruj('Licni_Ucenik');
  adm = await registruj('Glavni_Admin');
  await baza.query("UPDATE korisnici SET uloga = 'admin' WHERE id = $1", [adm.id]);
  const s = await zahtev('post', '/v1/admin/skole', adm.c, { naziv: 'OŠ Probna', mesto: 'Beograd' });
  assert.equal(s.status, 201);
  skola = s.body.skola.id;
  A = await nastavnik('n_prvi');
  B = await nastavnik('n_drugi');
  a = await odeljenjeSaTestiranjem(A.c, 'A7');
  b = await odeljenjeSaTestiranjem(B.c, 'B7');
  a.pokusaj = await predaj(a.t);
  b.pokusaj = await predaj(b.t);
  // lična vežba učenika sa sopstvenim nalogom (nastavnik je ne sme videti)
  licniPokusaj = (await zahtev('post', '/v1/rezultati', ucenik.c, rezultat(++brojac))).body.pokusaj.id;
});
after(async () => { await baza.zatvori(); });

test('rute za nastavnike i škole: samo admin; nastavnik i učenik ne', async () => {
  for (const [m, p] of [['get', '/nastavnici'], ['post', '/nastavnici'], ['patch', '/nastavnici/1'], ['post', '/nastavnici/1/kod'], ['delete', '/nastavnici/1'],
    ['get', '/skole'], ['post', '/skole'], ['patch', '/skole/1'], ['get', '/dnevnik'], ['get', '/baza'], ['get', '/korisnici'], ['get', '/podesavanja']]) {
    assert.equal((await zahtev(m, '/v1/admin' + p, null)).status, 401, m + p);
    assert.equal((await zahtev(m, '/v1/admin' + p, ucenik.c)).status, 403, m + p);
    assert.equal((await zahtev(m, '/v1/admin' + p, A.c)).status, 403, m + p);
  }
  assert.equal((await zahtev('get', '/v1/admin/moj-pregled', ucenik.c)).status, 403);
});

test('aktivacija: kod jednom, pogrešan kod, kratka lozinka, uslovi; prijava pre aktivacije ne uspeva', async () => {
  const r = await zahtev('post', '/v1/admin/nastavnici', adm.c, { nadimak: 'n_treci', ime: 'Treći', eposta: 'treci@skola.edu.rs', skola_id: skola });
  assert.equal(r.body.nastavnik.stanje, 'ceka_aktivaciju');
  const { rows: [z] } = await baza.query('SELECT kod_hes FROM kodovi_za_ulaz WHERE korisnik_id = $1', [r.body.nastavnik.id]);
  assert.ok(!z.kod_hes.includes(r.body.kod.replace(/-/g, '')), 'u bazi je samo heš koda');
  const prijava = (lozinka) => zahtev('post', '/v1/nalog/prijava', null, { nadimak: 'n_treci', lozinka });
  assert.equal((await prijava(r.body.kod)).status, 401);
  const akt = (t) => zahtev('post', '/v1/nalog/aktivacija', null, { nadimak: 'n_treci', kod: r.body.kod, lozinka: LOZINKA, prihvatam: true, ...t });
  assert.equal((await akt({ kod: 'NAST-AAAA-BBBB' })).status, 401);
  assert.equal((await akt({ lozinka: 'kratka123' })).body.greska, 'losa_lozinka');
  assert.equal((await akt({ prihvatam: false })).body.greska, 'nisu_prihvaceni_uslovi');
  assert.equal((await zahtev('post', '/v1/nalog/aktivacija', null, { nadimak: 'n_treci', kod: r.body.kod, lozinka: LOZINKA, prihvatam: true }, TV)).body.greska, 'drugi_sajt');
  assert.equal((await akt({ kod: r.body.kod.replace(/-/g, ' ') })).status, 200);
  assert.equal((await akt()).status, 401, 'kod važi samo jednom');
  assert.equal((await prijava(LOZINKA)).status, 200);
  assert.equal((await zahtev('get', '/v1/nalog/ja', kolacic(await prijava(LOZINKA)))).body.korisnik.sajt, 'svetprogramiranja');
});

test('prijava nastavnika samo na svom sajtu; nalog za drugi sajt sa nastavkom', async () => {
  const r = await zahtev('post', '/v1/nalog/prijava', null, { nadimak: 'n_prvi', lozinka: LOZINKA }, TV);
  assert.equal(r.status, 403);
  assert.equal(r.body.greska, 'drugi_sajt');
  assert.match(r.body.poruka, /svetprogramiranja\.com/);
  // sesija sa svetprogramiranja ne radi na panelu tehnikavozila
  assert.equal((await zahtev('get', '/v1/admin/odeljenja?sajt=tehnikavozila', A.c, undefined, TV)).status, 403);
  assert.equal((await zahtev('post', '/v1/admin/nastavnici', adm.c, { nadimak: 'n_prvi', ime: 'X', eposta: 'x@skola.edu.rs', skola_id: skola }, TV)).body.greska, 'nadimak_zauzet');
  const tv = await nastavnik('n_prvi_tv', {}, TV);
  // 18.12.2026 – poruke nastavniku sa tehnikavozila.com imaju adresu tog sajta
  assert.match((await zahtev('delete', '/v1/nalog', tv.c, { lozinka: LOZINKA }, TV)).body.poruka, /kontakt@tehnikavozila\.com/);
  assert.equal((await zahtev('get', '/v1/admin/odeljenja', tv.c, undefined, TV)).body.odeljenja.length, 0);
  // admin svakog sajta vidi samo svoje nastavnike
  const spisak = async (sajt) => (await zahtev('get', `/v1/admin/nastavnici?sajt=${sajt}`, adm.c)).body.nastavnici.map((n) => n.nadimak);
  assert.ok((await spisak('tehnikavozila')).includes('n_prvi_tv'));
  assert.ok(!(await spisak('svetprogramiranja')).includes('n_prvi_tv'));
  assert.ok(!(await spisak('tehnikavozila')).includes('n_prvi'));
});

test('nastavnik A ne vidi ništa od nastavnika B; admin vidi sve', async () => {
  const odA = (await zahtev('get', '/v1/admin/odeljenja?sajt=svetprogramiranja', A.c)).body.odeljenja.map((o) => o.naziv);
  assert.deepEqual(odA, ['A7']);
  const odAdm = (await zahtev('get', '/v1/admin/odeljenja?sajt=svetprogramiranja', adm.c)).body.odeljenja.map((o) => o.naziv);
  assert.ok(odAdm.includes('A7') && odAdm.includes('B7'));
  assert.deepEqual((await zahtev('get', '/v1/admin/testiranja', A.c)).body.testiranja.map((t) => t.id), [a.t.id]);
  // tuđe odeljenje i testiranje su za A „ne postoji“
  for (const [m, p, telo] of [['post', `/odeljenja/${b.odeljenje.id}/brojevi`, { ucenika: 4 }], ['delete', `/odeljenja/${b.odeljenje.id}`, { potvrda: b.odeljenje.kod }],
    ['post', '/testiranja', { odeljenje_id: b.odeljenje.id, test: TEST }], ['get', `/testiranja/${b.t.id}`], ['post', `/testiranja/${b.t.id}/otvori`, { sati: 1 }],
    ['post', `/testiranja/${b.t.id}/zatvori`, {}], ['post', `/testiranja/${b.t.id}/sifra`, {}], ['post', `/testiranja/${b.t.id}/oslobodi`, { korisnik_id: 1 }],
    ['delete', `/testiranja/${b.t.id}`], ['get', `/pokusaji/${b.pokusaj}`], ['put', `/pokusaji/${b.pokusaj}/ocena`, { poeni: 1, ocena: 5 }]]) {
    assert.equal((await zahtev(m, '/v1/admin' + p, A.c, telo)).status, 404, m + p);
  }
  // rezultati: samo iz svojih testiranja – ni B, ni lične vežbe
  const pok = (await zahtev('get', '/v1/admin/pokusaji', A.c)).body;
  assert.deepEqual(pok.pokusaji.map((p) => p.id), [a.pokusaj]);
  assert.equal(pok.ukupno, 1);
  assert.equal((await zahtev('get', `/v1/admin/pokusaji/${licniPokusaj}`, A.c)).status, 404);
  assert.equal((await zahtev('get', `/v1/admin/pokusaji?korisnik_id=${ucenik.id}`, A.c)).body.pokusaji.length, 0);
  const csv = (await zahtev('get', '/v1/admin/pokusaji.csv', A.c)).text.trim().split('\r\n');
  assert.equal(csv.length, 2);
  assert.equal((await zahtev('get', '/v1/admin/pregled', A.c)).body.korisnici.length, 1);
  assert.equal((await zahtev('get', `/v1/admin/statistika?test=${TEST}`, A.c)).body.pitanja[0].odgovora, 1);
  assert.equal((await zahtev('get', '/v1/admin/testovi', A.c)).body.testovi.find((t) => t.oznaka === TEST).broj_pokusaja, 1);
  assert.equal((await zahtev('get', '/v1/admin/ceka', A.c)).status, 200);
  // svoje: pregled i ocena
  assert.equal((await zahtev('get', `/v1/admin/pokusaji/${a.pokusaj}`, A.c)).status, 200);
  assert.equal((await zahtev('put', `/v1/admin/pokusaji/${a.pokusaj}/ocena`, A.c, { poeni: 1, ocena: 5 })).status, 200);
  // admin vidi sve pokušaje
  assert.equal((await zahtev('get', '/v1/admin/pokusaji', adm.c)).body.ukupno, 3);
});

// 17.12.2026 – smer odeljenja: unos pri pravljenju i izmena; nastavnik menja samo svoje odeljenje
test('smer odeljenja: unos, izmena i brisanje; tuđe odeljenje ne', async () => {
  const smer = 'Elektrotehničar informacionih tehnologija';
  const o = await zahtev('post', '/v1/admin/odeljenja', A.c, { naziv: 'S1', godina: 2026, ucenika: 2, smer });
  assert.equal(o.status, 201);
  assert.equal(o.body.odeljenje.smer, smer);
  const id = a.odeljenje.id;
  let r = await zahtev('patch', `/v1/admin/odeljenja/${id}`, A.c, { smer: '  Prirodno-matematički smer ' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.odeljenje.smer, 'Prirodno-matematički smer');
  assert.equal(r.body.odeljenje.naziv, 'A7', 'oznaka se ne menja');
  assert.equal((await zahtev('patch', `/v1/admin/odeljenja/${id}`, B.c, { smer: 'tuđe' })).status, 404);
  assert.equal((await zahtev('patch', `/v1/admin/odeljenja/${id}`, ucenik.c, { smer: 'x' })).status, 403);
  assert.equal((await zahtev('patch', `/v1/admin/odeljenja/${id}`, A.c, { smer: 'x'.repeat(101) })).status, 400);
  assert.equal((await zahtev('patch', `/v1/admin/odeljenja/${id}`, A.c, {})).status, 400);
  r = await zahtev('patch', `/v1/admin/odeljenja/${id}`, adm.c, { smer: '' });
  assert.equal(r.status, 200);
  assert.equal(r.body.odeljenje.smer, null);
  assert.equal((await zahtev('delete', `/v1/admin/odeljenja/${o.body.odeljenje.id}`, A.c, { potvrda: 'S1_2026' })).status, 200);
});

test('ograničenja: odeljenja, učenici, otvorena testiranja, zauzeće baze', async () => {
  const C = await nastavnik('n_ogranicen', { ogranicenja: { odeljenja: 2, po_odeljenju: 10, ucenika: 15 } });
  const novo = (naziv, ucenika) => zahtev('post', '/v1/admin/odeljenja', C.c, { naziv, godina: 2026, ucenika });
  assert.equal((await novo('C1', 11)).body.greska, 'ogranicenje');
  const c1 = (await novo('C1', 10)).body.odeljenje;
  assert.equal((await novo('C2', 6)).body.greska, 'ogranicenje', 'ukupno najviše 15 učenika');
  const c2 = (await novo('C2', 5)).body.odeljenje;
  assert.equal((await novo('C3', 1)).body.greska, 'ogranicenje', 'najviše 2 odeljenja');
  assert.equal((await zahtev('post', `/v1/admin/odeljenja/${c2.id}/brojevi`, C.c, { ucenika: 6 })).body.greska, 'ogranicenje');
  const p = (await zahtev('get', '/v1/admin/moj-pregled', C.c)).body;
  assert.deepEqual([p.uloga, p.ogranicenja.odeljenja, p.iskorisceno.odeljenja, p.iskorisceno.ucenika, p.skola], ['nastavnik', 2, 2, 15, 'OŠ Probna, Beograd']);
  // najviše 3 istovremeno otvorena testiranja
  const ids = [];
  for (let i = 0; i < 4; i++) ids.push((await zahtev('post', '/v1/admin/testiranja', C.c, { odeljenje_id: c1.id, test: TEST })).body.testiranje.id);
  for (const id of ids.slice(0, 3)) assert.equal((await zahtev('post', `/v1/admin/testiranja/${id}/otvori`, C.c, { sati: 1 })).status, 200);
  assert.equal((await zahtev('post', `/v1/admin/testiranja/${ids[3]}/otvori`, C.c, { sati: 1 })).body.greska, 'ogranicenje');
  // testiranja po odeljenju (admin smanji ograničenje)
  assert.equal((await zahtev('patch', `/v1/admin/nastavnici/${C.id}`, adm.c, { ogranicenja: { testiranja: 4 } })).status, 200);
  assert.equal((await zahtev('post', '/v1/admin/testiranja', C.c, { odeljenje_id: c1.id, test: TEST })).body.greska, 'ogranicenje');
  // baza „puna“ (granica 1 MB): nastavnik ne može nova odeljenja ni testiranja, admin može
  const malaBaza = napraviAplikaciju({ podesavanja: testPodesavanja({ RATE_LIMIT_PER_MINUTE: '5000', DATABASE_LIMIT_MB: '1' }), baza, log: tihLog });
  const r = await request(malaBaza).post('/v1/admin/testiranja').set('Origin', SP).set('Cookie', C.c).send({ odeljenje_id: c2.id, test: TEST });
  assert.equal(r.body.greska, 'ogranicenje');
  assert.match(r.body.poruka, /skoro puna/);
  const baz = (await request(malaBaza).get('/v1/admin/baza').set('Origin', SP).set('Cookie', adm.c)).body.baza;
  assert.equal(baz.stop, true);
});

// 18.12.2026 – ista oznaka odeljenja kod različitih nastavnika
test('ista oznaka: drugi nastavnik dobija nastavak, isti nastavnik ne može dva puta', async () => {
  const N = await nastavnik('n_oznaka_tv', {}, TV);
  const napravi = (c, naziv) => zahtev('post', '/v1/admin/odeljenja', c, { naziv, godina: 2026, ucenika: 2 }, TV);
  assert.equal((await napravi(adm.c, 'M49')).body.odeljenje.kod, 'M49_2026');
  const r = await napravi(N.c, 'm49');
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.deepEqual([r.body.odeljenje.naziv, r.body.odeljenje.kod], ['m49-N2', 'm49-N2_2026']);
  const { rows } = await baza.query("SELECT nadimak FROM korisnici WHERE nadimak LIKE 'm49-N2%' ORDER BY nadimak");
  assert.deepEqual(rows.map((x) => x.nadimak), ['m49-N2_2026_ucenik1', 'm49-N2_2026_ucenik2']);
  for (const [c, naziv] of [[N.c, 'M49'], [N.c, 'm49-N2'], [adm.c, 'M49']]) {
    const d = await napravi(c, naziv);
    assert.equal(d.status, 409);
    assert.match(d.body.poruka, /Već imaš odeljenje/);
  }
  // nastavnik vidi samo svoje; testiranje u njemu radi
  const spisak = (await zahtev('get', '/v1/admin/odeljenja?sajt=tehnikavozila', N.c, undefined, TV)).body.odeljenja;
  assert.deepEqual(spisak.map((o) => o.naziv), ['m49-N2']);
  assert.equal((await zahtev('post', '/v1/admin/testiranja', N.c, { odeljenje_id: spisak[0].id, test: 'test_transmisija' }, TV)).status, 201);
  // dva istovremena zahteva istog nastavnika prave jedno odeljenje
  const dva = await Promise.all([napravi(N.c, 'S42'), napravi(N.c, 'S42')]);
  assert.deepEqual(dva.map((x) => x.status).sort(), [201, 409]);
});

test('pauza, istek i novi kod: nastavnik odmah gubi pristup', async () => {
  const D = await nastavnik('n_pauza');
  const odeljenja = () => zahtev('get', '/v1/admin/odeljenja', D.c);
  assert.equal((await odeljenja()).status, 200);
  assert.equal((await zahtev('patch', `/v1/admin/nastavnici/${D.id}`, adm.c, { stanje: 'pauziran' })).status, 200);
  assert.equal((await odeljenja()).status, 401, 'pauza briše sesije');
  assert.equal((await zahtev('post', '/v1/nalog/prijava', null, { nadimak: 'n_pauza', lozinka: LOZINKA })).body.greska, 'nalog_pauziran');
  await zahtev('patch', `/v1/admin/nastavnici/${D.id}`, adm.c, { stanje: 'aktivan', vazi_do: '2020-08-31' });
  const pr = await zahtev('post', '/v1/nalog/prijava', null, { nadimak: 'n_pauza', lozinka: LOZINKA });
  assert.equal(pr.body.greska, 'nalog_istekao');
  assert.equal((await zahtev('get', '/v1/admin/nastavnici', adm.c)).body.nastavnici.find((n) => n.nadimak === 'n_pauza').stanje, 'istekao');
  await zahtev('patch', `/v1/admin/nastavnici/${D.id}`, adm.c, { vazi_do: '2099-08-31' });
  const c = kolacic(await zahtev('post', '/v1/nalog/prijava', null, { nadimak: 'n_pauza', lozinka: LOZINKA }));
  // istek dok je prijavljen: sesija postoji, ali panel ne radi
  await baza.query("UPDATE korisnici SET vazi_do = '2020-08-31' WHERE id = $1", [D.id]);
  assert.equal((await zahtev('get', '/v1/admin/odeljenja', c)).body.greska, 'nalog_istekao');
  await baza.query("UPDATE korisnici SET vazi_do = '2099-08-31' WHERE id = $1", [D.id]);
  // novi kod: stara lozinka i sesije prestaju
  const k = await zahtev('post', `/v1/admin/nastavnici/${D.id}/kod`, adm.c, {});
  assert.equal(k.status, 200);
  assert.equal((await zahtev('get', '/v1/admin/odeljenja', c)).status, 401);
  assert.equal((await zahtev('post', '/v1/nalog/prijava', null, { nadimak: 'n_pauza', lozinka: LOZINKA })).status, 401);
  const ak = await zahtev('post', '/v1/nalog/aktivacija', null, { nadimak: 'n_pauza', kod: k.body.kod, lozinka: 'nova-lozinka-22', prihvatam: true });
  assert.equal(ak.status, 200);
  // nastavnik ne briše svoj nalog sam; admin ga ne briše ni ne menja mu lozinku preko „Korisnici“
  assert.equal((await zahtev('delete', '/v1/nalog', kolacic(ak), { lozinka: 'nova-lozinka-22' })).body.greska, 'nastavnik');
  assert.equal((await zahtev('post', `/v1/admin/korisnici/${D.id}/lozinka`, adm.c, { nova_lozinka: 'nesto-novo-123' })).body.greska, 'nastavnik');
  assert.equal((await zahtev('delete', `/v1/admin/korisnici/${D.id}`, adm.c, {})).body.greska, 'nastavnik');
  assert.ok(!(await zahtev('get', '/v1/admin/korisnici', adm.c)).body.korisnici.some((x) => x.uloga === 'nastavnik'));
});

test('brisanje nastavnika: potvrda nadimkom; odeljenja se prenose na admina ili brišu; dnevnik bez podataka učenika', async () => {
  const E = await nastavnik('n_prenos');
  const F = await nastavnik('n_brisanje');
  const e = await odeljenjeSaTestiranjem(E.c, 'E7');
  const f = await odeljenjeSaTestiranjem(F.c, 'F7');
  await predaj(f.t);
  assert.equal((await zahtev('delete', `/v1/admin/nastavnici/${E.id}`, adm.c, { potvrda: 'pogresno', odeljenja: 'prenesi' })).body.greska, 'nema_potvrde');
  assert.equal((await zahtev('delete', `/v1/admin/nastavnici/${E.id}`, adm.c, { potvrda: 'n_prenos' })).body.greska, 'nema_izbora');
  assert.equal((await zahtev('delete', `/v1/admin/nastavnici/${E.id}`, adm.c, { potvrda: 'n_prenos', odeljenja: 'prenesi' })).status, 200);
  assert.equal((await baza.query('SELECT nastavnik_id FROM grupe WHERE id = $1', [e.odeljenje.id])).rows[0].nastavnik_id, adm.id);
  assert.equal((await zahtev('delete', `/v1/admin/nastavnici/${F.id}`, adm.c, { potvrda: 'n_brisanje', odeljenja: 'obrisi' })).status, 200);
  assert.equal((await baza.query('SELECT count(*)::int AS n FROM grupe WHERE id = $1', [f.odeljenje.id])).rows[0].n, 0);
  assert.equal((await baza.query("SELECT count(*)::int AS n FROM korisnici WHERE nadimak LIKE 'F7_2026_%'")).rows[0].n, 0);
  const d = (await zahtev('get', '/v1/admin/dnevnik', adm.c)).body.dnevnik;
  assert.ok(d.some((x) => x.radnja === 'obrisan_nastavnik' && x.nadimak === 'n_brisanje'));
  assert.ok(d.some((x) => x.radnja === 'novi_nastavnik' && x.admin === 'Glavni_Admin'));
  assert.ok(!JSON.stringify(d).includes('_ucenik'), 'dnevnik bez naloga učenika');
});

test('škole i podaci nastavnika: provera unosa; najviše 10 nastavnika po sajtu', async () => {
  assert.equal((await zahtev('post', '/v1/admin/skole', adm.c, { naziv: 'OŠ Probna', mesto: 'Beograd' })).status, 409);
  assert.equal((await zahtev('post', '/v1/admin/skole', adm.c, { naziv: 'X', mesto: '' })).status, 400);
  const novi = (t) => zahtev('post', '/v1/admin/nastavnici', adm.c, { nadimak: 'n_los', ime: 'A B', eposta: 'a@b.rs', skola_id: skola, ...t });
  assert.equal((await novi({ eposta: 'nije-adresa' })).body.greska, 'losa_eposta');
  assert.equal((await novi({ skola_id: 99999 })).body.greska, 'nema_skole');
  assert.equal((await novi({ nadimak: 'admin' })).body.greska, 'los_nadimak');
  assert.equal((await novi({ ogranicenja: { odeljenja: -1 } })).body.greska, 'lose_ogranicenje');
  const { rows: [{ n }] } = await baza.query("SELECT count(*)::int AS n FROM korisnici WHERE uloga = 'nastavnik' AND sajt = 'svetprogramiranja'");
  for (let i = n; i < 10; i++) assert.equal((await novi({ nadimak: `n_popuna${i}` })).status, 201);
  assert.equal((await novi({ nadimak: 'n_jedanaesti' })).body.greska, 'previse_nastavnika');
});

// 17.12.2026 – automatsko brisanje (src/ciscenje.js): odeljenja 30 dana posle isteka, nalog godinu dana posle isteka,
// neaktiviran nalog 30 dana posle isteka koda, nastavnik bez prijave 2 godine zajedno sa nalozima učenika; dnevnik godinu dana
import { ocistiStareNaloge } from '../src/ciscenje.js';
test('čišćenje: odeljenja i nalozi nastavnika po isteku, bez naloga učenika bez odeljenja', async () => {
  await baza.query("DELETE FROM korisnici WHERE nadimak LIKE 'n_popuna%'");   // prethodni test je popunio 10 mesta
  const G = await nastavnik('n_cisti_odeljenja');
  const H = await nastavnik('n_cisti_nalog');
  const I = await nastavnik('n_cisti_prijava');
  const g = await odeljenjeSaTestiranjem(G.c, 'G7');
  await predaj(g.t);
  const h = await odeljenjeSaTestiranjem(H.c, 'H7');
  const i = await odeljenjeSaTestiranjem(I.c, 'I7');
  const neaktiviran = (await zahtev('post', '/v1/admin/nastavnici', adm.c, { nadimak: 'n_cisti_kod', ime: 'X', eposta: 'x@skola.edu.rs', skola_id: skola })).body.nastavnik.id;
  const broj = async (sql, p) => (await baza.query(sql, p)).rows[0].n;
  const odeljenja = (nazivi) => broj('SELECT count(*)::int AS n FROM grupe WHERE naziv = ANY($1)', [nazivi]);
  const ucenika = (naziv) => broj("SELECT count(*)::int AS n FROM korisnici WHERE nadimak LIKE $1", [`${naziv}_2026_%`]);
  // istekao pre 29 dana: ništa se ne briše; pre 31 dan: brišu se odeljenja, nalog ostaje
  await baza.query("UPDATE korisnici SET vazi_do = current_date - 29 WHERE id = $1", [G.id]);
  await ocistiStareNaloge(baza);
  assert.equal(await odeljenja(['G7']), 1);
  await baza.query("UPDATE korisnici SET vazi_do = current_date - 31 WHERE id = $1", [G.id]);
  const r = await ocistiStareNaloge(baza);
  assert.equal(await odeljenja(['G7']), 0);
  assert.equal(await ucenika('G7'), 0);
  assert.ok(r.odeljenja >= 1 && r.ucenika >= 3);
  assert.equal(await broj('SELECT count(*)::int AS n FROM korisnici WHERE id = $1', [G.id]), 1, 'nalog ostaje da ga admin produži');
  assert.equal((await zahtev('get', '/v1/admin/nastavnici', adm.c)).body.nastavnici.find((n) => n.id === G.id).stanje, 'istekao');
  // godinu dana posle isteka: nalog nastavnika
  await baza.query("UPDATE korisnici SET vazi_do = current_date - 366 WHERE id = $1", [H.id]);
  await ocistiStareNaloge(baza);
  assert.equal(await broj('SELECT count(*)::int AS n FROM korisnici WHERE id = $1', [H.id]), 0);
  assert.equal(await odeljenja(['H7']), 0);
  assert.equal(await ucenika('H7'), 0);
  // 2 godine bez prijave: nastavnik, odeljenje i nalozi učenika
  await baza.query("UPDATE korisnici SET poslednja_prijava = now() - interval '25 months' WHERE id = $1", [I.id]);
  await ocistiStareNaloge(baza);
  assert.equal(await broj('SELECT count(*)::int AS n FROM korisnici WHERE id = $1', [I.id]), 0);
  assert.equal(await ucenika('I7'), 0);
  // neaktiviran nalog: 30 dana posle isteka koda
  assert.equal(await broj('SELECT count(*)::int AS n FROM korisnici WHERE id = $1', [neaktiviran]), 1);
  await baza.query("UPDATE kodovi_za_ulaz SET istice = now() - interval '31 days' WHERE korisnik_id = $1", [neaktiviran]);
  await ocistiStareNaloge(baza);
  assert.equal(await broj('SELECT count(*)::int AS n FROM korisnici WHERE id = $1', [neaktiviran]), 0);
  // aktivni nastavnici, admin i njihova odeljenja ostaju; dnevnik stariji od godinu dana se briše
  assert.equal(await odeljenja(['A7', 'B7']), 2);
  await baza.query("INSERT INTO dnevnik_admina (vreme, radnja) VALUES (now() - interval '13 months', 'stara_radnja')");
  await ocistiStareNaloge(baza);
  assert.equal(await broj("SELECT count(*)::int AS n FROM dnevnik_admina WHERE radnja = 'stara_radnja'"), 0);
  assert.ok(await broj('SELECT count(*)::int AS n FROM dnevnik_admina') > 0);
  void h; void i;
});
