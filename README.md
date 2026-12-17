# api.svetprogramiranja.com

Web servis (API) za tri sajta: **svetprogramiranja.com**, **simulacije.svetprogramiranja.com** i **tehnikavozila.com**. Sajtovi ostaju statički (Astro), a servis daje „dinamiku“: naloge, čuvanje rezultata testova i statistiku.

Strategija i odluke: `C:\websites\svetprogramiranja\docs\strategija_web_servis_api.md`.
Postavljanje na Render, Neon i DNS (koraci za vlasnika): [docs/postavljanje.md](docs/postavljanje.md).
Kako je servis napravljen, fajl po fajl (za samostalan rad): [docs/kako_je_napravljen.md](docs/kako_je_napravljen.md).

## Stanje (10.12.2026)
- **Faza 1 – osnova:** gotova i postavljena (Render + Neon, `api.svetprogramiranja.com`, `api.tehnikavozila.com`).
- **Faza 2 – nalozi** (nadimak + lozinka, bez e-adrese): servis gotov (10.12.2026), 39 automatskih testova; nacrt politike privatnosti u `docs/politika_privatnosti_nacrt.md`. Strane na svetprogramiranja.com: `/prijava`, `/moj_nalog`, `/login`, `/my_account` (10.12.2026).
- **Faza 3 – rezultati i admin pregled:** servis gotov (10.12.2026), 48 testova; na sajtu `/python_osnove_test` čuva rezultat, admin strana `/admin_testovi`.
- **Tehnikavozila.com (11.12.2026):** polje `sajt` uz test (migracija `004_sajt_testa.sql`: `svetprogramiranja`, `tehnikavozila`, `simulacije`), sajt se izvodi iz zaglavlja Origin, admin filteri po sajtu; 54 testa. Strane `/prijava` i `/moj_nalog` na tehnikavozila.com zovu `https://api.tehnikavozila.com`.
- **Slanje testa i ocenjivanje (15.12.2026):** migracija `006_slanje_i_ocenjivanje.sql`; učenik uz pristanak čuva i odgovore, otvara svoj test i šalje ga nastavniku, admin ocenjuje; strane na tehnikavozila.com (`/moj_nalog`, `/admin_testovi`); 76 testova. Prenos na druga dva sajta: kraj `docs/kako_je_napravljen.md`.
- **Odeljenja i testiranja (16.12.2026):** migracija `007_odeljenja_i_testiranja.sql`; učenik ulazi brojem i zajedničkom šifrom i predaje samo taj test, admin prati uživo; strane na tehnikavozila.com; 90 testova
- **Nalozi nastavnika (17.12.2026):** migracija `011_nastavnici.sql` (škole, podaci i ograničenja nastavnika, kodovi za ulaz, dnevnik admina); admin pravi nastavnika i daje kod, nastavnik bira lozinku na `/aktivacija`; nastavnik vidi samo svoja odeljenja i rezultate iz svojih testiranja, samo na svom sajtu; automatsko brisanje odeljenja 30 dana i naloga godinu dana posle isteka (`src/ciscenje.js`); izmena smera odeljenja; 110 testova. Plan: `svetprogramiranja/docs/nalozi_nastavnika_plan.md`
- **Podešavanja i delimično bodovanje (16.12.2026):** migracija `008_podesavanja_i_bodovanje.sql`; ko vidi odgovore za nastavnike i kako se boduju pitanja sa više tačnih odgovora; 96 testova

