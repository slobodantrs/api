// 15.12.2026 – slanje testa, snimak odgovora i ocenjivanje (migracija 006): prava pristupa, stari oblik zahteva, granice, brisanje.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, copyFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import request from 'supertest';
import { primeniMigracije } from '../src/migracije.js';
import { napraviAplikaciju } from '../src/app.js';
import { GRANICE, brojIzOznake, oznakaPokusaja, procitajSadrzaj } from '../src/sadrzaj.js';
import { napraviTestBazu, testPodesavanja, tihLog } from './pomocno.js';

const MIGRACIJE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'migrations');
const TV = 'https://tehnikavozila.com';
const MTMV = 'Mašinski tehničar motornih vozila (MTMV)';
const TDS = 'Tehničar drumskog saobraćaja (TDS)';

let baza, app, a, b, adm;
const kolacic = (r) => (r.headers['set-cookie'] || []).find((x) => x.startsWith('sp_sesija=')).split(';')[0];
async function registruj(nadimak, dodatak = {}) {
  const r = await request(app).post('/v1/nalog/registracija').set('Origin', TV).send({ nadimak, lozinka: 'tajna-lozinka-1', prihvatam: true, ...dodatak });
  return { id: r.body.korisnik.id, c: kolacic(r) };
}
const zahtev = (metod, putanja, c, telo) => {
  const z = request(app)[metod](putanja).set('Origin', TV);
  if (c) z.set('Cookie', c);
  return telo === undefined ? z : z.send(telo);
};
let n = 0;
// tri pitanja: izbor (tačno), dopuna (netačno), opisno koje učenik nije procenio
const rezultat = (dodatak = {}) => ({
  test: 'kontrolni_1_mtmv_motorna_vozila', verzija: 1, jezik: 'sr', naslov: 'Kontrolni 1', predmet: 'Motorna vozila', smer: MTMV,
  kljuc: `izrada-${++n}-proba`, max_poeni: 3,
  odgovori: [
    { pitanje: 4, tema: 'Opruge', tacno: true, poeni: 1 },
    { pitanje: 7, tema: 'Opruge', tacno: false, poeni: 1 },
    { pitanje: 11, tema: 'Amortizeri', tacno: false, poeni: 1, ceka: true }
  ],
  sadrzaj: [
    { pitanje: 4, tip: 'jedan', tekst: 'Šta je opruga?', ponudjeno: ['deo', 'alat'], izabrano: [0], tacno: [0], objasnjenje: 'Elastični deo.' },
    { pitanje: 7, tip: 'dopuni', tekst: 'Gibanj je ___ opruga.', odgovor: 'spiralna', tacan: 'lisnata' },
    { pitanje: 11, tip: 'opisno', tekst: 'Objasni rad amortizera.', odgovor: '<img src=x onerror=alert(1)> prigušuje', tacan: 'Prigušuje oscilacije.', visak: 'x' }
  ],
  ...dodatak
});
const sacuvaj = async (k, dodatak) => (await zahtev('post', '/v1/rezultati', k.c, rezultat(dodatak))).body;
const ocena = (dodatak = {}) => ({
  poeni: 2, ocena: 3, komentar: 'Dobro.',
  pitanja: [{ pitanje: 4, poeni: 1 }, { pitanje: 7, poeni: 0.5, komentar: 'Skoro.' }, { pitanje: 11, poeni: 0.5 }], ...dodatak
});

before(async () => {
  baza = await napraviTestBazu();
  await primeniMigracije(baza, { log: tihLog });
  app = napraviAplikaciju({ podesavanja: testPodesavanja({ RATE_LIMIT_PER_MINUTE: '5000' }), baza, log: tihLog });
  a = await registruj('Vozac_A', { saglasan_odgovori: true });
  b = await registruj('Vozac_B');
  adm = await registruj('Nastavnik_Admin');
  await baza.query("UPDATE korisnici SET uloga = 'admin' WHERE id = $1", [adm.id]);
});
after(async () => { await baza.zatvori(); });

