// 16.12.2026 – odeljenja i testiranja (migracija 007): pravljenje, ulazak sa šifrom, prava sesije testiranja, predaja, oslobađanje, brisanje.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { primeniMigracije } from '../src/migracije.js';
import { napraviAplikaciju } from '../src/app.js';
import { predloziSifru } from '../src/routes/odeljenja.js';
import { napraviTestBazu, testPodesavanja, tihLog } from './pomocno.js';

const TV = 'https://tehnikavozila.com';
const TEST = 'test_transmisija';
const MTMV = 'Mašinski tehničar motornih vozila (MTMV)';
let baza, app, adm, ucenik, odeljenje;
const dnevnik = [];

const kolacicCeo = (r) => (r.headers['set-cookie'] || []).find((x) => x.startsWith('sp_sesija='));
const kolacic = (r) => kolacicCeo(r).split(';')[0];
const zahtev = (metod, putanja, c, telo, poreklo = TV) => {
  const z = request(app)[metod](putanja).set('Origin', poreklo);
  if (c) z.set('Cookie', c);
  return telo === undefined ? z : z.send(telo);
};
async function registruj(nadimak) {
  const r = await zahtev('post', '/v1/nalog/registracija', null, { nadimak, lozinka: 'tajna-lozinka-1', prihvatam: true, saglasan_odgovori: true });
  return { id: r.body.korisnik.id, c: kolacic(r) };
}
let n = 0;
const rezultat = (dodatak = {}) => ({
  test: TEST, naslov: 'Test – Transmisija', predmet: 'Motorna vozila', smer: null, kljuc: `izrada-${++n}-odeljenje`, max_poeni: 2,
  odgovori: [{ pitanje: 1, tema: 'Spojnica', tacno: true, poeni: 1 }, { pitanje: 2, tema: 'Menjač', tacno: false, poeni: 1, ceka: true }],
  sadrzaj: [
    { pitanje: 1, tip: 'dopuni', tekst: 'Spojnica je ___.', odgovor: 'frikciona', tacan: 'frikciona' },
    { pitanje: 2, tip: 'opisno', tekst: 'Objasni menjač.', odgovor: 'tajni odgovor učenika', tacan: 'Menja prenosni odnos.' }
  ],
  ...dodatak
});
// novo testiranje, po želji otvoreno
async function testiranje(dodatak = {}, otvori = true) {
  const r = await zahtev('post', '/v1/admin/testiranja', adm.c, { odeljenje_id: odeljenje.id, test: TEST, naslov: 'Test – Transmisija', ...dodatak });
  assert.equal(r.status, 201);
  if (otvori) assert.equal((await zahtev('post', `/v1/admin/testiranja/${r.body.testiranje.id}/otvori`, adm.c, { sati: 1 })).body.testiranje.otvoreno, true);
  return { id: r.body.testiranje.id, naziv: r.body.testiranje.naziv, sifra: r.body.sifra };
}
const udji = (t, broj, dodatak = {}) => zahtev('post', `/v1/testiranja/${t.id}/ulazak`, null, { broj, sifra: t.sifra, ...dodatak });
const uzivo = async (t) => (await zahtev('get', `/v1/admin/testiranja/${t.id}`, adm.c)).body;
const stanje = async (t, broj) => (await uzivo(t)).ucenici.find((u) => u.broj === broj);

before(async () => {
  baza = await napraviTestBazu();
  await primeniMigracije(baza, { log: tihLog });
  const log = { ...tihLog, info: (x) => dnevnik.push(x), error: (...x) => dnevnik.push(x.join(' ')) };
  app = napraviAplikaciju({ podesavanja: testPodesavanja({ RATE_LIMIT_PER_MINUTE: '5000', LOGIN_ATTEMPTS_PER_15_MIN: '3', TEST_PASSWORD_ATTEMPTS_PER_15_MIN: '8' }), baza, log });
  ucenik = await registruj('Obican_Ucenik');
  adm = await registruj('Nastavnik_Admin');
  await baza.query("UPDATE korisnici SET uloga = 'admin' WHERE id = $1", [adm.id]);
  const r = await zahtev('post', '/v1/admin/odeljenja', adm.c, { naziv: 'M46', godina: 2026, ucenika: 5, smer: MTMV });
  assert.equal(r.status, 201);
  odeljenje = r.body.odeljenje;
});
after(async () => { await baza.zatvori(); });

