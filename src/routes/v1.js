// 10.12.2026 – verzija 1 API-ja. Za sada samo opis servisa; nalozi (faza 2) i rezultati testova (faza 3) dolaze ovde.
// Kasnije promene koje bi pokvarile postojeće sajtove idu na /v2, a /v1 nastavlja da radi.
import { Router } from 'express';

export function v1({ podesavanja }) {
  const r = Router();

  r.get('/', (req, res) => {
    res.json({
      servis: 'api.svetprogramiranja.com',
      verzija_api: 1,
      verzija_koda: podesavanja.verzija,
      sajtovi: ['svetprogramiranja.com', 'simulacije.svetprogramiranja.com', 'tehnikavozila.com']
    });
  });

  return r;
}
