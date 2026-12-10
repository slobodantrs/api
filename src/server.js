// 10.12.2026 – pokretanje servisa (npm start). Render pokreće ovaj fajl.
import { ucitajPodesavanja } from './config.js';
import { napraviBazu } from './baza.js';
import { napraviAplikaciju } from './app.js';
import { primeniMigracije } from './migracije.js';
import { ocistiStareNaloge } from './ciscenje.js';

const podesavanja = ucitajPodesavanja();
const baza = napraviBazu(podesavanja.databaseUrl);
if (!baza) console.warn('DATABASE_URL nije podešen – servis radi bez baze (/health/db javlja 503).');

// Na besplatnom Render planu nema „Pre-Deploy Command“, pa se nove migracije primene pri pokretanju.
// Ako migracija ne uspe, servis se ne pokreće (Render tada zadrži prethodnu verziju).
if (baza && process.env.MIGRATE_ON_START === 'true') {
  try {
    await primeniMigracije(baza);
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}

const app = napraviAplikaciju({ podesavanja, baza });
const server = app.listen(podesavanja.port, () => {
  console.info(`Servis radi na portu ${podesavanja.port} (verzija ${podesavanja.verzija}).`);
});

// 10.12.2026 – brisanje naloga bez prijave 2 godine i isteklih sesija: pri startu i jednom dnevno
async function ciscenje() {
  try {
    const { nalozi, sesije } = await ocistiStareNaloge(baza);
    if (nalozi || sesije) console.info(`Čišćenje: obrisano naloga ${nalozi}, sesija ${sesije}.`);
  } catch (e) {
    console.error('Čišćenje nije uspelo:', e.message);
  }
}
if (baza) {
  ciscenje();
  setInterval(ciscenje, 24 * 3600 * 1000).unref();
}

// Render pri novoj verziji šalje SIGTERM: završi započete zahteve i zatvori bazu
function ugasi() {
  server.close(async () => {
    if (baza) await baza.zatvori();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10000).unref();
}
process.on('SIGTERM', ugasi);
process.on('SIGINT', ugasi);
