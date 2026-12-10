# api.svetprogramiranja.com

Web servis (API) za tri sajta: **svetprogramiranja.com**, **simulacije.svetprogramiranja.com** i **tehnikavozila.com**. Sajtovi ostaju statički (Astro), a servis daje „dinamiku“: naloge, čuvanje rezultata testova i statistiku.

Strategija i odluke: `C:\websites\svetprogramiranja\docs\strategija_web_servis_api.md`.
Postavljanje na Render, Neon i DNS (koraci za vlasnika): [docs/postavljanje.md](docs/postavljanje.md).
Kako je servis napravljen, fajl po fajl (za samostalan rad): [docs/kako_je_napravljen.md](docs/kako_je_napravljen.md).

## Stanje (10.12.2026)
- **Faza 1 – osnova:** gotova i postavljena (Render + Neon, `api.svetprogramiranja.com`, `api.tehnikavozila.com`).
- **Faza 2 – nalozi** (nadimak + lozinka, bez e-adrese): servis gotov (10.12.2026), 39 automatskih testova; nacrt politike privatnosti u `docs/politika_privatnosti_nacrt.md`. Strane na svetprogramiranja.com: `/prijava`, `/moj_nalog`, `/login`, `/my_account` (10.12.2026).
- Faza 3 – beleženje testova i admin pregled „Ko je radio testove“.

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
| `GET /v1/admin/korisnici?trazi=` | admin: spisak korisnika |
| `POST /v1/admin/korisnici/:id/lozinka` | admin: `{nova_lozinka}` za učenika koji je zaboravio lozinku |
| `DELETE /v1/admin/korisnici/:id` | admin: briše korisnika |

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

Bez Neon-a (10.12.2026): `npm run dev:memorija` pokreće servis sa bazom u memoriji (PGlite) na portu 3000 – za probu strana za prijavu sa lokalnim sajtom (`http://localhost:4321` ili `http://127.0.0.1:4321`). Podaci nestaju kad se servis ugasi.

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
