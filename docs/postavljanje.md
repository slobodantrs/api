# Postavljanje servisa – koraci za tebe

Datum: 10.12.2026. Sve besplatno (odluka 10.12.2026). Lozinke i tajne upisuješ ti; ne šalji ih u razgovor i ne upisuj ih u fajlove projekta.

Kada završiš korak, javi mi – ja proveravam ono što je označeno „Provera (ja)“.

## Korak 1 – GitHub repozitorijum (≈ 5 min)
1. Otvori https://github.com/new
2. **Repository name:** `api`
3. **Private** (preporuka – kod servisa ne mora biti javan).
4. NE uključuj „Add a README“, „.gitignore“ ni „license“ (projekat ih već ima).
5. Klikni **Create repository**.
6. U cmd:
```
cd /d C:\websites\api
git remote add origin https://github.com/slobodantrs/api.git
git push -u origin main
```
(ako ti je GitHub korisničko ime drugačije, zameni `slobodantrs`).

## Korak 2 – Neon baza (≈ 10 min)
1. Otvori https://neon.tech i napravi nalog (može preko GitHub naloga). Izaberi besplatan plan (**Free**).
2. **Create project:**
   - **Project name:** `svetprogramiranja-api`
   - **Postgres version:** najnovija ponuđena
   - **Region:** evropski, najbliži Render regionu koji ćeš izabrati u koraku 3 (npr. **AWS Europe Central – Frankfurt**).
3. Na strani projekta klikni **Connect**. Izaberi **Pooled connection** isključeno (direktna veza) i kopiraj **Connection string** (počinje sa `postgresql://` i sadrži lozinku).
4. Taj tekst je **tajna**: čuvaj ga samo u Render-u (korak 3) i, ako želiš lokalno, u fajlu `C:\websites\api\.env` (nije na GitHub-u).

## Korak 3 – Render web servis (≈ 10 min)
1. https://dashboard.render.com → **New** → **Web Service**.
2. Izaberi GitHub repozitorijum `api` (ako ga nema: **Configure account** i dozvoli Render-u pristup tom repou).
3. Podešavanja:
   | Polje | Vrednost |
   |---|---|
   | Name | `api-svetprogramiranja` |
   | Region | **Frankfurt (EU Central)** – isti kraj kao Neon baza |
   | Branch | `main` |
   | Runtime | Node |
   | Build Command | `npm ci` |
   | Start Command | `npm start` |
   | Instance Type | **Free** |
4. **Environment Variables** (Add Environment Variable):
   | Key | Value |
   |---|---|
   | `NODE_ENV` | `production` |
   | `MIGRATE_ON_START` | `true` |
   | `DATABASE_URL` | connection string iz koraka 2 (tajna) |
5. **Advanced → Health Check Path:** `/health`
6. **Create Web Service.** Sačekaj da piše „Live“. Adresa je npr. `https://api-svetprogramiranja.onrender.com`.

**Provera (ja):** `/health`, `/health/db` (treba da pokaže `"migracija": 1`), CORS.

## Korak 4 – Domeni (≈ 10 min + čekanje DNS-a)
1. Render → servis → **Settings** → **Custom Domains** → **Add Custom Domain**:
   - `api.svetprogramiranja.com`
   - `api.tehnikavozila.com`
2. Render za svaki prikaže šta treba upisati u DNS – obično **CNAME** sa vrednošću `api-svetprogramiranja.onrender.com`.
3. Kod registra domena (gde su DNS zapisi za svetprogramiranja.com, odnosno tehnikavozila.com) dodaj:
   | Domen | Tip | Ime (Host) | Vrednost |
   |---|---|---|---|
   | svetprogramiranja.com | CNAME | `api` | adresa koju Render prikaže |
   | tehnikavozila.com | CNAME | `api` | adresa koju Render prikaže |
   Ako je DNS na Cloudflare-u: za ove zapise isključi narandžasti oblak (**DNS only**), bar dok Render ne izda sertifikat.
