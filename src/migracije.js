// 10.12.2026 – migracije baze: fajlovi migrations/NNN_opis.sql izvršavaju se redom, svaki tačno jednom.
// Izvršene se pamte u tabeli schema_migrations. Postojeća migracija se nikad ne menja – izmena ide u novi fajl.
import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const FOLDER = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'migrations');

export async function primeniMigracije(baza, { log = console, folder = FOLDER } = {}) {
  await baza.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
    naziv      text PRIMARY KEY,
    primenjena timestamptz NOT NULL DEFAULT now()
  )`);
  const { rows } = await baza.query('SELECT naziv FROM schema_migrations');
  const vec = new Set(rows.map(r => r.naziv));
  const fajlovi = (await readdir(folder)).filter(f => /^\d{3}_.+\.sql$/.test(f)).sort();
  const nove = [];
  for (const f of fajlovi) {
    if (vec.has(f)) continue;
    const sql = await readFile(path.join(folder, f), 'utf8');
    // cela migracija u jednoj transakciji: ili sve, ili ništa
    try {
      await baza.uTransakciji(async q => {
        await izvrsiSkript(q, sql);
        await q('INSERT INTO schema_migrations (naziv) VALUES ($1)', [f]);
      });
    } catch (e) {
      throw new Error(`Migracija ${f} nije uspela: ${e.message}`);
    }
    nove.push(f);
    log.info(`Primenjena migracija ${f}`);
  }
  return nove;
}

// više SQL naredbi u jednom fajlu (razdvojene sa „;“ na kraju reda); komentari „--“ se preskaču
async function izvrsiSkript(q, sql) {
  const bezKomentara = sql.split(/\r?\n/).filter(red => !red.trim().startsWith('--')).join('\n');
  for (const naredba of bezKomentara.split(/;\s*(?:\n|$)/)) {
    if (naredba.trim()) await q(naredba);
  }
}
