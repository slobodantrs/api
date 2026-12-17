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

---

# Faza 2 – nalozi (10.12.2026)

Redosled je isti kao u fazi 1: prvo baza, pa pomoćni moduli bez Express-a, pa zaštita, pa rute, pa testovi, pa dokumentacija.

## 14. `migrations/002_sesije.sql` – tabela sesija
**Zašto prvo:** sve rute za prijavu pišu u ovu tabelu. Nova migracija, jer se `001` nikad ne menja.
- tabela `sesije` (`token_hes`, `korisnik_id`, `kreirana`, `istice`) i kolona `korisnici.prihvatio_pravila`.

## 15. `src/lozinke.js` – heš lozinki
**Zašto sada:** registracija i prijava ga koriste; ne zavisi ni od čega.
- `hesirajLozinku(lozinka)`, `proveriLozinku(lozinka, zapis)`, `lazanaProvera(lozinka)`.
- Ugrađeni `scrypt` iz Node.js umesto paketa `argon2`/`bcrypt`, jer oni traže prevođenje (native) i umeju da puknu na Render-u i Windows-u.

## 16. `src/pravila.js` – pravila za nadimak i lozinku
**Zašto sada:** isto pravilo koriste registracija, promena lozinke i admin.
- `proveriNadimak(nadimak)`, `proveriLozinkuPravila(lozinka, nadimak)`.

## 17. `src/sesije.js` – sesije i kolačić
**Zašto sada:** posle lozinki – prijava prvo proveri lozinku, pa pravi sesiju.
- `napraviSesiju`, `korisnikZaToken`, `obrisiSesiju`, `obrisiSesijeKorisnika`, `obrisiIsteklo`, `procitajKolacic`, `postaviKolacic`, `obrisiKolacic`.
- Kolačić `sp_sesija`: `HttpOnly`, `Secure`, `SameSite=Lax`, bez `Domain` (važi samo za `api.…`), 30 dana.

## 18. `src/zastita.js` – middleware za zaštitu
**Zašto sada:** rute ga uključuju.
- `traziBazu(baza)`, `ucitajKorisnika(baza)`, `traziPrijavu`, `traziUlogu(...uloge)`, `proveriPoreklo(podesavanja)` (CSRF: izmene samo sa dozvoljenih sajtova i samo JSON).

## 19. `src/routes/nalog.js` i `src/routes/admin.js` – rute
**Zašto sada:** koriste sve iz koraka 15–18.
- `nalog({ baza, podesavanja })`: `POST /registracija`, `POST /prijava`, `POST /odjava`, `GET /ja`, `POST /lozinka`, `GET /moji-podaci`, `DELETE /`; ograničenja `ogranicenjePrijave` i `ogranicenjeRegistracije`.
- `admin({ baza })`: `GET /korisnici`, `POST /korisnici/:id/lozinka`, `DELETE /korisnici/:id`.
- U `src/routes/v1.js` uključene pod `/v1/nalog` i `/v1/admin`, sa `proveriPoreklo`, `traziBazu` i `ucitajKorisnika`.
- U `src/config.js` dodata podešavanja `pokusajaPrijave` i `registracijaNaSat`.

## 20. `test/nalog.test.js`
**Zašto sada:** proverava rute pre commit-a. 17 testova: registracija, prijava, odjava, promena lozinke, moji podaci, brisanje naloga, prava (bez prijave / učenik / admin), CSRF, pogađanje lozinke, istekla sesija, rad bez baze.

## 21. Dokumentacija
- `docs/politika_privatnosti_nacrt.md` – nacrt politike privatnosti (SR i EN) prema onome što servis zaista čuva.
- `docs/postavljanje.md` – korak 5: tvoj admin nalog.
- `README.md` – nove adrese.

| # | Fajl | Zašto tada |
|---|---|---|
| 14 | `migrations/002_sesije.sql` | tabela u koju rute pišu |
| 15 | `src/lozinke.js` | heš, bez zavisnosti |
| 16 | `src/pravila.js` | zajednička provera unosa |
| 17 | `src/sesije.js` | posle provere lozinke pravi sesiju |
| 18 | `src/zastita.js` | ko je prijavljen i sme li |
| 19 | `src/routes/nalog.js`, `admin.js`, izmena `v1.js` | adrese koje koriste sve gore |
| 20 | `test/nalog.test.js` | provera pre commit-a |
| 21 | dokumentacija | politika privatnosti, uputstva |

