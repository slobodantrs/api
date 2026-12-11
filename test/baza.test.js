// 10.12.2026 – testovi migracija i tabela na pravom Postgres-u u memoriji (PGlite).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { primeniMigracije } from '../src/migracije.js';
import { napraviAplikaciju } from '../src/app.js';
import { napraviTestBazu, testPodesavanja, tihLog } from './pomocno.js';

let baza;
before(async () => { baza = await napraviTestBazu(); });
after(async () => { await baza.zatvori(); });

test('migracije se primene, a drugi put ne rade ništa', async () => {
  const prve = await primeniMigracije(baza, { log: tihLog });
  assert.ok(prve.includes('001_pocetne_tabele.sql'));
  const druge = await primeniMigracije(baza, { log: tihLog });
  assert.deepEqual(druge, []);
});

test('/health/db sa bazom javlja ok', async () => {
  const app = napraviAplikaciju({ podesavanja: testPodesavanja(), baza, log: tihLog });
  const r = await request(app).get('/health/db');
  assert.equal(r.status, 200);
  assert.ok(r.body.migracija >= 1);
});

test('nadimak je jedinstven bez obzira na velika i mala slova', async () => {
  await baza.query("INSERT INTO korisnici (nadimak, lozinka_hes) VALUES ('Zmaj7', 'x')");
  await assert.rejects(baza.query("INSERT INTO korisnici (nadimak, lozinka_hes) VALUES ('zmaj7', 'x')"));
});

test('nadimak mora imati 3–30 znakova, uloga samo dozvoljena', async () => {
  await assert.rejects(baza.query("INSERT INTO korisnici (nadimak, lozinka_hes) VALUES ('ab', 'x')"));
  await assert.rejects(baza.query("INSERT INTO korisnici (nadimak, lozinka_hes, uloga) VALUES ('hakerX', 'x', 'superadmin')"));
});

test('pokušaj sa odgovorima; brisanje naloga briše i njegove rezultate', async () => {
  const { rows: [k] } = await baza.query("INSERT INTO korisnici (nadimak, lozinka_hes) VALUES ('Brisi1', 'x') RETURNING id");
  const { rows: [t] } = await baza.query(
    "INSERT INTO testovi (oznaka, sajt, jezik, naslov, broj_pitanja) VALUES ('python_osnove_test', 'svetprogramiranja', 'sr', 'Osnovni Python', 15) RETURNING id");   // 11.12.2026 – kratka oznaka sajta (migracija 004)
  const { rows: [p] } = await baza.query(
    'INSERT INTO pokusaji (korisnik_id, test_id, poeni, max_poeni, procenat, ocena, trajanje_s) VALUES ($1, $2, 12, 15, 80, 4, 600) RETURNING id', [k.id, t.id]);
  await baza.query("INSERT INTO odgovori (pokusaj_id, pitanje, tema, tacno, poeni) VALUES ($1, 1, 'promenljive', true, 1), ($1, 2, 'petlje', false, 0)", [p.id]);
  await baza.query('DELETE FROM korisnici WHERE id = $1', [k.id]);
  const { rows } = await baza.query('SELECT COUNT(*)::int AS n FROM odgovori WHERE pokusaj_id = $1', [p.id]);
  assert.equal(rows[0].n, 0);
});

test('anonimni pokušaj (bez korisnika) je dozvoljen; ocena mora biti 1–5', async () => {
  const { rows: [t] } = await baza.query("SELECT id FROM testovi WHERE oznaka = 'python_osnove_test'");
  await baza.query('INSERT INTO pokusaji (test_id, poeni, max_poeni, procenat, ocena) VALUES ($1, 5, 15, 33.33, 1)', [t.id]);
  await assert.rejects(baza.query('INSERT INTO pokusaji (test_id, poeni, max_poeni, procenat, ocena) VALUES ($1, 5, 15, 33.33, 6)', [t.id]));
});

test('neuspela migracija ne ostavlja pola tabela', async () => {
  const { mkdtemp, writeFile, rm } = await import('node:fs/promises');
  const os = await import('node:os');
  const path = await import('node:path');
  const folder = await mkdtemp(path.join(os.tmpdir(), 'mig-'));
  await writeFile(path.join(folder, '900_losa.sql'), 'CREATE TABLE privremena (a int);\nOVO NIJE SQL;\n');
  await assert.rejects(primeniMigracije(baza, { log: tihLog, folder }), /900_losa/);
  const { rows } = await baza.query("SELECT to_regclass('privremena') AS t");
  assert.equal(rows[0].t, null);
  await rm(folder, { recursive: true });
});

// 10.12.2026 – sslmode se izbacuje iz adrese, ostali parametri ostaju
import { bezSslModa } from '../src/baza.js';
test('bezSslModa izbacuje samo sslmode', () => {
  const izlaz = bezSslModa('postgresql://k:l@host.example/neondb?sslmode=require&channel_binding=require');
  assert.ok(!izlaz.includes('sslmode'));
  assert.ok(izlaz.includes('channel_binding=require'));
  assert.equal(bezSslModa('nije adresa'), 'nije adresa');
});
