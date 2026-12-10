// 10.12.2026 – faza 2: admin rute (samo uloga admin).
// GET /korisnici, POST /korisnici/:id/lozinka (nova lozinka za učenika koji je zaboravio), DELETE /korisnici/:id
// Pregled „Ko je radio testove“ dolazi u fazi 3.
import { Router } from 'express';
import { hesirajLozinku } from '../lozinke.js';
import { proveriLozinkuPravila } from '../pravila.js';
import { obrisiSesijeKorisnika } from '../sesije.js';
import { traziUlogu } from '../zastita.js';

const lose = (res, status, greska, poruka) => res.status(status).json({ greska, poruka });

function idIzPutanje(req) {
  const id = Number(req.params.id);
  return Number.isInteger(id) && id > 0 ? id : null;
}

export function admin({ baza }) {
  const r = Router();
  r.use(traziUlogu('admin'));

  // spisak korisnika; ?trazi= deo nadimka
  r.get('/korisnici', async (req, res, dalje) => {
    try {
      const trazi = typeof req.query.trazi === 'string' ? req.query.trazi.trim().slice(0, 30) : '';
      const { rows } = await baza.query(
        `SELECT k.id, k.nadimak, k.uloga, k.kreiran, k.poslednja_prijava,
                (SELECT count(*)::int FROM pokusaji p WHERE p.korisnik_id = k.id) AS broj_pokusaja
           FROM korisnici k
          WHERE $1 = '' OR lower(k.nadimak) LIKE '%' || lower($1) || '%'
          ORDER BY k.kreiran DESC
          LIMIT 500`,
        [trazi]
      );
      res.json({ korisnici: rows });
    } catch (g) { dalje(g); }
  });

  // nova lozinka za korisnika (učenik nema e-adresu, pa lozinku vraća admin ili, kasnije, nastavnik)
  r.post('/korisnici/:id/lozinka', async (req, res, dalje) => {
    try {
      const id = idIzPutanje(req);
      if (!id) return lose(res, 400, 'los_id', 'Neispravan broj korisnika.');
      const { rows: [k] } = await baza.query('SELECT id, nadimak FROM korisnici WHERE id = $1', [id]);
      if (!k) return lose(res, 404, 'ne_postoji', 'Korisnik ne postoji.');
      const nova = req.body?.nova_lozinka;
      const g = proveriLozinkuPravila(nova, k.nadimak);
      if (g) return lose(res, 400, 'losa_lozinka', g);
      await baza.query('UPDATE korisnici SET lozinka_hes = $1 WHERE id = $2', [await hesirajLozinku(nova), id]);
      await obrisiSesijeKorisnika(baza, id);   // odjava sa svih uređaja
      res.json({ ok: true });
    } catch (g) { dalje(g); }
  });

  r.delete('/korisnici/:id', async (req, res, dalje) => {
    try {
      const id = idIzPutanje(req);
      if (!id) return lose(res, 400, 'los_id', 'Neispravan broj korisnika.');
      if (id === req.korisnik.id) return lose(res, 409, 'sopstveni_nalog', 'Svoj nalog briši preko „Moj nalog“.');
      const { rowCount } = await baza.query('DELETE FROM korisnici WHERE id = $1', [id]);
      if (!rowCount) return lose(res, 404, 'ne_postoji', 'Korisnik ne postoji.');
      res.json({ ok: true });
    } catch (g) { dalje(g); }
  });

  return r;
}
