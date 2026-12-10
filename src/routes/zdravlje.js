// 10.12.2026 – provera rada servisa.
//   /health     – servis radi (Render po njoj zna da je servis živ; „probudi servis“ pre časa)
//   /health/db  – servis radi i baza odgovara
import { Router } from 'express';

export function zdravlje({ baza, podesavanja }) {
  const r = Router();

  r.get('/health', (req, res) => {
    res.json({ status: 'ok', verzija: podesavanja.verzija });
  });

  r.get('/health/db', async (req, res) => {
    if (!baza) return res.status(503).json({ status: 'bez_baze', poruka: 'DATABASE_URL nije podešen.' });
    try {
      const { rows } = await baza.query('SELECT COUNT(*)::int AS broj FROM schema_migrations');
      res.json({ status: 'ok', migracija: rows[0].broj });
    } catch {
      res.status(503).json({ status: 'greska_baze', poruka: 'Baza ne odgovara.' });
    }
  });

  return r;
}
