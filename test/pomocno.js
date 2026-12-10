// 10.12.2026 – pomoć za testove: prava PostgreSQL baza u memoriji (PGlite), bez instalacije Postgres-a.
import { PGlite } from '@electric-sql/pglite';
import { ucitajPodesavanja } from '../src/config.js';

export async function napraviTestBazu() {
  const db = new PGlite();
  return {
    query: (tekst, parametri) => db.query(tekst, parametri),
    // PGlite ima jednu vezu, pa je dovoljno BEGIN … COMMIT na istoj instanci
    async uTransakciji(posao) {
      return db.transaction(tx => posao((t, p) => tx.query(t, p)));
    },
    zatvori: () => db.close()
  };
}

export const tihLog = { info() {}, warn() {}, error() {} };

export function testPodesavanja(env = {}) {
  return ucitajPodesavanja({ NODE_ENV: 'production', ...env });
}