---

# Faza 3 – rezultati testova i admin pregled (10.12.2026)

## 22. `migrations/003_pregled_pokusaja.sql`
**Zašto prvo:** admin pregled sortira po vremenu, a uz pokušaj se čuva skala ocena.
- indeks `pokusaji_zavrseno_idx`, kolona `pokusaji.skala`.

## 23. `src/routes/rezultati.js` – čuvanje rezultata
**Zašto sada:** bez sačuvanih rezultata admin nema šta da prikaže.
- `procitajSkalu(vrednost)`, `izracunajOcenu(procenat, skala)`, `rezultati({ baza })` sa `POST /` (pod `/v1/rezultati`).
- Test se sam upisuje u katalog (`testovi`) po oznaci i verziji; poene, procenat i ocenu računa servis iz odgovora.
- Ograničenje: 30 rezultata u 10 minuta po nalogu.

## 24. `src/routes/admin.js` – dopuna
- `filteriPokusaja(upit)`, `csvPolje(v)`; rute `GET /testovi`, `GET /pokusaji`, `GET /pokusaji.csv`, `GET /pokusaji/:id`, `GET /statistika`.
- `/pokusaji.csv` mora biti pre `/pokusaji/:id`, inače bi „pokusaji.csv“ bio shvaćen kao id.

## 25. `src/ciscenje.js` i izmena `src/server.js`
- `ocistiStareNaloge(baza)`: briše naloge bez prijave 2 godine (osim admina) i istekle sesije; server je pokreće pri startu i jednom dnevno.

## 26. `scripts/backup.js`, `scripts/dev-memorija.js`
- `npm run backup` – kopija baze u `backup/` (nikad na GitHub); `-- --obrisi-stare` briše kopije starije od 30 dana.
- `npm run dev:memorija` – servis sa bazom u memoriji i probnim nalogom `Admin_Proba` za probu sajta.

## 27. `test/rezultati.test.js`
9 testova: ocena po skali, čuvanje samo uz prijavu, provera podataka, filteri, detalji, CSV, statistika, brisanje naloga, čišćenje.

Na sajtu (projekat svetprogramiranja): `public/js/testOblast.js` (V2 – šalje rezultat), strana `/admin_testovi` sa `public/js/adminTestovi.js`.

| # | Fajl | Zašto tada |
|---|---|---|
| 22 | `migrations/003_...sql` | indeks i kolona za pregled |
| 23 | `src/routes/rezultati.js` | rezultati ulaze u bazu |
| 24 | `src/routes/admin.js` | admin ih čita, filtrira, izvozi |
| 25 | `src/ciscenje.js` | obećanje iz politike privatnosti |
| 26 | `scripts/backup.js`, `dev-memorija.js` | kopija baze, lokalna proba |
| 27 | `test/rezultati.test.js` | provera pre commit-a |

# Tehnikavozila.com – polje sajt (11.12.2026)

Nalozi i rezultati sada rade i na tehnikavozila.com (strane `/prijava`, `/moj_nalog`, testovi). Baza je zajednička, pa uz test mora da stoji sa kog je sajta, da se statistika ne meša.

## 28. `migrations/004_sajt_testa.sql`
**Zašto prvo:** rute ne mogu da filtriraju po sajtu dok baza ne zna sajt.
- Polje `sajt` je u tabeli **`testovi`** (ne u `pokusaji`): sajt je osobina testa, a pokušaj ga nasleđuje preko `test_id` – bez ponavljanja u svakom redu i bez mogućnosti da se pokušaji istog testa razlikuju po sajtu.
- Polje je postojalo od 001, ali sa domenom iz tela zahteva (`svetprogramiranja.com`). Migracija ga prevodi u kratke oznake (`svetprogramiranja`, `tehnikavozila`, `simulacije`; sve dosadašnje = `svetprogramiranja`), dodaje proveru (CHECK) i menja jedinstvenost u `(sajt, oznaka, verzija)` – ista oznaka testa na dva sajta su dva testa.

