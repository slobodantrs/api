# api.svetprogramiranja.com

Web servis (API) za tri sajta: **svetprogramiranja.com**, **simulacije.svetprogramiranja.com** i **tehnikavozila.com**. Sajtovi ostaju statički (Astro), a servis daje „dinamiku“: naloge, čuvanje rezultata testova i statistiku.

Strategija i odluke: `C:\websites\svetprogramiranja\docs\strategija_web_servis_api.md`.
Postavljanje na Render, Neon i DNS (koraci za vlasnika): [docs/postavljanje.md](docs/postavljanje.md).
Kako je servis napravljen, fajl po fajl (za samostalan rad): [docs/kako_je_napravljen.md](docs/kako_je_napravljen.md).

## Stanje (10.12.2026)
- **Faza 1 – osnova:** gotova lokalno. `/health`, `/health/db`, `/v1`, CORS samo za tri sajta, ograničenje zahteva, dnevnik bez ličnih podataka, migracije baze, početne tabele, 21 automatski test.
- Faza 2 – nalozi (nadimak + lozinka, bez e-adrese): sledeće.
- Faza 3 – beleženje testova i admin pregled „Ko je radio testove“.

## Adrese
| Adresa | Šta vraća |
|---|---|
| `GET /health` | `{"status":"ok"}` – servis radi (i „budi“ servis pre časa) |
| `GET /health/db` | da li baza odgovara i koliko je migracija primenjeno |
| `GET /v1` | opis servisa |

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

## Struktura
| Fajl | Uloga |
|---|---|
| `src/server.js` | pokretanje (Render pokreće `npm start`) |
| `src/app.js` | Express aplikacija: zaštita, CORS, ograničenje, dnevnik, greške |
| `src/config.js` | podešavanja iz promenljivih okruženja; spisak dozvoljenih sajtova |
| `src/baza.js` | veza sa PostgreSQL bazom |
| `src/migracije.js`, `migrations/*.sql` | izmene baze, redom, svaka jednom |
| `src/routes/` | adrese servisa |
| `test/` | automatski testovi (Postgres u memoriji – PGlite, bez instalacije) |
