// 10.12.2026 – veza sa PostgreSQL bazom (Neon). Ostatak koda koristi samo baza.query(tekst, parametri),
// pa automatski testovi mogu da umesto prave baze daju PGlite (Postgres u memoriji).
import pg from 'pg';

// 10.12.2026 – sslmode iz adrese (Neon daje sslmode=require) izbacujemo, jer SSL podešavamo ispod
// (rejectUnauthorized: true = puna provera sertifikata). Tako nema upozorenja biblioteke pg na Render-u.
export function bezSslModa(databaseUrl) {
  try {
    const u = new URL(databaseUrl);
    u.searchParams.delete('sslmode');
    return u.toString();
  } catch {
    return databaseUrl;
  }
}

export function napraviBazu(databaseUrl) {
  if (!databaseUrl) return null;
  const pool = new pg.Pool({
    connectionString: bezSslModa(databaseUrl),
    // Neon traži šifrovanu vezu; lokalni Postgres obično ne
    ssl: /localhost|127\.0\.0\.1/.test(databaseUrl) ? false : { rejectUnauthorized: true },
    max: 5,
    idleTimeoutMillis: 30000
  });
  return {
    query: (tekst, parametri) => pool.query(tekst, parametri),
    // više naredbi u jednoj transakciji – sve preko iste veze (pool bi ih inače mogao razdeliti na različite veze)
    async uTransakciji(posao) {
      const klijent = await pool.connect();
      try {
        await klijent.query('BEGIN');
        const rezultat = await posao((t, p) => klijent.query(t, p));
        await klijent.query('COMMIT');
        return rezultat;
      } catch (e) {
        await klijent.query('ROLLBACK').catch(() => {});
        throw e;
      } finally {
        klijent.release();
      }
    },
    zatvori: () => pool.end()
  };
}