## 29. `src/routes/rezultati.js` – `odrediSajt(poreklo, izTela)`
- Sajt se izvodi iz zaglavlja **Origin** (pregledač ga postavlja sam; stranica ne može da ga lažira). Telo zahteva (`sajt`) koristi se samo kad Origin nije jedan od pravih sajtova – lokalna proba (`localhost`) ili zahtev bez pregledača. Prima i stari oblik (`svetprogramiranja.com`), pa stari `testOblast.js` radi i dalje.
- Odgovor `POST /v1/rezultati` vraća i `sajt`.

## 30. `src/routes/admin.js`, `src/routes/nalog.js`, `src/config.js`
- `filteriPokusaja` prima `sajt`; `/pokusaji`, `/pokusaji/:id` i CSV imaju kolonu `sajt`; `/testovi?sajt=` i `/statistika?test=&sajt=`.
- `/v1/nalog/moji-podaci` uz svaki rezultat vraća i `sajt`.
- Lokalni port `4322` (drugi sajt u isto vreme kad i svetprogramiranja na 4321).

## 31. `test/sajt.test.js`
6 testova: migracija starih zapisa, `odrediSajt`, Origin ima prednost nad telom, ista oznaka na dva sajta, filteri i statistika po sajtu, CSV, „moji podaci“, admin prava. Ukupno 54 testa.

Na sajtovima: tehnikavozila – `public/js/nalog.js`, `public/js/rezultatTesta.js`, `doc/a14_nalozi_i_testovi.md`; svetprogramiranja – filter i kolona „Sajt“ u `/admin_testovi` (`public/js/adminTestovi.js`).

| # | Fajl | Zašto tada |
|---|---|---|
| 28 | `migrations/004_sajt_testa.sql` | baza zna sajt testa |
| 29 | `src/routes/rezultati.js` | sajt iz Origin-a, ne iz tela |
| 30 | `admin.js`, `nalog.js`, `config.js` | filteri i prikaz sajta |
| 31 | `test/sajt.test.js` | provera pre commit-a |

## Dopuna 11.12.2026 – oblast testa i pregled „Učenici i teme“
- `migrations/005_oblast_testa.sql` – polja `oblast` i `teme` (jsonb) u tabeli `testovi`, indeks na `odgovori.tema`. Napomena: komentar ne sme da stoji u istom redu posle `;`, jer `src/migracije.js` deli naredbe po `;` na kraju reda.
- `src/routes/rezultati.js` – prima `oblast` i `teme`; `ON CONFLICT` čuva postojeću vrednost ako nova nije poslata.
- `src/routes/admin.js` – ruta `GET /pregled` (tri upita: korisnici, ćelije učenik × tema, a kolone se slažu iz ćelija), filter `oblast`, polje `oblast` u `/pokusaji` i `/testovi`.
- `test/pregled.test.js` – 7 testova (upis oblasti, pregled, filteri, pitanja bez teme).

# Slanje testa i ocenjivanje (15.12.2026)

Učenik šalje test nastavniku i otvara svoje odgovore sa svog naloga; admin pregleda odgovore i ocenjuje. Prvi sajt koji ovo koristi je tehnikavozila.com. Stari zahtevi (svetprogramiranja) rade bez izmene.

## 32. `migrations/006_slanje_i_ocenjivanje.sql`
**Zašto prvo:** rute ne mogu da čuvaju ono za šta baza nema mesto. Migracija samo dodaje.
- `testovi.predmet`, `testovi.smer` – osobine testa; `pokusaji.smer` – izbor učenika kada test nema svoj smer.
- `pokusaji.poslato`, `ocenjeno`, `ocenio_id`, `nastavnik_poeni`, `nastavnik_ocena`, `nastavnik_komentar`. Stanje se izvodi iz datuma (nema posebne kolone koja bi mogla da im protivreči). Automatska ocena se ne menja.
- `pokusaji.kljuc` – oznaka jedne izrade, jedinstvena po korisniku: ponovljen zahtev ne pravi dupli zapis.
- `odgovori.ceka` – opisni odgovor koji učenik nije procenio; `odgovori.nastavnik_poeni`, `nastavnik_komentar`.
- Tabela `sadrzaji` – snimak pitanja i odgovora (jsonb). Odvojena je da spiskovi i statistika ne čitaju velike tekstove. Briše se sa pokušajem i nalogom.
- `korisnici.saglasan_odgovori` – pristanak na čuvanje teksta odgovora.

