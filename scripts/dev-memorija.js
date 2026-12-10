// 10.12.2026 – lokalni servis sa bazom u memoriji (PGlite), bez Neon-a i bez .env.
// Za probu strana za prijavu: sajt na http://localhost:4321 (astro dev) ili http://127.0.0.1:4321, servis na portu 3000.
// Podaci nestaju kada se servis ugasi. Pokretanje: npm run dev:memorija
import { ucitajPodesavanja } from '../src/config.js';
import { napraviAplikaciju } from '../src/app.js';
import { primeniMigracije } from '../src/migracije.js';
import { napraviTestBazu } from '../test/pomocno.js';
import { hesirajLozinku } from '../src/lozinke.js';

const podesavanja = ucitajPodesavanja({ ...process.env, NODE_ENV: 'development' });
const baza = await napraviTestBazu();
await primeniMigracije(baza, { log: console });
// 10.12.2026 – probni admin nalog (samo u ovoj bazi u memoriji): Admin_Proba / lozinka iz DEV_ADMIN_LOZINKA ili 'proba-admin-1'
await baza.query("INSERT INTO korisnici (nadimak, lozinka_hes, uloga, prihvatio_pravila) VALUES ('Admin_Proba', $1, 'admin', now())",
  [await hesirajLozinku(process.env.DEV_ADMIN_LOZINKA || 'proba-admin-1')]);
const app = napraviAplikaciju({ podesavanja, baza, log: console });
app.listen(podesavanja.port, () => console.log(`Servis (baza u memoriji) radi na http://localhost:${podesavanja.port}`));