test('admin rute odeljenja i testiranja: samo admin', async () => {
  for (const [m, p] of [['get', '/odeljenja'], ['post', '/odeljenja'], ['post', '/odeljenja/1/brojevi'], ['delete', '/odeljenja/1'],
    ['get', '/testiranja'], ['post', '/testiranja'], ['get', '/testiranja/1'], ['post', '/testiranja/1/otvori'], ['post', '/testiranja/1/zatvori'],
    ['post', '/testiranja/1/sifra'], ['post', '/testiranja/1/oslobodi'], ['delete', '/testiranja/1']]) {
    assert.equal((await zahtev(m, '/v1/admin' + p, null)).status, 401, m + p);
    assert.equal((await zahtev(m, '/v1/admin' + p, ucenik.c)).status, 403, m + p);
  }
});

test('odeljenje: nalozi po brojevima, dopuna, ponovljena oznaka, neispravan unos', async () => {
  assert.deepEqual([odeljenje.kod, odeljenje.ucenika, odeljenje.smer], ['M46_2026', 5, MTMV]);
  const { rows } = await baza.query("SELECT nadimak FROM korisnici WHERE dodeljen ORDER BY id");
  assert.deepEqual(rows.map((x) => x.nadimak), [1, 2, 3, 4, 5].map((b) => `M46_2026_ucenik${b}`));
  const novo = (t) => zahtev('post', '/v1/admin/odeljenja', adm.c, t);
  assert.equal((await novo({ naziv: 'M46', godina: 2026, ucenika: 3 })).status, 409);
  assert.equal((await novo({ naziv: 'M46', godina: 2027, ucenika: 61 })).status, 400);
  assert.equal((await novo({ naziv: 'Petar Petrović', godina: 2026, ucenika: 3 })).status, 400);
  const brojevi = (ucenika) => zahtev('post', `/v1/admin/odeljenja/${odeljenje.id}/brojevi`, adm.c, { ucenika });
  assert.equal((await brojevi(4)).status, 400);
  assert.equal((await brojevi(6)).body.odeljenje.ucenika, 6);
  // oblik nadimka odeljenja ne može da se registruje
  const r = await zahtev('post', '/v1/nalog/registracija', null, { nadimak: 'M47_2026_ucenik1', lozinka: 'tajna-lozinka-1', prihvatam: true });
  assert.equal(r.status, 400);
});

test('nalog odeljenja nema običnu prijavu ni lozinku', async () => {
  for (const lozinka of ['!', 'tajna-lozinka-1']) {
    assert.equal((await zahtev('post', '/v1/nalog/prijava', null, { nadimak: 'M46_2026_ucenik1', lozinka })).status, 401);
  }
  const { korisnik_id } = await stanje(await testiranje({}, false), 1);
  const r = await zahtev('post', `/v1/admin/korisnici/${korisnik_id}/lozinka`, adm.c, { nova_lozinka: 'neka-nova-lozinka' });
  assert.equal(r.status, 409);
});

test('testiranje: redni broj, predlog šifre, samo heš u bazi, svoja šifra, otvaranje i zatvaranje', async () => {
  assert.match(predloziSifru('m46'), /^M46-[2-9A-HJ-NP-Z]{4}$/);
  const a = await testiranje({ test: 'test_pneumatici' }, false), b = await testiranje({ test: 'test_pneumatici', sifra: 'gume 2026' }, false);
  assert.deepEqual([a.naziv, b.naziv, b.sifra], ['M46_test_pneumatici_1', 'M46_test_pneumatici_2', 'GUME2026']);
  const { rows } = await baza.query('SELECT sifra_hes FROM testiranja');
  assert.ok(rows.every((x) => x.sifra_hes.startsWith('scrypt$')));
  assert.doesNotMatch(JSON.stringify(await uzivo(a)), /sifra|scrypt/);
  // naziv testiranja i kratka šifra nisu dozvoljeni
  for (const sifra of ['M46_test_pneumatici_3', 'abc']) {
    assert.equal((await zahtev('post', '/v1/admin/testiranja', adm.c, { odeljenje_id: odeljenje.id, test: 'test_pneumatici', sifra })).status, 400);
  }
  assert.equal((await udji(a, 1)).status, 404);   // još nije otvoreno
  await zahtev('post', `/v1/admin/testiranja/${a.id}/otvori`, adm.c, {});
  const spisak = async (poreklo) => (await zahtev('get', '/v1/testiranja', null, undefined, poreklo)).body.testiranja;
  const [red] = (await spisak(TV)).filter((t) => t.id === a.id);
  assert.deepEqual(Object.keys(red).sort(), ['id', 'naslov', 'odeljenje', 'slobodni', 'test']);   // pre šifre ništa više
  assert.deepEqual(red.slobodni, [1, 2, 3, 4, 5, 6]);
  assert.equal((await spisak('https://svetprogramiranja.com')).length, 0);
  await zahtev('post', `/v1/admin/testiranja/${a.id}/zatvori`, adm.c, {});
  assert.equal((await spisak(TV)).some((t) => t.id === a.id), false);
  assert.equal((await udji(a, 1)).status, 404);
  assert.equal((await zahtev('delete', `/v1/admin/testiranja/${a.id}`, adm.c, {})).status, 200);
});