test('migracija 006 na postojećim podacima: ništa se ne menja, stari pokušaj se otvara bez snimka', async () => {
  const folder = await mkdtemp(path.join(tmpdir(), 'migracije-'));
  const s = await napraviTestBazu();
  try {
    for (const f of (await readdir(MIGRACIJE)).filter((f) => /^00[1-5]_/.test(f))) await copyFile(path.join(MIGRACIJE, f), path.join(folder, f));
    await primeniMigracije(s, { log: tihLog, folder });
    await s.query("INSERT INTO korisnici (nadimak, lozinka_hes, uloga) VALUES ('Stari_1', 'x', 'ucenik')");
    await s.query("INSERT INTO testovi (oznaka, sajt, jezik, naslov, broj_pitanja) VALUES ('test_transmisija', 'tehnikavozila', 'sr', 'T', 2)");
    await s.query('INSERT INTO pokusaji (korisnik_id, test_id, poeni, max_poeni, procenat, ocena) VALUES (1, 1, 1, 2, 50, 2)');
    await s.query("INSERT INTO odgovori (pokusaj_id, pitanje, tema, tacno, poeni) VALUES (1, 1, 'A', true, 1), (1, 2, 'B', false, 1)");
    const pre = (await s.query('SELECT id, poeni, procenat, ocena, zavrseno FROM pokusaji')).rows;
    assert.deepEqual(await primeniMigracije(s, { log: tihLog }), ['006_slanje_i_ocenjivanje.sql', '007_odeljenja_i_testiranja.sql', '008_podesavanja_i_bodovanje.sql', '009_vreme_testiranja.sql', '010_sajt_odeljenja.sql', '011_nastavnici.sql']);   // 17.12.2026 – i 010 i 011
    assert.deepEqual((await s.query('SELECT id, poeni, procenat, ocena, zavrseno FROM pokusaji')).rows, pre);
    const stara = napraviAplikaciju({ podesavanja: testPodesavanja(), baza: s, log: tihLog });
    const r = await request(stara).post('/v1/nalog/registracija').set('Origin', TV).send({ nadimak: 'Admin_S', lozinka: 'tajna-lozinka-1', prihvatam: true });
    await s.query("UPDATE korisnici SET uloga = 'admin' WHERE nadimak = 'Admin_S'");
    const d = await request(stara).get('/v1/admin/pokusaji/1').set('Cookie', kolacic(r));
    assert.equal(d.status, 200);
    assert.equal(d.body.sadrzaj, null);
    assert.equal(d.body.pokusaj.stanje, 'sacuvan');
    assert.equal(d.body.pokusaj.broj, 'TV-000001');
    assert.deepEqual(d.body.odgovori.map((o) => [o.tacno, o.ceka]), [[true, false], [false, false]]);
  } finally {
    await s.zatvori();
    await rm(folder, { recursive: true, force: true });
  }
});

test('ID testa: oznaka i čitanje oznake', () => {
  assert.equal(oznakaPokusaja('tehnikavozila', 123), 'TV-000123');
  assert.equal(oznakaPokusaja('svetprogramiranja', '7'), 'SP-000007');
  for (const v of ['TV-000123', 'tv 123', '123', ' 000123 ', 'TV123']) assert.equal(brojIzOznake(v), 123);
  for (const v of ['', 'TV-', '0', 'abcd-1', '1; DROP', undefined]) assert.equal(brojIzOznake(v), null);
});

test('stari oblik zahteva (bez novih polja) radi kao i do sada', async () => {
  const { kljuc, sadrzaj, predmet, smer, ...stari } = rezultat({ test: 'test_stari' });
  stari.odgovori = stari.odgovori.map(({ ceka, ...o }) => o);
  const r1 = await zahtev('post', '/v1/rezultati', a.c, stari);
  const r2 = await zahtev('post', '/v1/rezultati', a.c, stari);
  assert.deepEqual([r1.status, r2.status], [201, 201]);
  assert.notEqual(r1.body.pokusaj.id, r2.body.pokusaj.id);   // bez oznake izrade svaki zahtev je novi pokušaj
  assert.equal(r1.body.treba_saglasnost, false);
  assert.equal(r1.body.pokusaj.ocena, 1);
});