## 33. `src/sadrzaj.js`
- `procitajSadrzaj` prepisuje samo poznata polja, skraćena na najveću dužinu (`GRANICE`: odgovor 2000 znakova, ceo snimak 40 KB). Ako snimak nije ispravan, rezultat se ipak čuva, bez njega.
- `oznakaPokusaja` / `brojIzOznake` – ID `TV-000123`, `SP-000123`, `SIM-000123`. Broj je ID pokušaja, pa je jedinstven za sva tri sajta.

## 34. `src/routes/rezultati.js`
- `POST /` prima i `predmet`, `smer`, `kljuc`, `sadrzaj`, `odgovori[].ceka` (ništa nije obavezno); vraća i `broj`, `odgovori_sacuvani`, `treba_saglasnost`.
- `GET /:id` – samo svoj test; tuđi i nepostojeći daju isti odgovor (404).
- `POST /:id/posalji` – jednom; ponovljen zahtev vraća isto stanje; ocenjen test daje 409.

## 35. `src/routes/nalog.js`, `src/sesije.js`
- Registracija prima `saglasan_odgovori`; `/ja` vraća pristanak; `POST /saglasnost` ga daje ili povlači (povlačenje briše tekst neposlatih testova).
- `/moji-podaci` vraća i odgovore i ocene; `?kratko=1` bez teksta odgovora (za spisak na strani).

## 36. `src/routes/admin.js`
- Filteri `predmet`, `smer` (`-` = bez smera), `stanje` (`sacuvan`, `ceka`, `ocenjen`), `id`; `GET /ceka`, `GET /filteri`, `PUT /pokusaji/:id/ocena`.
- Statistika i pregled po temama koriste ocenu nastavnika kada postoji, a neprocenjene opisne odgovore preskaču.
- CSV: nove kolone su na kraju; tekst koji počinje kao formula (`=`, `+`, `-`, `@`) ne izvršava se u Excelu.

## 37. `src/app.js` – dnevnik
Greška se beleži bez teksta poruke baze, jer bi poruka mogla da sadrži deo odgovora učenika.

## 38. `test/slanje.test.js`
15 testova: migracija na postojećim podacima, stari oblik zahteva, pristanak, granice snimka, prava, slanje, filteri, ocenjivanje, statistika, CSV, brisanje, dnevnik.

Uz to: `scripts/backup.js` kopira i tabelu `sadrzaji` (tabelu koja još ne postoji preskače, pa kopija može da se napravi i pre objave).

| # | Fajl | Zašto tada |
|---|---|---|
| 32 | `migrations/006_...sql` | mesto u bazi |
| 33 | `src/sadrzaj.js` | provera unosa pre upisa, zajednička za sve rute |
| 34 | `src/routes/rezultati.js` | učenik čuva, otvara i šalje |
| 35 | `src/routes/nalog.js` | pristanak i „moji podaci“ |
| 36 | `src/routes/admin.js` | admin pregleda i ocenjuje |
| 37 | `src/app.js` | odgovori ne idu u dnevnik |
| 38 | `test/slanje.test.js` | provera pre commit-a |

**Poznato ograničenje:** tačnost, samoprocenu i „tačan odgovor“ u snimku šalje pregledač učenika. Servis ne zna pitanja, pa to ne može da proveri. Naziv, predmet i smer testa u katalogu su iz poslednjeg poslatog rezultata.

# Odeljenja i testiranja (16.12.2026, koraci 39–46)

Opis za vlasnika, sa spiskom ruta: `C:\websites\motorna_vozila\doc\a16_odeljenja_i_testiranja_kako_je_programirano.md`.

