// 10.12.2026 – rezervna kopija baze na tvom računaru (jednom nedeljno, dok je baza na besplatnom planu).
// Pokretanje (cmd):  cd /d C:\websites\api  i  npm run backup
// Treba DATABASE_URL u fajlu .env (Neon → Connect, direktna veza). Kopija ide u folder backup\ (NIKAD na GitHub – u .gitignore je).
// Politika privatnosti obećava da obrisani podaci nestaju iz kopija za najviše 30 dana:
// 12.12.2026 – kopije starije od 30 dana brišu se SAME pri svakom pokretanju, i kada kopija ne uspe
// (npr. nema interneta). Ranije: samo uz --obrisi-stare (taj dodatak i dalje radi, ništa ne menja).
// Samo za probu: --sacuvaj-stare (stare kopije samo nabroji, ne briše).
// Automatsko pokretanje jednom nedeljno: scripts\backup_zakazano.bat (Windows Zakazani zadaci, vidi docs/postavljanje.md).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { napraviBazu } from '../src/baza.js';

const KOREN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FOLDER = path.join(KOREN, 'backup');
// 15.12.2026 – dodato sadrzaji (pitanja i odgovori učenika, migracija 006); ranije bez te tabele
const TABELE = ['schema_migrations', 'korisnici', 'testovi', 'pokusaji', 'odgovori', 'sadrzaji', 'grupe', 'clanstva',
  'testiranja', 'ulasci', 'podesavanja'];   // 16.12.2026 – odeljenja i testiranja (migracija 007); sesije se ne čuvaju
const DANA = 30;

// 12.12.2026 – brisanje kopija starijih od 30 dana (po datumu izmene fajla)
function obrisiStare() {
  if (!fs.existsSync(FOLDER)) return;
  const granica = Date.now() - DANA * 24 * 3600 * 1000;
  const stare = fs.readdirSync(FOLDER).filter((f) => /^baza_.*\.json$/.test(f) && fs.statSync(path.join(FOLDER, f)).mtimeMs < granica);
  if (!stare.length) return;
  if (process.argv.includes('--sacuvaj-stare')) {
    console.log(`Kopije starije od ${DANA} dana (nisu obrisane zbog --sacuvaj-stare):\n  ${stare.join('\n  ')}`);
    return;
  }
  for (const f of stare) fs.unlinkSync(path.join(FOLDER, f));
  console.log(`Obrisane kopije starije od ${DANA} dana: ${stare.length}`);
}

console.log(`--- ${new Date().toLocaleString('sr-Latn-RS')} ---`);
if (!process.env.DATABASE_URL) {
  console.error('Nema DATABASE_URL. Upiši ga u C:\\websites\\api\\.env (vidi .env.example).');
  obrisiStare();   // 12.12.2026 – stare kopije se brišu i kada nove nema
  process.exit(1);
}

const baza = napraviBazu(process.env.DATABASE_URL);
try {
  const kopija = { napravljena: new Date().toISOString(), tabele: {} };
  for (const t of TABELE) {
    // 15.12.2026 – kopija pre objave nove verzije: tabela iz nove migracije još ne postoji, pa se preskače
    const { rows: [ima] } = await baza.query('SELECT to_regclass($1) IS NOT NULL AS postoji', [t]);
    if (!ima.postoji) { console.log(`${t}: još ne postoji, preskočeno`); continue; }
    const { rows } = await baza.query(`SELECT * FROM ${t}`);
    kopija.tabele[t] = rows;
    console.log(`${t}: ${rows.length}`);
  }
  fs.mkdirSync(FOLDER, { recursive: true });
  const ime = `baza_${kopija.napravljena.slice(0, 16).replace(/[:T]/g, '-')}.json`;
  fs.writeFileSync(path.join(FOLDER, ime), JSON.stringify(kopija));
  console.log(`Sačuvano: backup\\${ime}`);

} catch (g) {
  // 12.12.2026 – bez lozinke i adrese baze u poruci
  console.error(`Kopija NIJE napravljena: ${g.code || g.message}`);
  process.exitCode = 1;
} finally {
  await baza.zatvori();
  obrisiStare();   // 12.12.2026 – uvek (ranije samo posle uspešne kopije i uz --obrisi-stare)
}