test('tekst odgovora se čuva samo uz pristanak; posle pristanka ponovljen zahtev dopunjava isti zapis', async () => {
  const telo = rezultat();
  const r1 = await zahtev('post', '/v1/rezultati', b.c, telo);
  assert.equal(r1.status, 201);
  assert.equal(r1.body.odgovori_sacuvani, false);
  assert.equal(r1.body.treba_saglasnost, true);
  assert.equal((await zahtev('get', `/v1/rezultati/${r1.body.pokusaj.id}`, b.c)).body.sadrzaj, null);

  assert.equal((await zahtev('post', '/v1/nalog/saglasnost', b.c, { odgovori: 'da' })).status, 400);
  assert.equal((await zahtev('get', '/v1/nalog/ja', b.c)).body.saglasan_odgovori, false);
  assert.equal((await zahtev('post', '/v1/nalog/saglasnost', b.c, { odgovori: true })).status, 200);
  assert.equal((await zahtev('get', '/v1/nalog/ja', b.c)).body.saglasan_odgovori, true);
  const r2 = await zahtev('post', '/v1/rezultati', b.c, telo);
  assert.equal(r2.status, 200);
  assert.equal(r2.body.pokusaj.id, r1.body.pokusaj.id);
  assert.equal(r2.body.odgovori_sacuvani, true);
  const { rows: [{ c }] } = await baza.query('SELECT count(*)::int AS c FROM pokusaji WHERE korisnik_id = $1', [b.id]);
  assert.equal(c, 1);

  // povlačenje pristanka briše tekst neposlatih testova, a poslati ostaju
  const poslat = await sacuvaj(b);
  await zahtev('post', `/v1/rezultati/${poslat.pokusaj.id}/posalji`, b.c, {});
  await zahtev('post', '/v1/nalog/saglasnost', b.c, { odgovori: false });
  assert.equal((await zahtev('get', `/v1/rezultati/${r1.body.pokusaj.id}`, b.c)).body.sadrzaj, null);
  assert.equal((await zahtev('get', `/v1/rezultati/${poslat.pokusaj.id}`, b.c)).body.sadrzaj.length, 3);
});

test('snimak: samo poznata polja, skraćeno, kao običan tekst', () => {
  const s = procitajSadrzaj(rezultat().sadrzaj, [4, 7, 11]);
  assert.equal(s.pitanja[2].visak, undefined);
  assert.equal(s.pitanja[2].odgovor, '<img src=x onerror=alert(1)> prigušuje');   // ne menja se; strana ga prikazuje kao tekst
  const opisno = (odgovor) => [{ pitanje: 1, tip: 'opisno', tekst: 'P', odgovor }];
  assert.equal(procitajSadrzaj(opisno('x'.repeat(5000)), [1]).pitanja[0].odgovor.length, GRANICE.odgovor);
  assert.equal(procitajSadrzaj(opisno('a\u0000b'), [1]).pitanja[0].odgovor, 'ab');
  assert.ok(procitajSadrzaj(opisno('x'.repeat(GRANICE.odgovor - 1) + '😀'), [1]).pitanja[0].odgovor.isWellFormed());
  assert.equal(procitajSadrzaj(opisno('x'), [2]).razlog, 'neispravan');   // pitanje kojeg nema u rezultatu
  assert.equal(procitajSadrzaj([...opisno('x'), ...opisno('y')], [1]).razlog, 'neispravan');
  const mnogo = Array.from({ length: 30 }, (_, i) => ({ pitanje: i + 1, tip: 'opisno', tekst: 'P', odgovor: 'x'.repeat(2000) }));
  assert.equal(procitajSadrzaj(mnogo, mnogo.map((p) => p.pitanje)).razlog, 'prevelik');
});