| # | Fajl | Šta i zašto |
|---|---|---|
| 39 | `migrations/007_odeljenja_i_testiranja.sql` | `korisnici.dodeljen`, godina i smer odeljenja, broj učenika, tabele `testiranja` i `ulasci`; samo dodavanje |
| 40 | `src/lozinke.js` | jačina heša je parametar: šifra testiranja živi nekoliko sati, a ceo razred ulazi u istom minutu |
| 41 | `src/config.js`, `.env.example` | opšta granica 400 zahteva u minutu (ceo razred ima jednu adresu) i granica pogrešnih šifara po testiranju |
| 42 | `src/sesije.js`, `src/zastita.js` | sesija vezana za testiranje: `traziPrijavu` je odbija, `traziPrijavuIliTestiranje` prima; `samoLicniNalog` čuva dodeljene naloge |
| 43 | `src/routes/odeljenja.js` | odeljenja, testiranja, ulazak, pregled uživo, oslobađanje |
| 44 | `src/routes/rezultati.js` | predaja testa: samo taj test, jednom, odmah poslat |
| 45 | `src/routes/admin.js`, `src/routes/nalog.js`, `scripts/backup.js` | filteri i CSV kolona `testiranje`, `/ja` vraća testiranje, kopija obuhvata nove tabele |
| 46 | `test/odeljenja.test.js` | 14 testova: prava, istovremeni ulazak, granice šifara, predaja, oslobađanje, brisanje, dnevnik |

Nova ruta za učenike je podrazumevano zatvorena za sesiju testiranja. Ako treba da je koristi, mora izričito da dobije `traziPrijavuIliTestiranje`.

# Podešavanja sajta i delimično bodovanje (16.12.2026, koraci 47–51)

| # | Fajl | Šta i zašto |
|---|---|---|
| 47 | `migrations/008_podesavanja_i_bodovanje.sql` | tabela `podesavanja` (sajt, ključ, vrednost), `testiranja.vise_nacin` i `vise_kazna`, `odgovori.osvojeno`; samo dodavanje |
| 48 | `src/routes/podesavanja.js`, `src/routes/v1.js` | ko vidi odgovore za nastavnike; javna ruta pamti vrednost minut, jer se zove sa lekcija |
| 49 | `src/sadrzaj.js` (`deoZaVise`), `src/routes/rezultati.js` | deo boda računa servis iz snimka odgovora, samo za testiranje sa delimičnim bodovanjem |
| 50 | `src/routes/odeljenja.js`, `src/sesije.js`, `admin.js`, `nalog.js`, `scripts/backup.js` | izbor pri pravljenju testiranja, podaci učeniku, statistika sa delom boda, „moji podaci“, kopija |
| 51 | `test/podesavanja.test.js` | 6 testova: prava, prekidač po sajtu, formula, upis, stari način |

# Vreme rada u testiranju (16.12.2026, koraci 52–54)

| # | Fajl | Šta i zašto |
|---|---|---|
| 52 | `migrations/009_vreme_testiranja.sql` | `testiranja.vreme_min`, `pokusaji.zapoceto`; samo dodavanje |
| 53 | `src/sesije.js` (`preostaloSql`), `src/routes/odeljenja.js`, `src/routes/rezultati.js` | preostalo vreme računa baza; stanje `isteklo`; test se prima i posle isteka, uz vidljiv početak i kraj |
| 54 | `test/podesavanja.test.js` | još 3 testa: bez ograničenja, istek i ponovni ulazak, zatvaranje pre isteka |

## Kako ovo preneti na svetprogramiranja i simulacije
Servis se **ne menja**: rute, baza i oznake (`SP-`, `SIM-`) su zajedničke. Uzor za sve fajlove je `C:\websites\motorna_vozila`. Dok se prenos ne uradi, stari sajt radi kao i do sada.

1. **Politika privatnosti prvo** – preuzeti tekst iz `docs/politika_privatnosti_nacrt.md` (delovi sa oznakom *(15.12.2026)*, srpski i engleski).
2. **Mapa testova** – prekopirati `public/js/testoviPredmeti.js` i uneti svoje testove. Ključ je oznaka testa (`data-test` ili adresa strane; dozvoljeni su mala slova, cifre i `_`).
3. **Skripta testa** (svetprogramiranja: `public/js/testOblast.js`, funkcija `podaciZaServis`) – uz postojeća polja dodati:
   - `predmet`, `smer` iz mape i `kljuc` (novi za svaku izradu, posle „Počni ponovo“ opet nov);
   - `sadrzaj`: za svako pitanje `{ pitanje, tip, tekst, objasnjenje }` i, za `jedan` / `vise`, `ponudjeno`, `izabrano`, `tacno` (redni brojevi od 0), a za `dopuni` / `opisno`, `odgovor`, `tacan`;
   - višeredni program u tekstu pitanja slati kao običan tekst sa novim redovima, najviše 600 znakova (duže se skraćuje; granica je u `src/sadrzaj.js`).
