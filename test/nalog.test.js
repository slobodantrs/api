// 10.12.2026 – faza 2: nalozi, sesije, prava pristupa (učenik / admin), zaštita od CSRF i pogađanja lozinke.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { primeniMigracije } from '../src/migracije.js';
import { napraviAplikaciju } from '../src/app.js';
import { hesirajLozinku, proveriLozinku } from '../src/lozinke.js';
import { napraviTestBazu, testPodesavanja, tihLog } from './pomocno.js';

let baza, app;
const SAJT = 'https://svetprogramiranja.com';

before(async () => {
  baza = await napraviTestBazu();
  await primeniMigracije(baza, { log: tihLog });
  app = napraviAplikaciju({ podesavanja: testPodesavanja(), baza, log: tihLog });
});
after(async () => { await baza.zatvori(); });

// kolačić iz odgovora (Secure kolačić supertest ne bi sam poslao preko http-a, pa ga šaljemo ručno)
function kolacic(r) {
  const c = (r.headers['set-cookie'] || []).find(x => x.startsWith('sp_sesija='));
  return c ? c.split(';')[0] : null;
}

async function registruj(nadimak, lozinka = 'tajna-lozinka-1', a = app) {
  const r = await request(a).post('/v1/nalog/registracija').set('Origin', SAJT)
    .send({ nadimak, lozinka, prihvatam: true });
  return { r, c: kolacic(r) };
}

async function prijavi(nadimak, lozinka, a = app) {
  const r = await request(a).post('/v1/nalog/prijava').set('Origin', SAJT).send({ nadimak, lozinka });
  return { r, c: kolacic(r) };
}

const ja = c => request(app).get('/v1/nalog/ja').set('Cookie', c || '');

test('lozinka: heš nije tekst lozinke i proverava se', async () => {
  const h = await hesirajLozinku('moja-lozinka');
  assert.match(h, /^scrypt\$32768\$8\$1\$/);
  assert.ok(!h.includes('moja-lozinka'));
  assert.equal(await proveriLozinku('moja-lozinka', h), true);
  assert.equal(await proveriLozinku('pogresna', h), false);
  assert.equal(await proveriLozinku('x', 'nije-zapis'), false);
});

test('registracija pravi nalog i prijavljuje korisnika (kolačić HttpOnly, Secure, SameSite=Lax)', async () => {
  const { r, c } = await registruj('Zmaj_7');
  assert.equal(r.status, 201);
  assert.equal(r.body.korisnik.nadimak, 'Zmaj_7');
  assert.equal(r.body.korisnik.uloga, 'ucenik');
  const zaglavlje = r.headers['set-cookie'][0];
  assert.match(zaglavlje, /HttpOnly/);
  assert.match(zaglavlje, /Secure/);
  assert.match(zaglavlje, /SameSite=Lax/);
  assert.doesNotMatch(zaglavlje, /Domain=/);
  const j = await ja(c);
  assert.equal(j.body.korisnik.nadimak, 'Zmaj_7');
  // u bazi je samo heš lozinke i heš tokena
  const { rows: [k] } = await baza.query("SELECT lozinka_hes, prihvatio_pravila FROM korisnici WHERE nadimak = 'Zmaj_7'");
  assert.match(k.lozinka_hes, /^scrypt\$/);
  assert.ok(k.prihvatio_pravila);
  const token = c.split('=')[1];
  const { rows: s } = await baza.query('SELECT 1 FROM sesije WHERE token_hes = $1', [token]);
  assert.equal(s.length, 0);
});

test('nadimak je zauzet i kad se razlikuje samo po velikim slovima', async () => {
  const { r } = await registruj('ZMAJ_7');
  assert.equal(r.status, 409);
  assert.equal(r.body.greska, 'nadimak_zauzet');
});

test('registracija odbija loš nadimak, slabu lozinku i neprihvaćena pravila', async () => {
  for (const nadimak of ['ab', 'ima razmak', 'admin', 'a'.repeat(31), 12345]) {
    const { r } = await registruj(nadimak);
    assert.equal(r.status, 400, String(nadimak));
    assert.equal(r.body.greska, 'los_nadimak');
  }
  assert.equal((await registruj('Kratka1', 'abc')).r.body.greska, 'losa_lozinka');
  assert.equal((await registruj('Sadrzi1', 'xxSadrzi1xx')).r.body.greska, 'losa_lozinka');
  const r = await request(app).post('/v1/nalog/registracija').set('Origin', SAJT)
    .send({ nadimak: 'BezPravila', lozinka: 'tajna-lozinka-1' });
  assert.equal(r.body.greska, 'nisu_prihvacena_pravila');
  assert.equal((await registruj('Čađavi_Šušanj')).r.status, 201);   // naša slova su dozvoljena
});