test('prevelik snimak i čudni znakovi: rezultat se ipak čuva', async () => {
  const mnogo = Array.from({ length: 30 }, (_, i) => i + 1);
  const r = await zahtev('post', '/v1/rezultati', a.c, rezultat({
    test: 'test_veliki', max_poeni: 30, odgovori: mnogo.map((p) => ({ pitanje: p, tacno: true, poeni: 1 })),
    sadrzaj: mnogo.map((p) => ({ pitanje: p, tip: 'opisno', tekst: 'P', odgovor: 'x'.repeat(2000) }))
  }));
  assert.equal(r.status, 201);
  assert.equal(r.body.odgovori_sacuvani, false);
  const z = rezultat({ test: 'test_znakovi' });
  z.sadrzaj[2].odgovor = 'a\u0000\ud83d';
  const r2 = await zahtev('post', '/v1/rezultati', a.c, z);
  assert.equal(r2.status, 201);
  assert.equal(r2.body.odgovori_sacuvani, true);
});

test('prava: bez prijave ništa, učenik samo svoje, učenik ne ocenjuje', async () => {
  const { pokusaj: { id } } = await sacuvaj(a);
  const rute = [
    ['post', '/v1/rezultati', rezultat()], ['get', `/v1/rezultati/${id}`], ['post', `/v1/rezultati/${id}/posalji`, {}],
    ['post', '/v1/nalog/saglasnost', { odgovori: true }], ['put', `/v1/admin/pokusaji/${id}/ocena`, ocena()],
    ['get', `/v1/admin/pokusaji/${id}`], ['get', '/v1/admin/pokusaji'], ['get', '/v1/admin/pokusaji.csv'],
    ['get', '/v1/admin/ceka'], ['get', '/v1/admin/filteri']
  ];
  for (const [m, p, t] of rute) assert.equal((await zahtev(m, p, null, t)).status, 401, `bez prijave ${m} ${p}`);
  for (const [m, p, t] of rute.filter((x) => x[1].includes('/admin/'))) assert.equal((await zahtev(m, p, a.c, t)).status, 403, `učenik ${m} ${p}`);

  // tuđ test: isti odgovor kao za nepostojeći, i ostaje neposlat
  assert.equal((await zahtev('get', `/v1/rezultati/${id}`, b.c)).status, 404);
  assert.equal((await zahtev('post', `/v1/rezultati/${id}/posalji`, b.c, {})).status, 404);
  assert.equal((await zahtev('get', `/v1/rezultati/${id}`, adm.c)).status, 404);   // admin otvara preko /v1/admin
  assert.equal((await zahtev('get', '/v1/rezultati/99999999', a.c)).status, 404);
  assert.equal((await zahtev('get', '/v1/rezultati/1%20OR%201', a.c)).status, 404);
  const moj = await zahtev('get', `/v1/rezultati/${id}`, a.c);
  assert.equal(moj.body.pokusaj.stanje, 'sacuvan');
  assert.equal(moj.body.sadrzaj.length, 3);

  // ista oznaka izrade kod drugog učenika pravi njegov zapis, a ne otvara tuđi
  const telo = rezultat();
  const r1 = await zahtev('post', '/v1/rezultati', a.c, telo);
  const r2 = await zahtev('post', '/v1/rezultati', b.c, telo);
  assert.equal(r2.status, 201);
  assert.notEqual(r1.body.pokusaj.id, r2.body.pokusaj.id);

  // ocenjivanje samo sa dozvoljenog sajta (CSRF)
  const tudj = await request(app).put(`/v1/admin/pokusaji/${id}/ocena`).set('Origin', 'https://zlonamerni.example').set('Cookie', adm.c).send(ocena());
  assert.equal(tudj.status, 403);
});