test('ulazak: šifra bez obzira na velika slova i razmake, kolačić do zatvaranja pregledača, broj samo jednom', async () => {
  const t = await testiranje();
  assert.equal((await udji(t, 2, { sifra: 'POGRESNA' })).status, 401);
  assert.equal((await udji(t, 40)).status, 400);
  const r = await udji(t, 2, { sifra: ' ' + t.sifra.toLowerCase() + ' ' });
  assert.equal(r.status, 201);
  assert.doesNotMatch(kolacicCeo(r), /Max-Age|Expires/i);
  assert.match(kolacicCeo(r), /HttpOnly; Secure; SameSite=Lax/);
  assert.equal((await udji(t, 2)).status, 409);
  const ja = (await zahtev('get', '/v1/nalog/ja', kolacic(r))).body;
  assert.deepEqual([ja.korisnik.nadimak, ja.testiranje.test, ja.testiranje.broj, ja.testiranje.predat, ja.saglasan_odgovori], ['M46_2026_ucenik2', TEST, 2, false, false]);
  // istovremeni ulazak pod istim brojem: uspeva tačno jedan
  const svi = await Promise.all(Array.from({ length: 3 }, () => udji(t, 3)));
  assert.deepEqual(svi.map((x) => x.status).sort(), [201, 409, 409]);
});

test('sesija testiranja sme samo da preda svoj test', async () => {
  const t = await testiranje();
  const c = kolacic(await udji(t, 1));
  const tudj = (await zahtev('post', '/v1/rezultati', ucenik.c, rezultat())).body.pokusaj.id;
  for (const [m, p, telo] of [
    ['get', '/v1/nalog/moji-podaci'], ['post', '/v1/nalog/lozinka', { stara: '!', nova: 'nova-lozinka-1' }], ['post', '/v1/nalog/saglasnost', { odgovori: true }],
    ['delete', '/v1/nalog', { lozinka: '!' }], ['get', `/v1/rezultati/${tudj}`], ['post', `/v1/rezultati/${tudj}/posalji`, {}],
    ['get', '/v1/admin/pokusaji'], ['get', '/v1/admin/testiranja'], ['post', `/v1/admin/testiranja/${t.id}/otvori`, {}]]) {
    assert.equal((await zahtev(m, p, c, telo)).status, 403, m + p);
  }
  assert.equal((await zahtev('post', '/v1/rezultati', c, rezultat({ test: 'test_pneumatici' }))).body.greska, 'drugi_test');
  assert.equal((await zahtev('post', '/v1/rezultati', c, rezultat(), 'https://svetprogramiranja.com')).status, 403);
  assert.equal((await stanje(t, 1)).stanje, 'radi');
  // ni svoj predat test ne može ponovo da otvori
  const p = (await zahtev('post', '/v1/rezultati', c, rezultat())).body.pokusaj.id;
  assert.equal((await zahtev('get', `/v1/rezultati/${p}`, c)).status, 403);
});

test('dodeljen nalog i sa običnom sesijom ne može da promeni lozinku ni da se obriše', async () => {
  const { napraviSesiju } = await import('../src/sesije.js');
  const { rows: [k] } = await baza.query("SELECT id FROM korisnici WHERE nadimak = 'M46_2026_ucenik5'");
  const c = `sp_sesija=${await napraviSesiju(baza, k.id)}`;
  assert.equal((await zahtev('post', '/v1/nalog/lozinka', c, { stara: '!', nova: 'nova-lozinka-1' })).body.greska, 'dodeljen_nalog');
  assert.equal((await zahtev('delete', '/v1/nalog', c, { lozinka: '!' })).body.greska, 'dodeljen_nalog');
});