test('prijava: ista poruka za pogrešnu lozinku i nepostojeći nadimak; tačna prijava daje kolačić', async () => {
  const a = await prijavi('Zmaj_7', 'pogresna-lozinka');
  const b = await prijavi('NemaGa', 'pogresna-lozinka');
  assert.equal(a.r.status, 401);
  assert.equal(b.r.status, 401);
  assert.deepEqual(a.r.body, b.r.body);
  const { r, c } = await prijavi('zmaj_7', 'tajna-lozinka-1');   // velika/mala slova nisu bitna
  assert.equal(r.status, 200);
  assert.equal(r.body.korisnik.nadimak, 'Zmaj_7');
  assert.ok(c);
});

test('odjava briše sesiju', async () => {
  const { c } = await prijavi('Zmaj_7', 'tajna-lozinka-1');
  const r = await request(app).post('/v1/nalog/odjava').set('Origin', SAJT).set('Cookie', c);
  assert.equal(r.status, 200);
  assert.equal((await ja(c)).body.korisnik, null);
});

test('bez prijave: /ja vraća null, zaštićene rute 401', async () => {
  assert.equal((await ja(null)).body.korisnik, null);
  assert.equal((await ja('sp_sesija=izmisljen')).body.korisnik, null);
  assert.equal((await request(app).get('/v1/nalog/moji-podaci')).status, 401);
});

test('promena lozinke: stara više ne važi, drugi uređaji su odjavljeni, trenutni ostaje', async () => {
  const { c: c1 } = await registruj('Menja_1', 'prva-lozinka-1');
  const { c: c2 } = await prijavi('Menja_1', 'prva-lozinka-1');
  const losa = await request(app).post('/v1/nalog/lozinka').set('Origin', SAJT).set('Cookie', c1)
    .send({ stara: 'netacna-lozinka', nova: 'druga-lozinka-2' });
  assert.equal(losa.status, 401);
  const r = await request(app).post('/v1/nalog/lozinka').set('Origin', SAJT).set('Cookie', c1)
    .send({ stara: 'prva-lozinka-1', nova: 'druga-lozinka-2' });
  assert.equal(r.status, 200);
  assert.equal((await ja(c1)).body.korisnik.nadimak, 'Menja_1');
  assert.equal((await ja(c2)).body.korisnik, null);
  assert.equal((await prijavi('Menja_1', 'prva-lozinka-1')).r.status, 401);
  assert.equal((await prijavi('Menja_1', 'druga-lozinka-2')).r.status, 200);
});

test('moji podaci ne sadrže heš lozinke', async () => {
  const { c } = await prijavi('Zmaj_7', 'tajna-lozinka-1');
  const r = await request(app).get('/v1/nalog/moji-podaci').set('Cookie', c);
  assert.equal(r.status, 200);
  assert.equal(r.body.korisnik.nadimak, 'Zmaj_7');
  assert.deepEqual(r.body.pokusaji, []);
  assert.ok(!JSON.stringify(r.body).includes('scrypt'));
});

test('brisanje naloga traži lozinku i briše i rezultate', async () => {
  const { c, r: reg } = await registruj('Brise_se');
  const id = reg.body.korisnik.id;
  const { rows: [t] } = await baza.query(
    "INSERT INTO testovi (oznaka, sajt, jezik, naslov, broj_pitanja) VALUES ('t_brisanje', 'svetprogramiranja', 'sr', 'T', 3) RETURNING id");   // 11.12.2026 – kratka oznaka sajta (migracija 004)
  await baza.query('INSERT INTO pokusaji (korisnik_id, test_id, poeni, max_poeni, procenat, ocena) VALUES ($1, $2, 2, 3, 66.67, 4)', [id, t.id]);
  const losa = await request(app).delete('/v1/nalog').set('Origin', SAJT).set('Cookie', c).send({ lozinka: 'netacna-lozinka' });
  assert.equal(losa.status, 401);
  const r = await request(app).delete('/v1/nalog').set('Origin', SAJT).set('Cookie', c).send({ lozinka: 'tajna-lozinka-1' });
  assert.equal(r.status, 200);
  const { rows: k } = await baza.query('SELECT 1 FROM korisnici WHERE id = $1', [id]);
  const { rows: p } = await baza.query('SELECT 1 FROM pokusaji WHERE korisnik_id = $1', [id]);
  const { rows: s } = await baza.query('SELECT 1 FROM sesije WHERE korisnik_id = $1', [id]);
  assert.equal(k.length + p.length + s.length, 0);
  assert.equal((await ja(c)).body.korisnik, null);
});