test('slanje: jednom, smer samo za testove bez svog smera', async () => {
  const { pokusaj: { id } } = await sacuvaj(a);
  const s1 = await zahtev('post', `/v1/rezultati/${id}/posalji`, a.c, { smer: TDS });
  assert.equal(s1.body.pokusaj.stanje, 'ceka');
  assert.equal(s1.body.pokusaj.smer, MTMV);
  const s2 = await zahtev('post', `/v1/rezultati/${id}/posalji`, a.c, {});
  assert.equal(s2.status, 200);
  assert.equal(String(s2.body.pokusaj.poslato), String(s1.body.pokusaj.poslato));

  const opsti = await sacuvaj(a, { test: 'test_transmisija', smer: undefined });
  const s3 = await zahtev('post', `/v1/rezultati/${opsti.pokusaj.id}/posalji`, a.c, { smer: TDS });
  assert.equal(s3.body.pokusaj.smer, TDS);
  const svi = await sacuvaj(a, { test: 'test_transmisija', smer: undefined });
  assert.equal((await zahtev('post', `/v1/rezultati/${svi.pokusaj.id}/posalji`, a.c, {})).body.pokusaj.smer, null);
});

test('admin: filteri po predmetu, smeru, stanju i ID-u; brojač i sledeći', async () => {
  const nadji = async (upit) => (await zahtev('get', `/v1/admin/pokusaji?${new URLSearchParams(upit)}`, adm.c)).body;
  const moj = await sacuvaj(a, { test: 'kontrolni_1_motori_sus', predmet: 'Motori SUS', smer: undefined });
  await zahtev('post', `/v1/rezultati/${moj.pokusaj.id}/posalji`, a.c, { smer: TDS });
  const po = await nadji({ predmet: 'Motori SUS', smer: TDS, stanje: 'ceka', sajt: 'tehnikavozila', nadimak: 'vozac_a' });
  assert.deepEqual(po.pokusaji.map((p) => p.id), [moj.pokusaj.id]);
  assert.equal(po.pokusaji[0].broj, moj.pokusaj.broj);
  assert.equal(po.pokusaji[0].opisnih_bez_procene, 1);
  assert.equal((await nadji({ predmet: 'Motori SUS', smer: MTMV })).ukupno, 0);
  assert.equal((await nadji({ id: moj.pokusaj.broj })).ukupno, 1);
  assert.equal((await nadji({ id: 'nije-broj' })).ukupno, 0);
  assert.ok((await nadji({ predmet: '-' })).pokusaji.every((p) => p.predmet === null));
  assert.ok((await nadji({ smer: '-' })).pokusaji.every((p) => p.smer === null));

  const c = (await zahtev('get', '/v1/admin/ceka?sajt=tehnikavozila', adm.c)).body;
  assert.equal(c.ukupno, (await nadji({ stanje: 'ceka' })).ukupno);
  const c2 = (await zahtev('get', `/v1/admin/ceka?sajt=tehnikavozila&osim=${c.sledeci}`, adm.c)).body;
  assert.ok(c2.sledeci && c2.sledeci !== c.sledeci);
  const f = (await zahtev('get', '/v1/admin/filteri?sajt=tehnikavozila', adm.c)).body;
  assert.ok(f.predmeti.includes('Motori SUS') && f.smerovi.includes(TDS) && f.smerovi.includes(MTMV));
});

