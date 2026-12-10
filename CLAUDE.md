# CLAUDE.md – api.svetprogramiranja.com

Uputstvo za Claude sesije na ovom projektu (zapisano 10.12.2026).

## O projektu
- Node.js (Express) web servis za svetprogramiranja.com, simulacije.svetprogramiranja.com i tehnikavozila.com. Lokalno `C:\websites\api` (Windows).
- Strategija, prioriteti i odluke: `C:\websites\svetprogramiranja\docs\strategija_web_servis_api.md` – pre rada pročitati.
- Postavljanje (GitHub, Neon, Render, DNS): `docs/postavljanje.md`.
- Baza: PostgreSQL na Neon-u (besplatno). Hosting: Render web servis (besplatno). Adrese: `api.svetprogramiranja.com`, `api.tehnikavozila.com`.

## Stalna pravila (OBAVEZNO)
- **Zaštita podataka:** korisnici su uglavnom maloletni. Učenici imaju nalog **bez e-adrese** (nadimak + lozinka). Ne dodavati lične podatke koji nisu u strategiji. Lozinke samo kao heš. U dnevnik (log) nikad: IP adrese, telo zahteva, kolačići, nadimci uz rezultate.
- **Prava pristupa:** učenik vidi samo svoje, nastavnik samo svoje grupe, admin sve. Za svako pravo pristupa postoji automatski test.
- **Tajne** (DATABASE_URL, ključevi) nikad u kodu, u commit-u ni u razgovoru; samo `.env` lokalno i Render „Environment“.
- **Backup baze i izvozi** nikad u repozitorijum.
- **Migracije:** postojeća migracija se ne menja; izmena ide u novi fajl `migrations/NNN_opis.sql`.
- **API verzije:** promena koja kvari postojeće sajtove ide na `/v2`.
- Komentar sa datumom uz svaku izmenu (npr. `// 10.12.2026 – ...`). Samo latinica u kodu i dokumentaciji.
- Pre commit-a: `npm test` mora da prođe.
- **Push radi korisnik**; Claude ne briše fajlove nego predloži šta da se obriše.
- Odgovori korisniku: na srpskom, kratko; komande za Windows cmd.
