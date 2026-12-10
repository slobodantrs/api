# Kako je napravljen servis – koraci programera (faza 1)

Zapisano 10.12.2026. Redosled kojim su fajlovi pravljeni i zašto baš tim redom, da bi se isti servis mogao napraviti ručno. Komande su za cmd.

## 0. Priprema
1. Napravio sam folder `C:\websites\api`.
2. Proverio sam verzije: Node.js 24 (`node -v`), npm 11, git.

## 1. `package.json` – prvi fajl
**Zašto prvi:** opisuje projekat; bez njega npm ne zna gde da upiše pakete.
- `"type": "module"` – ceo projekat koristi `import` / `export`.
- `"engines": { "node": ">=20" }` – Render bira odgovarajuću verziju Node-a.
- skripte: `start` (pokretanje na Render-u), `dev` (lokalno, sa `.env` i automatskim restartom), `migrate` (izmene baze), `test`.

## 2. Instalacija paketa
**Zašto sada:** sledeći fajlovi ih uvoze.
```
npm install express@4 helmet cors express-rate-limit pg
npm install -D supertest @electric-sql/pglite
```
- `express` – web server; `helmet` – sigurnosna zaglavlja; `cors` – koji sajtovi smeju da pozivaju servis; `express-rate-limit` – ograničenje broja zahteva; `pg` – veza sa PostgreSQL bazom.
- samo za testove (`-D`): `supertest` – šalje zahteve aplikaciji bez pokretanja servera; `@electric-sql/pglite` – PostgreSQL u memoriji, pa za testove ne treba instalirana baza.
- npm je napravio `package-lock.json` (tačne verzije) i folder `node_modules`.

## 3. `src/config.js` – podešavanja
**Zašto pre aplikacije:** aplikacija i server čitaju podešavanja odavde.
- funkcija `ucitajPodesavanja(env)`: port, razvoj ili produkcija, spisak dozvoljenih sajtova (tri sajta + `localhost:4321` samo u razvoju), `DATABASE_URL`, broj zahteva u minuti, verzija koda (`RENDER_GIT_COMMIT`).
- pomoćna funkcija `spisak()` – tekst razdvojen zarezima u niz.

## 4. `src/routes/zdravlje.js` i `src/routes/v1.js` – adrese
**Zašto pre `app.js`:** `app.js` ih uključuje.
- `zdravlje.js`: funkcija `zdravlje({ baza, podesavanja })` vraća Express `Router` sa `GET /health` i `GET /health/db`.
- `v1.js`: funkcija `v1({ podesavanja })` vraća `Router` sa `GET /v1` (opis servisa). Ovde se kasnije dodaju nalozi i rezultati.
- Svaka datoteka sa adresama je funkcija koja prima `baza` – tako testovi mogu da daju test bazu.

## 5. `src/app.js` – Express aplikacija
**Zašto odvojeno od servera:** testovi koriste aplikaciju direktno, bez otvaranja porta.
- funkcija `napraviAplikaciju({ podesavanja, baza, log })`, redom:
  1. `trust proxy` (Render je ispred servisa), isključeno `x-powered-by`;
  2. `helmet()`, `express.json({ limit: '100kb' })`;
  3. `cors(...)` sa proverom spiska dozvoljenih sajtova i `credentials: true`;
  4. `rateLimit(...)` – posle limita odgovor 429;
  5. sopstveni dnevnik: metod, putanja bez upita, status, trajanje (bez IP adrese i ličnih podataka; `/health` se ne beleži);
  6. `zdravlje(...)` i `v1(...)` na `/v1`;
  7. 404 kao JSON;
  8. obrada grešaka: neispravan JSON → 400, prevelik zahtev → 413, ostalo → 500 (detalji samo u dnevnik).
- **Redosled middleware-a je bitan:** zaštita i ograničenje pre adresa, 404 i greške na kraju.

## 6. `src/server.js` – pokretanje
**Zašto posle `app.js`:** samo spaja podešavanja, bazu i aplikaciju i otvara port.
- učita podešavanja, napravi bazu, po potrebi primeni migracije (`MIGRATE_ON_START=true` – na besplatnom Render-u nema posebne komande pre pokretanja), `app.listen(port)`.
- funkcija `ugasi()` na `SIGTERM` / `SIGINT`: završi započete zahteve, zatvori bazu.
- Probao sam lokalno (bez baze): `/health` → ok, `/health/db` → 503, CORS za tehnikavozila.com → dozvoljen. Tu sam našao grešku u dnevniku (za `/v1` pisalo je `/`) i ispravio je u `app.js` (`req.originalUrl` umesto `req.path`).

## 7. `src/baza.js` – veza sa bazom
**Zašto sada:** server i migracije je koriste.
- funkcija `napraviBazu(databaseUrl)` – `pg.Pool` sa SSL-om (Neon to traži), vraća objekat sa tri funkcije: `query(tekst, parametri)`, `uTransakciji(posao)` (sve naredbe preko iste veze: `BEGIN` … `COMMIT` / `ROLLBACK`), `zatvori()`.
- Ostatak koda zna samo za ove tri funkcije, pa testovi mogu da daju PGlite umesto prave baze.

