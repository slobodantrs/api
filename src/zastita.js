// 10.12.2026 – zajednička zaštita ruta: ko je prijavljen, ko sme šta, i da izmene dolaze samo sa tvojih sajtova.
import { procitajKolacic, korisnikZaToken } from './sesije.js';

// bez baze (npr. pogrešan DATABASE_URL) rute sa nalozima odgovaraju 503 umesto da padnu
export function traziBazu(baza) {
  return (req, res, dalje) => {
    if (!baza) return res.status(503).json({ greska: 'bez_baze', poruka: 'Baza trenutno nije dostupna.' });
    dalje();
  };
}

// učitava korisnika iz kolačića (ako ga ima) u req.korisnik
export function ucitajKorisnika(baza) {
  return async (req, res, dalje) => {
    try {
      req.token = procitajKolacic(req);
      req.korisnik = req.token ? await korisnikZaToken(baza, req.token) : null;
      dalje();
    } catch (g) {
      dalje(g);
    }
  };
}

// 16.12.2026 – sesija testiranja (ulazak sa zajedničkom šifrom) ovde NE prolazi: pod tuđim brojem bi se videle tuđe ocene
export function traziPrijavu(req, res, dalje) {
  if (!req.korisnik) return res.status(401).json({ greska: 'nije_prijavljen', poruka: 'Prvo se prijavi.' });
  if (req.korisnik.testiranje) return res.status(403).json({ greska: 'samo_testiranje', poruka: 'Za vreme testiranja možeš samo da radiš izabrani test.' });
  dalje();
}

// 16.12.2026 – jedino za rutu kojom se predaje test
export function traziPrijavuIliTestiranje(req, res, dalje) {
  if (!req.korisnik) return res.status(401).json({ greska: 'nije_prijavljen', poruka: 'Prvo se prijavi.' });
  dalje();
}

// 16.12.2026 – nalog koji je dodelio nastavnik: lozinku i brisanje vodi nastavnik
export function samoLicniNalog(req, res, dalje) {
  if (req.korisnik?.dodeljen) return res.status(403).json({ greska: 'dodeljen_nalog', poruka: 'Ovaj nalog vodi tvoj nastavnik. Za promenu ili brisanje obrati se nastavniku.' });
  dalje();
}

export function traziUlogu(...uloge) {
  return (req, res, dalje) => {
    if (!req.korisnik) return res.status(401).json({ greska: 'nije_prijavljen', poruka: 'Prvo se prijavi.' });
    if (req.korisnik.testiranje || !uloge.includes(req.korisnik.uloga)) return res.status(403).json({ greska: 'zabranjeno', poruka: 'Nemaš pravo na ovo.' });
    dalje();
  };
}

// zaštita od CSRF: izmene (POST, PUT, PATCH, DELETE) iz pregledača primaju se samo sa dozvoljenih sajtova.
// Uz to: kolačić je SameSite=Lax, a telo mora biti JSON (obična HTML forma sa tuđeg sajta ne može da ga pošalje).
export function proveriPoreklo(podesavanja) {
  const dozvoljeni = new Set(podesavanja.dozvoljeniDomeni);
  return (req, res, dalje) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return dalje();
    const poreklo = req.headers.origin;
    if (poreklo && !dozvoljeni.has(poreklo)) {
      return res.status(403).json({ greska: 'zabranjeno_poreklo', poruka: 'Zahtev nije sa dozvoljenog sajta.' });
    }
    if (req.headers['content-length'] && req.headers['content-length'] !== '0' && !req.is('application/json')) {
      return res.status(415).json({ greska: 'samo_json', poruka: 'Telo zahteva mora biti JSON.' });
    }
    dalje();
  };
}