4. **Posle čuvanja** – dugme „Pošalji test“, potvrda i pitanje za dozvolu: preuzeti `dodajSlanje`, `potvrdiSlanje`, `posaljiPokusaj` i `dozvoliISacuvaj` iz `public/js/rezultatTesta.js`.
5. **Registracija** – polje za dozvolu (`saglasan_odgovori: true`) na `/prijava` i `/login`.
6. **Moj nalog** – preuzeti `public/js/pregledTesta.js`, deo „Moji testovi“ iz `nalog.js` i stilove `.tv-*` iz `main.css`; spisak tražiti sa `?kratko=1`. Za `/my_account` prevesti tekstove.
7. **Admin panel** – dodati filtere predmet, smer, stanje i ID, kolone i otvaranje testa po uzoru na `public/js/adminTestovi.js`. Učitati `testoviPredmeti.js` i `pregledTesta.js` pre njega.
8. **Simulacije** – prvo proveriti da li sajt uopšte ima prijavu i čuvanje rezultata; bez toga nema šta da se šalje. Servis ga već prepoznaje po zaglavlju Origin.
9. **Provera** – `npm run dev:memorija`, pa ceo tok: test bez prijave, registracija, slanje, ocena, pregled ocene; u odgovor upisati `<b>x</b>` i videti da ostaje običan tekst.

Admin već sada na oba panela vidi rezultate sa svih sajtova, pa testovi sa svetprogramiranja mogu da se ocene i na `tehnikavozila.com/admin_testovi` (filter „Sajt“).

# Nalozi nastavnika (17.12.2026, koraci 55–60)

Plan i odluke vlasnika: `C:\websites\svetprogramiranja\docs\nalozi_nastavnika_plan.md`.

| Korak | Fajl | Šta |
|---|---|---|
| 55 | `migrations/011_nastavnici.sql` | tabela `skole`; u `korisnici` ime, e-adresa, predmet, škola, `sajt`, `stanje`, `vazi_do`, `limit_*`; tabele `kodovi_za_ulaz` (samo heš) i `dnevnik_admina`; samo dodavanje |
| 56 | `src/nastavnici.js` | podrazumevana ograničenja, kod za ulaz, zauzeće baze, `stanjeNastavnika`, `proveriNastavnika` (aktivan, važeći, svoj sajt) |
| 57 | `src/routes/nastavnici.js` | admin: nastavnici, škole, dnevnik, baza; admin i nastavnik: `moj-pregled` |
| 58 | `src/routes/nalog.js`, `src/sesije.js` | `POST /aktivacija`; prijava nastavnika samo na svom sajtu i dok je nalog aktivan; lozinka nastavnika bar 10 znakova; nastavnik ne briše svoj nalog sam |
| 59 | `src/routes/odeljenja.js`, `src/routes/admin.js`, `src/routes/v1.js` | nastavnik koristi iste rute, ali samo za svoja odeljenja (`g.nastavnik_id`) i pokušaje iz svojih testiranja (`SAMO_NASTAVNIKOVI`); ograničenja i blokada kod 85 % baze |
| 60 | `test/nastavnici.test.js` | 8 testova: samo admin, aktivacija, sajt, A ne vidi B ni lične vežbe, ograničenja, pauza/istek/novi kod, brisanje i dnevnik, unos; ukupno 108 |
| 61 | `src/ciscenje.js`, `src/server.js`, `test/nastavnici.test.js` | 17.12.2026 – automatsko brisanje: odeljenja nastavnika 30 dana posle isteka naloga, nalog godinu dana posle isteka, neaktiviran nalog 30 dana posle isteka koda, nastavnik bez prijave 2 godine sa nalozima učenika, dnevnik admina posle godinu dana; 109 testova |
| 62 | `src/routes/odeljenja.js`, `test/nastavnici.test.js` | 17.12.2026 – `PATCH /v1/admin/odeljenja/:id`: izmena smera odeljenja (nastavnik samo svoje, oznaka i godina se ne menjaju jer su u nadimcima učenika); 110 testova |