test('predaja: odmah poslat, smer odeljenja, ponovljen zahtev isti zapis, drugi pokušaj odbijen', async () => {
  const t = await testiranje();
  const c = kolacic(await udji(t, 4, { saglasan_odgovori: true }));
  const telo = rezultat();
  const r = await zahtev('post', '/v1/rezultati', c, telo);
  assert.deepEqual([r.status, r.body.predato, r.body.odgovori_sacuvani], [201, true, true]);
  const opet = await zahtev('post', '/v1/rezultati', c, telo);
  assert.deepEqual([opet.status, opet.body.pokusaj.id], [200, r.body.pokusaj.id]);
  assert.equal((await zahtev('post', '/v1/rezultati', c, rezultat())).body.greska, 'vec_predato');
  const { pokusaji } = (await zahtev('get', `/v1/admin/pokusaji?testiranje_id=${t.id}`, adm.c)).body;
  assert.equal(pokusaji.length, 1);
  assert.deepEqual([pokusaji[0].stanje, pokusaji[0].smer, pokusaji[0].testiranje, pokusaji[0].nadimak], ['ceka', MTMV, t.naziv, 'M46_2026_ucenik4']);
  assert.equal((await stanje(t, 4)).stanje, 'predao');
  assert.ok((await zahtev('get', `/v1/admin/pokusaji?odeljenje_id=${odeljenje.id}`, adm.c)).body.pokusaji.every((p) => p.nadimak.startsWith('M46_2026_')));
  // istovremena predaja dva različita testa: ostaje jedan
  const c3 = kolacic(await udji(t, 3));
  const dva = await Promise.all([zahtev('post', '/v1/rezultati', c3, rezultat()), zahtev('post', '/v1/rezultati', c3, rezultat())]);
  assert.deepEqual(dva.map((x) => x.status).sort(), [201, 409]);
});

// 17.12.2026 – ranije: sadrzaj je bio null; sada se čuvaju pitanja, ali ne i odgovori učenika
test('bez dozvole se ne čuva tekst odgovora, ali se test predaje i nastavnik vidi pitanja', async () => {
  const t = await testiranje();
  const r = await zahtev('post', '/v1/rezultati', kolacic(await udji(t, 1)), rezultat());
  assert.deepEqual([r.status, r.body.odgovori_sacuvani, r.body.treba_saglasnost], [201, false, false]);
  const { sadrzaj } = (await zahtev('get', `/v1/admin/pokusaji/${r.body.pokusaj.id}`, adm.c)).body;
  assert.deepEqual(sadrzaj.map((s) => s.tekst), ['Spojnica je ___.', 'Objasni menjač.']);
  assert.ok(sadrzaj.every((s) => s.bez_odgovora && !('odgovor' in s) && !('izabrano' in s)));
  assert.equal(sadrzaj[1].tacan, 'Menja prenosni odnos.');
  assert.ok(!JSON.stringify(sadrzaj).includes('tajni odgovor'));
  const lista = (await zahtev('get', `/v1/admin/pokusaji?odeljenje_id=${odeljenje.id}`, adm.c)).body.pokusaji;
  assert.equal(lista.find((p) => p.id === r.body.pokusaj.id).ima_odgovore, false);
  // uz dozvolu se čuva i odgovor
  const s = await zahtev('post', '/v1/rezultati', kolacic(await udji(t, 2, { saglasan_odgovori: true })), rezultat());
  assert.equal(s.body.odgovori_sacuvani, true);
  const sa = (await zahtev('get', `/v1/admin/pokusaji/${s.body.pokusaj.id}`, adm.c)).body.sadrzaj;
  assert.deepEqual([sa[1].odgovor, sa[1].bez_odgovora], ['tajni odgovor učenika', undefined]);
});