test('ocenjivanje: automatska ocena ostaje, učenik vidi ocenu, ocenjen test se ne menja', async () => {
  const telo = rezultat();
  const { pokusaj: { id } } = (await zahtev('post', '/v1/rezultati', a.c, telo)).body;
  await zahtev('post', `/v1/rezultati/${id}/posalji`, a.c, {});
  const put = (t, put = id) => zahtev('put', `/v1/admin/pokusaji/${put}/ocena`, adm.c, t);

  for (const los of [{ poeni: 4 }, { poeni: -1 }, { poeni: '2' }, { ocena: 6 }, { ocena: 3.5 }, { pitanja: 'x' },
    { pitanja: [{ pitanje: 4, poeni: 2 }] }, { pitanja: [{ pitanje: 99, poeni: 1 }] }, { pitanja: [{ pitanje: 4, poeni: 1 }, { pitanje: 4, poeni: 0 }] }]) {
    assert.equal((await put(ocena(los))).status, 400, JSON.stringify(los));
  }
  assert.equal((await put(ocena(), 99999999)).status, 404);
  assert.equal((await zahtev('get', `/v1/rezultati/${id}`, a.c)).body.pokusaj.stanje, 'ceka');   // neispravno ništa ne menja

  const r = await put(ocena({ komentar: '<b>Dobro</b>' }));
  assert.equal(r.status, 200);
  assert.equal(r.body.pokusaj.stanje, 'ocenjen');
  const m = (await zahtev('get', `/v1/rezultati/${id}`, a.c)).body;
  assert.equal(Number(m.pokusaj.nastavnik_poeni), 2);
  assert.equal(m.pokusaj.nastavnik_ocena, 3);
  assert.equal(m.pokusaj.nastavnik_komentar, '<b>Dobro</b>');
  assert.equal(m.pokusaj.ocena, 1);               // automatska ostaje
  assert.equal(Number(m.pokusaj.poeni), 1);
  assert.equal(m.odgovori.find((o) => o.pitanje === 7).nastavnik_komentar, 'Skoro.');

  // učenik posle ocene: ne šalje ponovo i ne menja sadržaj istom oznakom izrade
  assert.equal((await zahtev('post', `/v1/rezultati/${id}/posalji`, a.c, {})).status, 409);
  const izmenjen = { ...telo, odgovori: telo.odgovori.map((o) => ({ ...o, tacno: true, ceka: false })) };
  izmenjen.sadrzaj = telo.sadrzaj.map((s) => (s.pitanje === 11 ? { ...s, odgovor: 'naknadno' } : s));
  assert.equal((await zahtev('post', '/v1/rezultati', a.c, izmenjen)).body.pokusaj.id, id);
  const posle = (await zahtev('get', `/v1/rezultati/${id}`, a.c)).body;
  assert.deepEqual(posle, m);

  // nastavnik menja ocenu
  assert.equal((await put(ocena({ poeni: 3, ocena: 5 }))).body.pokusaj.nastavnik_ocena, 5);
});

test('statistika i pregled: neprocenjen opisni odgovor se ne računa dok ga nastavnik ne oceni', async () => {
  const k = await registruj('Vozac_C');
  const r = await sacuvaj(k, { test: 'test_statistika' });
  const stat = async () => (await zahtev('get', '/v1/admin/statistika?test=test_statistika', adm.c)).body.pitanja.map((p) => [p.pitanje, p.tacnih, p.odgovora]);
  assert.deepEqual(await stat(), [[4, 1, 1], [7, 0, 1]]);
  const pregled = async () => (await zahtev('get', '/v1/admin/pregled?nadimak=Vozac_C', adm.c)).body;
  assert.deepEqual((await pregled()).teme.map((t) => t.tema), ['Opruge']);
  await zahtev('put', `/v1/admin/pokusaji/${r.pokusaj.id}/ocena`, adm.c, ocena());
  assert.deepEqual(await stat(), [[4, 1, 1], [7, 1, 1], [11, 1, 1]]);
  const p = await pregled();
  assert.equal(p.korisnici[0].prosek_ocena, 3);
  assert.equal(p.korisnici[0].prosek_procenat, 66.7);
});

test('CSV: nove kolone, a tekst nalik formuli se ne izvršava', async () => {
  const r = await sacuvaj(a, { test: 'test_csv', naslov: '=HYPERLINK("http://x")' });
  await zahtev('put', `/v1/admin/pokusaji/${r.pokusaj.id}/ocena`, adm.c, ocena({ komentar: '+1 za trud; bravo' }));
  const csv = (await zahtev('get', `/v1/admin/pokusaji.csv?id=${r.pokusaj.broj}`, adm.c)).text;
  assert.match(csv, /"'=HYPERLINK\(""http:\/\/x""\)"/);
  assert.match(csv, new RegExp(`;${r.pokusaj.broj};Motorna vozila;`));
  assert.match(csv, /;ocenjen;;.*;3;"'\+1 za trud; bravo"/);
});