## Adrese
| Adresa | Šta vraća |
|---|---|
| `GET /health` | `{"status":"ok"}` – servis radi (i „budi“ servis pre časa) |
| `GET /health/db` | da li baza odgovara i koliko je migracija primenjeno |
| `GET /v1` | opis servisa |
| `POST /v1/nalog/registracija` | `{nadimak, lozinka, prihvatam: true}` → nalog + prijava (kolačić `sp_sesija`) |
| `POST /v1/nalog/prijava` | `{nadimak, lozinka}` → prijava |
| `POST /v1/nalog/odjava` | odjava |
| `GET /v1/nalog/ja` | ko je prijavljen (`korisnik` ili `null`) |
| `POST /v1/nalog/lozinka` | `{stara, nova}` → nova lozinka, odjava sa drugih uređaja |
| `GET /v1/nalog/moji-podaci` | sve što servis čuva o korisniku |
| `DELETE /v1/nalog` | `{lozinka}` → briše nalog i sve rezultate |
| `POST /v1/nalog/saglasnost` | `{odgovori: true/false}` – pristanak na čuvanje teksta odgovora; povlačenje briše tekst neposlatih testova (15.12.2026) |
| `GET /v1/admin/korisnici?trazi=&sajt=` | admin: spisak korisnika; 17.12.2026 `sajt`: nalozi odeljenja samo na sajtu svog odeljenja, lični nalozi sa testom na tom sajtu ili bez testova, admin uvek; „Testova“ samo za taj sajt |
| `POST /v1/admin/korisnici/:id/lozinka` | admin: `{nova_lozinka}` za učenika koji je zaboravio lozinku |
| `DELETE /v1/admin/korisnici/:id` | admin: briše korisnika |
| `POST /v1/rezultati` | prijavljen korisnik: rezultat testa (`test`, `verzija`, `jezik`, `naslov`, `max_poeni`, `skala`, `trajanje_s`, `odgovori[]`); sajt servis određuje iz zaglavlja `Origin` (polje `sajt` iz tela samo kad Origin nije jedan od tri sajta, npr. lokalno) – 11.12.2026 |
| `POST /v1/rezultati`, dodatna polja | `predmet`, `smer`, `kljuc`, `sadrzaj[]`, `odgovori[].ceka`; ništa nije obavezno (15.12.2026) |
| `GET /v1/rezultati/:id` | učenik otvara svoj test: odgovori, ocena i komentar nastavnika (15.12.2026) |
| `POST /v1/rezultati/:id/posalji` | učenik šalje svoj test nastavniku: `{smer}` ako test nema svoj smer (15.12.2026) |
| `GET /v1/admin/pokusaji?sajt=&nadimak=&korisnik_id=&test=&od=&do=&strana=` | admin: ko je radio testove (po 200); `sajt` = `svetprogramiranja`, `tehnikavozila` ili `simulacije` (11.12.2026) |
| `GET /v1/admin/pokusaji.csv?…` | admin: isto, CSV za Excel |
| `GET /v1/admin/pokusaji/:id` | admin: odgovor na svako pitanje |
| `GET /v1/admin/pokusaji?predmet=&smer=&stanje=&id=` | admin: dodatni filteri; stanje `sacuvan`, `ceka`, `ocenjen`; ID kao `TV-000123` (15.12.2026) |
| `GET /v1/admin/ceka`, `GET /v1/admin/filteri` | admin: koliko testova čeka ocenu i koji je sledeći; predmeti i smerovi za izbor (15.12.2026) |
| `PUT /v1/admin/pokusaji/:id/ocena` | admin: `{poeni, ocena, komentar, pitanja: [{pitanje, poeni, komentar}]}` (15.12.2026) |
| `GET /v1/admin/testovi?sajt=`, `GET /v1/admin/statistika?test=&sajt=` | admin: katalog testova (sa sajtom); tačnost po pitanju (11.12.2026: filter `sajt`) |
| `GET /v1/admin/pregled?sajt=&oblast=&nadimak=&od=&do=` | admin: učenici, teme i ćelije učenik × tema (broj odgovora i tačnih) za pregled „Učenici i teme“; uz `/pokusaji` i filter `oblast` (11.12.2026, migracija 005) |
| `GET /v1/podesavanja?sajt=` | da li ovaj posetilac vidi dugme „Prikaži odgovore“ i da li mu treba šifra: `{odgovori: {dugme, sifra}}` (16.12.2026) |
| `GET`, `POST /v1/admin/podesavanja` | admin: `{odgovori: 'admin' \| 'sifra' \| 'svi'}` za sajt (16.12.2026) |
| `POST /v1/admin/testiranja`, dodatna polja | `vise_nacin` (`strogo`, `delimicno`), `vise_kazna` (0–300, u % vrednosti jednog tačnog) (16.12.2026) |
| `POST /v1/admin/testiranja`, polje `vreme_min` | ograničeno vreme po učeniku, 1–240 minuta ili `null`; učenik dobija `preostalo_s` uz ulazak i u `GET /v1/nalog/ja`; admin vidi `zapoceto` i `zavrseno` (migracija 009, 16.12.2026) |
| `GET /v1/admin/odeljenja?sajt=` | 17.12.2026 (migracija 010, kolona `grupe.sajt`): odeljenja tog sajta, odeljenja bez sajta i ona sa testiranjem na tom sajtu; brojevi testiranja i rezultata samo za taj sajt (`ukupno_testova` sa svih); `POST /v1/admin/odeljenja` upisuje sajt iz porekla |
| `GET /v1/admin/testiranja?sajt=` | `tehnikavozila`, `svetprogramiranja` ili `simulacije`: samo testiranja tog sajta (admin panel svakog sajta); bez filtera sva. Odeljenja su zajednička (17.12.2026) |
| `PATCH /v1/admin/odeljenja/:id` | 17.12.2026: izmena smera odeljenja (`smer`, do 100 znakova, prazno = bez smera); nastavnik samo svoje, tuđe 404 |
| `GET/POST /v1/admin/skole`, `PATCH /v1/admin/skole/:id` | admin: škole (naziv, mesto, vrsta `osnovna`/`srednja`) (17.12.2026) |
| `GET /v1/admin/nastavnici?sajt=`, `POST /v1/admin/nastavnici` | admin: nastavnici sajta; novi nastavnik (`nadimak`, `ime`, `eposta`, `skola_id`, `predmet`, `vazi_do`, `ogranicenja`, `provera`) vraća jednokratni `kod` (7 dana); najviše 10 po sajtu (17.12.2026) |
| `PATCH /v1/admin/nastavnici/:id`, `POST …/:id/kod`, `DELETE …/:id` | admin: izmena (stanje `aktivan`/`pauziran`, važi do, ograničenja …); novi kod (stara lozinka i sesije prestaju); brisanje uz `potvrda` = nadimak i `odeljenja` = `obrisi`/`prenesi` (17.12.2026) |
| `GET /v1/admin/dnevnik`, `GET /v1/admin/baza` | admin: dnevnik admin radnji (godinu dana, bez podataka učenika); zauzeće baze (`DATABASE_LIMIT_MB`, podrazumevano 512; upozorenje 70 %, kod 85 % nastavnik ne pravi odeljenja ni testiranja) (17.12.2026) |
| `GET /v1/admin/moj-pregled` | admin i nastavnik: ograničenja, iskorišćenost, škola, zauzeće baze (17.12.2026) |
| `POST /v1/nalog/aktivacija` | nastavnik: `nadimak`, `kod`, `lozinka` (bar 10 znakova), `prihvatam`; posle toga je prijavljen (17.12.2026) |
| Nastavnik u `/v1/admin/…` | rute za odeljenja, testiranja, pokušaje, ocenu, CSV, pregled i statistiku rade i za nastavnika, ali samo sa njegovim podacima (tuđe = 404); „Korisnici“ i „Podešavanja“ samo admin; nalog mora biti aktivan i važeći, a zahtev sa njegovog sajta (17.12.2026) |