test('oslobađanje: sesija prestaje, predat test ostaje, ponovni ulazak', async () => {
  const t = await testiranje();
  const c = kolacic(await udji(t, 1));
  const { korisnik_id } = await stanje(t, 1);
  const oslobodi = () => zahtev('post', `/v1/admin/testiranja/${t.id}/oslobodi`, adm.c, { korisnik_id: Number(korisnik_id) });
  assert.equal((await oslobodi()).status, 200);
  assert.equal((await oslobodi()).status, 404);
  assert.equal((await zahtev('post', '/v1/rezultati', c, rezultat())).status, 401);
  const telo = rezultat();
  assert.equal((await zahtev('post', '/v1/rezultati', kolacic(await udji(t, 1)), telo)).status, 201);
  assert.equal((await udji(t, 1)).status, 409);   // predat test se ne ponavlja bez odobrenja
  await oslobodi();
  assert.equal((await stanje(t, 1)).stanje, 'oslobodjen');
  const c2 = kolacic(await udji(t, 1));
  assert.equal((await zahtev('post', '/v1/rezultati', c2, telo)).status, 409);   // stari test ne može još jednom
  assert.equal((await zahtev('post', '/v1/rezultati', c2, rezultat())).status, 201);
  assert.equal((await zahtev('get', `/v1/admin/pokusaji?testiranje_id=${t.id}`, adm.c)).body.ukupno, 2);
});

test('zatvaranje prekida predaju, a ponovno otvaranje je vraća', async () => {
  const t = await testiranje();
  const c = kolacic(await udji(t, 1));
  await zahtev('post', `/v1/admin/testiranja/${t.id}/zatvori`, adm.c, {});
  assert.equal((await zahtev('post', '/v1/rezultati', c, rezultat())).status, 401);
  assert.equal((await zahtev('get', '/v1/nalog/ja', c)).body.korisnik, null);
  await zahtev('post', `/v1/admin/testiranja/${t.id}/otvori`, adm.c, { sati: 1 });
  assert.equal((await zahtev('post', '/v1/rezultati', c, rezultat())).status, 201);
  assert.equal((await zahtev('delete', `/v1/admin/testiranja/${t.id}`, adm.c, {})).status, 409);
});

test('pogrešne šifre: ograničenje po broju, pa ukupno po testiranju; nova šifra ga poništava', async () => {
  const t = await testiranje();
  const lose = (broj) => udji(t, broj, { sifra: 'NIJE-OVA' }).then((r) => r.status);
  for (let i = 0; i < 3; i++) assert.equal(await lose(1), 401);
  assert.equal((await udji(t, 1)).status, 429);          // broj 1 je blokiran i sa tačnom šifrom
  assert.equal((await udji(t, 2)).status, 201);          // ostali iz iste učionice (ista adresa) ulaze
  for (const b of [3, 3, 3, 4, 4]) assert.equal(await lose(b), 401);
  assert.equal((await udji(t, 5)).status, 429);          // ukupno 8 pogrešnih
  t.sifra = (await zahtev('post', `/v1/admin/testiranja/${t.id}/sifra`, adm.c, {})).body.sifra;
  assert.equal((await udji(t, 5)).status, 201);
});

test('brisanje odeljenja: uz potvrdu, sa rezultatima, a lični nalozi ostaju', async () => {
  const obrisi = (potvrda) => zahtev('delete', `/v1/admin/odeljenja/${odeljenje.id}`, adm.c, { potvrda });
  assert.equal((await obrisi('M46')).status, 400);
  // lični nalog koji je član grupe ne sme da nestane sa njom
  await baza.query('INSERT INTO clanstva (grupa_id, korisnik_id) VALUES ($1, $2)', [odeljenje.id, ucenik.id]);
  const r = await obrisi('M46_2026');
  assert.deepEqual([r.status, r.body.obrisano.ucenika], [200, 6]);
  for (const [tabela, uslov] of [['korisnici', 'dodeljen'], ['testiranja', 'true'], ['ulasci', 'true'], ['pokusaji', 'testiranje_id IS NOT NULL']]) {
    assert.equal((await baza.query(`SELECT count(*)::int AS n FROM ${tabela} WHERE ${uslov}`)).rows[0].n, 0, tabela);
  }
  assert.equal((await zahtev('get', '/v1/nalog/ja', ucenik.c)).body.korisnik.nadimak, 'Obican_Ucenik');
});