test('tekst odgovora se čuva za poslednjih 100 neposlatih testova', async () => {
  const k = await registruj('Vozac_D', { saglasan_odgovori: true });
  const prvi = await sacuvaj(k);
  // 100 novijih neposlatih pokušaja sa snimkom, direktno u bazu (ruta dozvoljava 30 rezultata u 10 minuta)
  await baza.query(`INSERT INTO pokusaji (korisnik_id, test_id, poeni, max_poeni, procenat, ocena)
    SELECT $1, (SELECT min(id) FROM testovi), 1, 1, 100, 5 FROM generate_series(1, 100)`, [k.id]);
  await baza.query("INSERT INTO sadrzaji (pokusaj_id, pitanja) SELECT id, '[]' FROM pokusaji WHERE korisnik_id = $1 ON CONFLICT DO NOTHING", [k.id]);
  await sacuvaj(k);
  const { rows: [{ c }] } = await baza.query('SELECT count(*)::int AS c FROM sadrzaji s JOIN pokusaji p ON p.id = s.pokusaj_id WHERE p.korisnik_id = $1', [k.id]);
  assert.equal(c, 100);
  const stari = (await zahtev('get', `/v1/rezultati/${prvi.pokusaj.id}`, k.c)).body;
  assert.equal(stari.sadrzaj, null);
  assert.equal(stari.odgovori.length, 3);
});

test('moji podaci sadrže odgovore i ocenu; brisanje naloga briše i snimke', async () => {
  const k = await registruj('Vozac_E', { saglasan_odgovori: true });
  const r = await sacuvaj(k);
  await zahtev('put', `/v1/admin/pokusaji/${r.pokusaj.id}/ocena`, adm.c, ocena());
  const m = (await zahtev('get', '/v1/nalog/moji-podaci', k.c)).body;
  assert.ok(m.korisnik.saglasan_odgovori);
  assert.equal(m.pokusaji[0].nastavnik_komentar, 'Dobro.');
  assert.equal(m.pokusaji[0].odgovori.length, 3);
  assert.equal(m.pokusaji[0].sadrzaj[1].odgovor, 'spiralna');
  const kratko = (await zahtev('get', '/v1/nalog/moji-podaci?kratko=1', k.c)).body;
  assert.equal(kratko.pokusaji[0].sadrzaj, undefined);
  assert.equal(kratko.pokusaji[0].broj, r.pokusaj.broj);

  assert.equal((await zahtev('delete', '/v1/nalog', k.c, { lozinka: 'tajna-lozinka-1' })).status, 200);
  for (const t of ['sadrzaji', 'odgovori']) {
    assert.equal((await baza.query(`SELECT count(*)::int AS c FROM ${t} WHERE pokusaj_id = $1`, [r.pokusaj.id])).rows[0].c, 0);
  }
});

test('dnevnik ne sadrži ništa iz odgovora, ni kada baza javi grešku', async () => {
  const redovi = [];
  const upisi = (...x) => redovi.push(x.map((y) => (y instanceof Error ? y.stack + JSON.stringify(y) : String(y))).join(' '));
  const kvar = {
    query: async (t, p) => (/INSERT INTO|UPDATE testovi/.test(t) ? Promise.reject(Object.assign(new Error('los red: TAJNI-ODGOVOR'), { code: '22P05', detail: 'TAJNI-ODGOVOR' })) : baza.query(t, p)),
    uTransakciji: (posao) => posao(kvar.query)
  };
  const app2 = napraviAplikaciju({ podesavanja: testPodesavanja(), baza: kvar, log: { info: upisi, warn: upisi, error: upisi } });
  const z = rezultat();
  z.sadrzaj[2].odgovor = 'TAJNI-ODGOVOR';
  const r = await request(app2).post('/v1/rezultati').set('Origin', TV).set('Cookie', a.c).send(z);
  assert.equal(r.status, 500);
  assert.ok(redovi.length >= 2);
  assert.ok(!redovi.join('\n').includes('TAJNI-ODGOVOR'));
  assert.match(redovi.join('\n'), /22P05/);
});