Pozivi iz pregledača: `fetch(adresa, { credentials: 'include', headers: { 'Content-Type': 'application/json' }, … })`. Izmene (POST, DELETE) primaju se samo sa tri sajta i samo kao JSON.

## Lokalni rad (cmd)
```
cd /d C:\websites\api
npm install
copy .env.example .env
npm test
npm run dev
```
Zatim u pregledaču: http://localhost:3000/health

Sa bazom: u `.env` upiši `DATABASE_URL` (Neon), pa `npm run migrate`.

Backup (10.12.2026, jednom nedeljno): u `.env` upiši `DATABASE_URL`, pa `npm run backup` – kopija u `backup\` (nikad na GitHub).

Bez Neon-a (10.12.2026): `npm run dev:memorija` pokreće servis sa bazom u memoriji (PGlite) na portu 3000 – za probu strana za prijavu sa lokalnim sajtom (`http://localhost:4321` ili `http://127.0.0.1:4321`; od 11.12.2026 i port `4322`, za drugi sajt u isto vreme, npr. `python -m http.server 4322` u `dist` tehnikavozila). Podaci nestaju kad se servis ugasi.

## Struktura
| Fajl | Uloga |
|---|---|
| `src/server.js` | pokretanje (Render pokreće `npm start`) |
| `src/app.js` | Express aplikacija: zaštita, CORS, ograničenje, dnevnik, greške |
| `src/config.js` | podešavanja iz promenljivih okruženja; spisak dozvoljenih sajtova |
| `src/baza.js` | veza sa PostgreSQL bazom |
| `src/lozinke.js`, `src/pravila.js`, `src/sesije.js`, `src/zastita.js` | heš lozinki, pravila unosa, sesije i kolačić, zaštita ruta |
| `src/migracije.js`, `migrations/*.sql` | izmene baze, redom, svaka jednom |
| `src/routes/` | adrese servisa |
| `test/` | automatski testovi (Postgres u memoriji – PGlite, bez instalacije) |