// 17.12.2026 – testiranje sa svetprogramiranja.com: sajt iz porekla, panel filtrira po sajtu, učenik vidi i predaje samo na tom sajtu
test('testiranje drugog sajta: odvojeni spiskovi, ulazak i predaja samo na tom sajtu', async () => {
  const SP = 'https://svetprogramiranja.com';
  const o = (await zahtev('post', '/v1/admin/odeljenja', adm.c, { naziv: 'VII3', godina: 2026, ucenika: 2 }, SP)).body.odeljenje;
  const n = await zahtev('post', '/v1/admin/testiranja', adm.c, { odeljenje_id: o.id, test: 'python_osnove_test', naslov: 'Python – osnove' }, SP);
  assert.equal(n.status, 201);
  const id = n.body.testiranje.id;
  assert.equal((await zahtev('post', `/v1/admin/testiranja/${id}/otvori`, adm.c, { sati: 1 }, SP)).status, 200);
  const spisak = async (sajt) => (await zahtev('get', `/v1/admin/testiranja?sajt=${sajt}`, adm.c)).body.testiranja.map((t) => t.sajt);
  assert.deepEqual([...new Set(await spisak('svetprogramiranja'))], ['svetprogramiranja']);
  assert.ok(!(await spisak('tehnikavozila')).includes('svetprogramiranja'));
  assert.ok((await zahtev('get', '/v1/admin/testiranja', adm.c)).body.testiranja.some((t) => t.id === id));   // bez filtera sva
  // 17.12.2026 – odeljenja po sajtu: VII3 je napravljeno na svetprogramiranja.com, odeljenje sa tehnikavozila.com se tamo ne vidi
  const tvO = (await zahtev('post', '/v1/admin/odeljenja', adm.c, { naziv: 'TV1', godina: 2026, ucenika: 1 }, TV)).body.odeljenje;   // odeljenje sa tehnikavozila.com
  const odeljenja = async (sajt) => (await zahtev('get', `/v1/admin/odeljenja${sajt ? `?sajt=${sajt}` : ''}`, adm.c)).body.odeljenja;
  assert.equal(o.sajt, 'svetprogramiranja');
  assert.ok((await odeljenja('svetprogramiranja')).some((x) => x.id === o.id));
  assert.ok(!(await odeljenja('svetprogramiranja')).some((x) => x.id === tvO.id));
  assert.ok(!(await odeljenja('tehnikavozila')).some((x) => x.id === o.id));
  assert.ok((await odeljenja('tehnikavozila')).some((x) => x.id === tvO.id));
  assert.equal((await odeljenja()).filter((x) => [o.id, tvO.id].includes(x.id)).length, 2);   // bez filtera sva
  assert.equal((await odeljenja('svetprogramiranja')).find((x) => x.id === o.id).testiranja, 1);
  // 17.12.2026 – korisnici po sajtu: nalozi odeljenja samo na sajtu svog odeljenja, admin svuda
  const korisnici = async (sajt) => (await zahtev('get', `/v1/admin/korisnici?sajt=${sajt}`, adm.c)).body.korisnici.map((k) => k.nadimak);
  const sp = await korisnici('svetprogramiranja'), tv = await korisnici('tehnikavozila');
  assert.ok(sp.includes(`${o.kod}_ucenik1`) && !tv.includes(`${o.kod}_ucenik1`));
  assert.ok(tv.includes(`${tvO.kod}_ucenik1`) && !sp.includes(`${tvO.kod}_ucenik1`));
  const admin = (await zahtev('get', '/v1/nalog/ja', adm.c)).body.korisnik.nadimak;
  assert.ok(sp.includes(admin) && tv.includes(admin));
  const javno = async (poreklo) => (await zahtev('get', '/v1/testiranja', null, undefined, poreklo)).body.testiranja.map((t) => t.id);
  assert.ok((await javno(SP)).includes(id));
  assert.ok(!(await javno(TV)).includes(id));
  const u = await zahtev('post', `/v1/testiranja/${id}/ulazak`, null, { broj: 1, sifra: n.body.sifra }, SP);
  assert.equal(u.status, 201);
  const c = kolacic(u);
  const telo = { ...rezultat(), test: 'python_osnove_test' };
  assert.equal((await zahtev('post', '/v1/rezultati', c, telo, TV)).body.greska, 'drugi_test');
  const r = await zahtev('post', '/v1/rezultati', c, telo, SP);
  assert.equal(r.status, 201);
  assert.match(r.body.pokusaj.broj, /^SP-/);
  await zahtev('delete', `/v1/admin/testiranja/${id}`, adm.c, { potvrda: n.body.testiranje.naziv }, SP);
  await zahtev('delete', `/v1/admin/odeljenja/${tvO.id}`, adm.c, { potvrda: tvO.kod });   // 17.12.2026
});

test('u dnevniku nema nadimaka, šifara ni odgovora', () => {
  assert.ok(dnevnik.length > 50);
  assert.doesNotMatch(dnevnik.join('\n'), /ucenik\d|M46-|tajni odgovor|NIJE-OVA/);
});
