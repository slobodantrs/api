// 10.12.2026 – lokalni servis sa bazom u memoriji (PGlite), bez Neon-a i bez .env.
// Za probu strana za prijavu: sajt na http://localhost:4321 (astro dev) ili http://127.0.0.1:4321, servis na portu 3000.
// Podaci nestaju kada se servis ugasi. Pokretanje: npm run dev:memorija
import { ucitajPodesavanja } from '../src/config.js';
import { napraviAplikaciju } from '../src/app.js';
import { primeniMigracije } from '../src/migracije.js';
import { napraviTestBazu } from '../test/pomocno.js';

const podesavanja = ucitajPodesavanja({ ...process.env, NODE_ENV: 'development' });
const baza = await napraviTestBazu();
await primeniMigracije(baza, { log: console });
const app = napraviAplikaciju({ podesavanja, baza, log: console });
app.listen(podesavanja.port, () => console.log(`Servis (baza u memoriji) radi na http://localhost:${podesavanja.port}`));