4. U Render-u klikni **Verify** kod svakog domena. HTTPS sertifikat se napravi sam (može da potraje do sat vremena).

**Provera (ja):** `https://api.svetprogramiranja.com/health` i `https://api.tehnikavozila.com/health`.

## Korak 5 – Tvoj admin nalog (posle faze 2, ≈ 5 min)
Lozinku za admin nalog biraš i unosiš samo ti.
1. Kada Render postavi verziju sa fazom 2, napravi nalog kao običan korisnik. Dok strane za prijavu na sajtu ne postoje (korak 2.5), uradi to iz pregledača: otvori `https://svetprogramiranja.com`, pritisni F12 → **Console** i upiši (nadimak i lozinku zameni svojim):
   ```
   fetch('https://api.svetprogramiranja.com/v1/nalog/registracija', {method:'POST', credentials:'include', headers:{'Content-Type':'application/json'}, body: JSON.stringify({nadimak:'TVOJ_NADIMAK', lozinka:'TVOJA_LOZINKA', prihvatam:true})}).then(r=>r.json()).then(console.log)
   ```
   Treba da vrati `korisnik` sa `"uloga": "ucenik"`. Lozinka ostaje samo u tvom pregledaču; konzolu posle zatvori.
2. Neon → projekat → **SQL Editor** → upiši i pokreni (nadimak zameni svojim):
   ```
   UPDATE korisnici SET uloga = 'admin' WHERE lower(nadimak) = lower('TVOJ_NADIMAK');
   ```
   Treba da piše `UPDATE 1`.
3. Javi mi nadimak (ne lozinku), pa proverim da admin rute rade.

## Korak 6 – Automatska rezervna kopija (12.12.2026, urađeno)

- `scripts\backup_zakazano.bat` pokreće `npm run backup` i ispis dopisuje u `backup\dnevnik.txt` (samo broj redova po tabeli, bez lozinki).
- `npm run backup` od 12.12.2026 **sam briše kopije starije od 30 dana** (kako piše u politici privatnosti), i kada nova kopija ne uspe. Za probu bez brisanja: `npm run backup -- --sacuvaj-stare`.
- Zakazani zadatak u Windows-u (napravljen 12.12.2026, nedeljom u 20:00; radi samo kad je računar uključen):
  ```
  schtasks /Create /TN "API svetprogramiranja - backup baze" /TR "C:\websites\api\scripts\backup_zakazano.bat" /SC WEEKLY /D SUN /ST 20:00 /F
  ```
- Provera: `schtasks /Query /TN "API svetprogramiranja - backup baze"`; ručno pokretanje: `schtasks /Run /TN "API svetprogramiranja - backup baze"`; brisanje zadatka: `schtasks /Delete /TN "API svetprogramiranja - backup baze" /F`.
- Ako je računar nedeljom uveče često ugašen, promeni dan/vreme (ponovo `/Create ... /F`) ili `/SC DAILY`.

### Šta od politike privatnosti radi samo
| Obaveza | Kako |
|---|---|
| brisanje naloga briše i rezultate | baza (ON DELETE CASCADE) |
| nalog bez prijave 2 godine se briše | `src/ciscenje.js`, svakog dana u servisu |
| istekle prijave (30 dana) se brišu | `src/ciscenje.js`, svakog dana |
| IP adresa se ne čuva | servis je ne upisuje (baza i dnevnik) |
| kopije najviše 30 dana | Neon istorija 6 h (sama); lokalne kopije: `npm run backup` + zakazani zadatak |

## Posle toga
- Faza 2 (nalozi) i faza 3 (testovi i admin pregled) – radim ja; ti posle svakog mog commit-a uradiš `git push` u `C:\websites\api`, a Render sam postavi novu verziju.
- Pre časa sa testovima: 2–3 minuta ranije otvori `https://api.svetprogramiranja.com/health` da se servis probudi (besplatan plan).
- Backup baze (jednom nedeljno) – skriptu pravim u fazi 3, pre nego što se upišu pravi podaci.
