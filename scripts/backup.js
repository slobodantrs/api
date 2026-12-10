// 10.12.2026 – rezervna kopija baze na tvom računaru (jednom nedeljno, dok je baza na besplatnom planu).
// Pokretanje (cmd):  cd /d C:\websites\api  i  npm run backup
// Treba DATABASE_URL u fajlu .env (Neon → Connect, direktna veza). Kopija ide u folder backup\ (NIKAD na GitHub – u .gitignore je).
// Politika privatnosti obećava da obrisani podaci nestaju iz kopija za najviše 30 dana:
//   npm run backup -- --obrisi-stare   briše kopije starije od 30 dana (inače ih samo nabroji).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { napraviBazu } from '../src/baza.js';

const KOREN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FOLDER = path.join(KOREN, 'backup');
const TABELE = ['schema_migrations', 'korisnici', 'testovi', 'pokusaji', 'odgovori', 'grupe', 'clanstva'];   // sesije se ne čuvaju
const DANA = 30;

if (!process.env.DATABASE_URL) {
  console.error('Nema DATABASE_URL. Upiši ga u C:\\websites\\api\\.env (vidi .env.example).');
  process.exit(1);
}

const baza = napraviBazu(process.env.DATABASE_URL);
try {
  const kopija = { napravljena: new Date().toISOString(), tabele: {} };
  for (const t of TABELE) {
    const { rows } = await baza.query(`SELECT * FROM ${t}`);
    kopija.tabele[t] = rows;
    console.log(`${t}: ${rows.length}`);
  }
  fs.mkdirSync(FOLDER, { recursive: true });
  const ime = `baza_${kopija.napravljena.slice(0, 16).replace(/[:T]/g, '-')}.json`;
  fs.writeFileSync(path.join(FOLDER, ime), JSON.stringify(kopija));
  console.log(`Sačuvano: backup\\${ime}`);

  const granica = Date.now() - DANA * 24 * 3600 * 1000;
  const stare = fs.readdirSync(FOLDER).filter((f) => /^baza_.*\.json$/.test(f) && fs.statSync(path.join(FOLDER, f)).mtimeMs < granica);
  if (stare.length && process.argv.includes('--obrisi-stare')) {
    for (const f of stare) fs.unlinkSync(path.join(FOLDER, f));
    console.log(`Obrisane kopije starije od ${DANA} dana: ${stare.length}`);
  } else if (stare.length) {
    console.log(`Kopije starije od ${DANA} dana (obriši ih: npm run backup -- --obrisi-stare):\n  ${stare.join('\n  ')}`);
  }
} finally {
  await baza.zatvori();
}