- *(10.12.2026, posle prvog deploy-a)* Dodata funkcija `bezSslModa(databaseUrl)`: izbacuje `sslmode` iz adrese, jer SSL podešava kod. Razlog: Neon daje `sslmode=require`, a biblioteka `pg` za to ispisuje upozorenje. U `package.json` je `engines.node` postavljen na `24.x`, jer bi Render sa `>=20` uzeo najnoviji Node (26), a testovi su rađeni na 24.

## 8. `src/migracije.js` i `migrations/001_pocetne_tabele.sql` – izmene baze
**Zašto pre tabela u kodu:** baza se menja samo kroz numerisane SQL fajlove, a ne ručno.
- `migracije.js`: funkcija `primeniMigracije(baza)` – napravi tabelu `schema_migrations`, pročita fajlove `NNN_opis.sql` redom, nove izvrši u transakciji i upiše ih kao primenjene. Pomoćna funkcija `izvrsiSkript()` deli fajl na naredbe.
- `001_pocetne_tabele.sql`: tabele `korisnici` (nadimak jedinstven bez obzira na velika i mala slova, uloga `ucenik`/`nastavnik`/`admin`, e-adresa nije obavezna), `testovi` (oznaka + verzija), `pokusaji` (korisnik može biti prazan – anonimno), `odgovori`, `grupe`, `clanstva`. Brisanje korisnika briše i njegove rezultate (`ON DELETE CASCADE`).
- **Pravilo:** primenjena migracija se nikad ne menja; izmena ide u novi fajl (`002_...sql`).

## 9. `scripts/migrate.js` – ručne migracije
**Zašto:** `npm run migrate` primeni migracije na bazu iz `.env` (lokalno), bez pokretanja servera.

## 10. Testovi – `test/pomocno.js`, `test/servis.test.js`, `test/baza.test.js`
**Zašto na kraju koda, a pre objave:** potvrđuju da sve gore radi; pokreću se pre svakog commit-a (`npm test`).
- `pomocno.js`: `napraviTestBazu()` (PGlite sa istim funkcijama kao `baza.js`), `tihLog`, `testPodesavanja()`.
- `servis.test.js`: `/health`, `/health/db` bez baze, `/v1`, 404, CORS za tri sajta i odbijanje tuđeg sajta i localhost-a u produkciji, neispravan JSON, `x-powered-by`, dnevnik bez upita, ograničenje 429.
- `baza.test.js`: migracije (i da drugi put ne rade ništa), `/health/db` sa bazom, jedinstven nadimak, provere u tabelama, brisanje naloga briše rezultate, anonimni pokušaj, neuspela migracija ne ostavlja pola tabela.
- U `package.json` je komanda za testove `node --test "test/*.test.js"` (samo `test/` ne radi na Windows-u).
- Rezultat: 21 test, svi prolaze.

## 11. Fajlovi za git i podešavanja
**Zašto pre prvog commit-a:** da tajne i `node_modules` ne odu na GitHub.
- `.gitignore`: `node_modules/`, `.env`, backup i izvozi baze.
- `.env.example`: spisak promenljivih bez tajnih vrednosti (kopira se u `.env`).

## 12. Dokumentacija
- `README.md` – šta je servis, adrese, lokalni rad, struktura.
- `docs/postavljanje.md` – koraci za GitHub, Neon, Render i DNS.
- `CLAUDE.md` – pravila za dalji rad (zaštita podataka, tajne, migracije, testovi).
- ovaj fajl.

## 13. Git
```
git init -b main
git add -A
git commit -m "Faza 1: osnova API servisa"
```
Push i povezivanje sa GitHub-om, Neon-om i Render-om: `docs/postavljanje.md`.

## Ukratko – redosled i razlog
| # | Fajl | Zašto tada |
|---|---|---|
| 1 | `package.json` | opis projekta; npm upisuje pakete |
| 2 | paketi (`npm install`) | potrebni svim sledećim fajlovima |
| 3 | `src/config.js` | podešavanja čitaju aplikacija i server |
| 4 | `src/routes/*.js` | adrese koje aplikacija uključuje |
| 5 | `src/app.js` | spaja zaštitu, CORS, ograničenje, adrese i greške |
| 6 | `src/server.js` | pokreće aplikaciju na portu |
| 7 | `src/baza.js` | veza sa bazom za server i migracije |
| 8 | `src/migracije.js` + `migrations/001_...sql` | tabele u bazi |
| 9 | `scripts/migrate.js` | migracije ručno |
| 10 | `test/*.js` | provera svega pre objave |
| 11 | `.gitignore`, `.env.example` | tajne ne idu na GitHub |
| 12 | dokumentacija | uputstva |
| 13 | git commit | prva verzija |
