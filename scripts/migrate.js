// 10.12.2026 – „npm run migrate“: primeni nove migracije na bazu iz DATABASE_URL.
// Na Render-u se pokreće pre svake nove verzije (Pre-Deploy Command), lokalno ručno.
import { napraviBazu } from '../src/baza.js';
import { primeniMigracije } from '../src/migracije.js';

const baza = napraviBazu(process.env.DATABASE_URL);
if (!baza) {
  console.error('DATABASE_URL nije podešen.');
  process.exit(1);
}
try {
  const nove = await primeniMigracije(baza);
  console.info(nove.length ? `Gotovo: ${nove.length} novih migracija.` : 'Baza je već ažurna.');
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally {
  await baza.zatvori();
}