test('admin rute: bez prijave 401, učenik 403', async () => {
  assert.equal((await request(app).get('/v1/admin/korisnici')).status, 401);
  const { c } = await prijavi('Zmaj_7', 'tajna-lozinka-1');
  const r = await request(app).get('/v1/admin/korisnici').set('Cookie', c);
  assert.equal(r.status, 403);
});

test('admin: spisak korisnika, nova lozinka za učenika, brisanje; sebe ne briše', async () => {
  const { r: reg } = await registruj('Glavni_Admin', 'admin-lozinka-1');
  await baza.query("UPDATE korisnici SET uloga = 'admin' WHERE id = $1", [reg.body.korisnik.id]);
  const { c: ca } = await prijavi('Glavni_Admin', 'admin-lozinka-1');

  const sp = await request(app).get('/v1/admin/korisnici?trazi=zmaj').set('Cookie', ca);
  assert.equal(sp.status, 200);
  assert.deepEqual(sp.body.korisnici.map(k => k.nadimak), ['Zmaj_7']);
  assert.ok(!JSON.stringify(sp.body).includes('scrypt'));

  // učenik je zaboravio lozinku: admin postavlja novu, a stare sesije učenika prestaju
  const { r: ru, c: cu } = await registruj('Zaboravio', 'stara-lozinka-1');
  const idU = ru.body.korisnik.id;
  const n = await request(app).post(`/v1/admin/korisnici/${idU}/lozinka`).set('Origin', SAJT).set('Cookie', ca)
    .send({ nova_lozinka: 'nova-lozinka-9' });
  assert.equal(n.status, 200);
  assert.equal((await ja(cu)).body.korisnik, null);
  assert.equal((await prijavi('Zaboravio', 'nova-lozinka-9')).r.status, 200);

  assert.equal((await request(app).delete(`/v1/admin/korisnici/${reg.body.korisnik.id}`).set('Origin', SAJT).set('Cookie', ca)).status, 409);
  assert.equal((await request(app).delete(`/v1/admin/korisnici/${idU}`).set('Origin', SAJT).set('Cookie', ca)).status, 200);
  assert.equal((await request(app).delete(`/v1/admin/korisnici/${idU}`).set('Origin', SAJT).set('Cookie', ca)).status, 404);
  assert.equal((await request(app).delete('/v1/admin/korisnici/abc').set('Origin', SAJT).set('Cookie', ca)).status, 400);
});

test('jedini admin ne može da obriše svoj nalog', async () => {
  const { c } = await prijavi('Glavni_Admin', 'admin-lozinka-1');
  const r = await request(app).delete('/v1/nalog').set('Origin', SAJT).set('Cookie', c).send({ lozinka: 'admin-lozinka-1' });
  assert.equal(r.status, 409);
  assert.equal(r.body.greska, 'poslednji_admin');
});

test('CSRF: izmena sa tuđeg sajta 403, telo koje nije JSON 415', async () => {
  const a = await request(app).post('/v1/nalog/prijava').set('Origin', 'https://tudji-sajt.com')
    .send({ nadimak: 'Zmaj_7', lozinka: 'tajna-lozinka-1' });
  assert.equal(a.status, 403);
  const b = await request(app).post('/v1/nalog/prijava').set('Origin', SAJT).set('Content-Type', 'text/plain')
    .send('nadimak=Zmaj_7&lozinka=tajna-lozinka-1');
  assert.equal(b.status, 415);
});

test('pogađanje lozinke: posle limita 429 za taj nadimak, drugi nadimak i dalje radi', async () => {
  const malo = napraviAplikaciju({ podesavanja: testPodesavanja({ LOGIN_ATTEMPTS_PER_15_MIN: '3' }), baza, log: tihLog });
  for (let i = 0; i < 3; i++) assert.equal((await prijavi('Zmaj_7', 'pogresna-lozinka', malo)).r.status, 401);
  const r = (await prijavi('Zmaj_7', 'tajna-lozinka-1', malo)).r;
  assert.equal(r.status, 429);
  assert.equal(r.body.greska, 'previse_pokusaja');
  assert.equal((await prijavi('Glavni_Admin', 'admin-lozinka-1', malo)).r.status, 200);
});

test('istekla sesija ne važi', async () => {
  const { c } = await prijavi('Zmaj_7', 'tajna-lozinka-1');
  await baza.query("UPDATE sesije SET istice = now() - interval '1 minute'");
  assert.equal((await ja(c)).body.korisnik, null);
});

test('bez baze rute za naloge vraćaju 503', async () => {
  const bez = napraviAplikaciju({ podesavanja: testPodesavanja(), log: tihLog });
  const r = await request(bez).post('/v1/nalog/prijava').set('Origin', SAJT).send({ nadimak: 'x', lozinka: 'y' });
  assert.equal(r.status, 503);
});
