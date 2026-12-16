// 16.12.2026 – podešavanja sajta (migracija 008; strategija, odeljak 10.k).
// Za sada jedno: ko na stranama lekcija i kontrolnih vidi dugme „Prikaži odgovore“ (odgovori za nastavnike).
//   admin – samo administrator (podrazumevano); sifra – svi vide dugme, a odgovori traže šifru nastavnika; svi – svi, bez šifre.
// Učenik u testiranju (zajednička šifra) dugme ne vidi nikad, kako god da je podešeno.
// GET /v1/podesavanja je javno i kaže samo da li ovaj posetilac vidi dugme; izmena je u /v1/admin/podesavanja.
import { Router } from 'express';
import { traziUlogu } from '../zastita.js';
import { odrediSajt } from './rezultati.js';

export const ODGOVORI = ['admin', 'sifra', 'svi'];
// uloge koje odgovore vide uvek i bez šifre; kada nastavnici dobiju naloge, ovde se dodaje 'nastavnik'
const ULOGE_SA_ODGOVORIMA = ['admin'];
const PAMCENJE = 60 * 1000;   // javna ruta se zove sa lekcija, pa se vrednost pamti da se baza ne bi budila za svaku posetu

export function podesavanja({ baza }) {
  const zapamceno = new Map();   // sajt → { vreme, odgovori }

  async function ucitaj(sajt) {
    const z = zapamceno.get(sajt);
    if (z && Date.now() - z.vreme < PAMCENJE) return z.odgovori;
    const { rows: [red] } = await baza.query("SELECT vrednost FROM podesavanja WHERE sajt = $1 AND kljuc = 'odgovori'", [sajt]);
    const odgovori = ODGOVORI.includes(red?.vrednost) ? red.vrednost : 'admin';
    zapamceno.set(sajt, { vreme: Date.now(), odgovori });
    return odgovori;
  }

  const javno = Router();
  javno.get('/', async (req, res, dalje) => {
    try {
      let odgovori = { dugme: false, sifra: false };
      if (!req.korisnik?.testiranje) {
        if (ULOGE_SA_ODGOVORIMA.includes(req.korisnik?.uloga)) odgovori = { dugme: true, sifra: false };
        else {
          const izbor = await ucitaj(odrediSajt(req.headers.origin, req.query.sajt));
          odgovori = { dugme: izbor !== 'admin', sifra: izbor === 'sifra' };
        }
      }
      res.set('Cache-Control', 'no-store').json({ odgovori });
    } catch (g) { dalje(g); }
  });

  const admin = Router();
  admin.use('/podesavanja', traziUlogu('admin'));
  admin.get('/podesavanja', async (req, res, dalje) => {
    try {
      res.json({ odgovori: await ucitaj(odrediSajt(req.headers.origin, req.query.sajt)) });
    } catch (g) { dalje(g); }
  });
  admin.post('/podesavanja', async (req, res, dalje) => {
    try {
      const izbor = req.body?.odgovori;
      if (!ODGOVORI.includes(izbor)) return res.status(400).json({ greska: 'los_izbor', poruka: 'Izaberi ko vidi odgovore.' });
      const sajt = odrediSajt(req.headers.origin, req.body.sajt);
      await baza.query(
        `INSERT INTO podesavanja (sajt, kljuc, vrednost) VALUES ($1, 'odgovori', $2)
         ON CONFLICT (sajt, kljuc) DO UPDATE SET vrednost = EXCLUDED.vrednost, izmenjeno = now()`, [sajt, izbor]);
      zapamceno.delete(sajt);
      res.json({ odgovori: izbor });
    } catch (g) { dalje(g); }
  });

  return { javno, admin };
}
