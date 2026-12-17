// 10.12.2026 – verzija 1 API-ja. Za sada samo opis servisa; nalozi (faza 2) i rezultati testova (faza 3) dolaze ovde.
// Kasnije promene koje bi pokvarile postojeće sajtove idu na /v2, a /v1 nastavlja da radi.
import { Router } from 'express';
// 10.12.2026 – faza 2: nalozi i admin
import { nalog } from './nalog.js';
import { admin } from './admin.js';
// 10.12.2026 – faza 3: rezultati testova
import { rezultati } from './rezultati.js';
// 16.12.2026 – odeljenja i testiranja sa zajedničkom šifrom
import { odeljenja } from './odeljenja.js';
// 16.12.2026 – podešavanja sajta (ko vidi odgovore za nastavnike)
import { podesavanja as podesavanjaSajta } from './podesavanja.js';
import { traziBazu, ucitajKorisnika, proveriPoreklo } from '../zastita.js';
// 17.12.2026 – nalozi nastavnika: /admin/nastavnici, /admin/skole, /admin/moj-pregled …
import { nastavnici } from './nastavnici.js';
import { proveriNastavnika } from '../nastavnici.js';

export function v1({ baza, podesavanja }) {
  const r = Router();

  // izmene samo sa dozvoljenih sajtova i samo kao JSON (zaštita od CSRF)
  r.use(proveriPoreklo(podesavanja));

  r.get('/', (req, res) => {
    res.json({
      servis: 'api.svetprogramiranja.com',
      verzija_api: 1,
      verzija_koda: podesavanja.verzija,
      sajtovi: ['svetprogramiranja.com', 'simulacije.svetprogramiranja.com', 'tehnikavozila.com']
    });
  });

  // 10.12.2026 – rute za koje treba baza; korisnik se učitava iz kolačića sesije
  r.use('/nalog', traziBazu(baza), ucitajKorisnika(baza), nalog({ baza, podesavanja }));
  // 16.12.2026 – /admin/odeljenja i /admin/testiranja su u routes/odeljenja.js, zajedno sa javnim ulaskom u testiranje
  const o = odeljenja({ baza, podesavanja });
  r.use('/testiranja', traziBazu(baza), ucitajKorisnika(baza), o.javno);
  const p = podesavanjaSajta({ baza });
  r.use('/podesavanja', traziBazu(baza), ucitajKorisnika(baza), p.javno);
  // 17.12.2026 – proveriNastavnika: nastavnik samo sa aktivnim nalogom i samo na svom sajtu; nastavnici() pre admin() (admin() traži ulogu za sve)
  r.use('/admin', traziBazu(baza), ucitajKorisnika(baza), proveriNastavnika, o.admin, p.admin, nastavnici({ baza, podesavanja }), admin({ baza, podesavanja }));
  r.use('/rezultati', traziBazu(baza), ucitajKorisnika(baza), rezultati({ baza, podesavanja }));

  return r;
}
