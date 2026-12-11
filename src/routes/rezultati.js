// 10.12.2026 – faza 3: čuvanje rezultata testa za prijavljenog korisnika.
// POST /v1/rezultati – sajt (public/js/testOblast.js) šalje rezultat kada učenik završi test.
// Test se sam upisuje u katalog (tabela testovi) po oznaci i verziji; procenat i ocenu računa servis.
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { traziPrijavu } from '../zastita.js';

const lose = (res, greska, poruka) => res.status(400).json({ greska, poruka });

const OZNAKA = /^[a-z0-9_]{3,80}$/;
// 11.12.2026 – sajt testa je kratka oznaka (migracija 004); ranije: SAJTOVI = domeni iz tela zahteva
// const SAJTOVI = new Set(['svetprogramiranja.com', 'simulacije.svetprogramiranja.com', 'tehnikavozila.com']);
export const SAJTOVI = ['svetprogramiranja', 'tehnikavozila', 'simulacije'];

// 11.12.2026 – sajt se izvodi iz zaglavlja Origin (pregledač ga postavlja sam, stranica ne može da ga promeni).
// Telo zahteva (polje sajt) uzima se u obzir samo kada Origin nije jedan od pravih sajtova (lokalna proba,
// zahtev bez pregledača); prima i kratku oznaku i stari oblik domena ('svetprogramiranja.com').
const SAJT_ZA_POREKLO = {
  'https://svetprogramiranja.com': 'svetprogramiranja',
  'https://www.svetprogramiranja.com': 'svetprogramiranja',
  'https://simulacije.svetprogramiranja.com': 'simulacije',
  'https://tehnikavozila.com': 'tehnikavozila',
  'https://www.tehnikavozila.com': 'tehnikavozila'
};
export function odrediSajt(poreklo, izTela) {
  if (poreklo && SAJT_ZA_POREKLO[poreklo]) return SAJT_ZA_POREKLO[poreklo];
  const t = typeof izTela === 'string' ? izTela.trim().toLowerCase().replace(/^www\./, '') : '';
  const kratko = t === 'simulacije.svetprogramiranja.com' ? 'simulacije' : t.replace(/\.com$/, '');
  return SAJTOVI.includes(kratko) ? kratko : 'svetprogramiranja';
}
export const PODRAZUMEVANA_SKALA = [50, 65, 80, 90];   // isto kao data-skala u testOblast.js

// skala: najmanji procenat za ocene 2, 3, 4 i 5 (rastući brojevi 1–100)
export function procitajSkalu(vrednost) {
  const s = Array.isArray(vrednost) ? vrednost.map(Number) : PODRAZUMEVANA_SKALA;
  const ispravna = s.length === 4 && s.every((x, i) => Number.isInteger(x) && x > 0 && x <= 100 && (i === 0 || x > s[i - 1]));
  return ispravna ? s : PODRAZUMEVANA_SKALA;
}

// ocena kao na sajtu: procenat zaokružen na ceo broj, pa poređenje sa skalom
export function izracunajOcenu(procenat, skala) {
  const p = Math.round(procenat);
  let ocena = 1;
  skala.forEach((granica, k) => { if (p >= granica) ocena = k + 2; });
  return ocena;
}

const broj = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : NaN);

export function rezultati({ baza }) {
  const r = Router();

  // najviše 30 sačuvanih rezultata u 10 minuta po korisniku (ključ je nalog, ne adresa – ceo razred deli adresu škole)
  const ogranicenje = rateLimit({
    windowMs: 10 * 60 * 1000,
    limit: 30,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: (req) => `korisnik:${req.korisnik.id}`,
    message: { greska: 'previse_rezultata', poruka: 'Previše sačuvanih rezultata. Pokušaj kasnije.' }
  });

  r.post('/', traziPrijavu, ogranicenje, async (req, res, dalje) => {
    try {
      const b = req.body || {};
      if (typeof b.test !== 'string' || !OZNAKA.test(b.test)) return lose(res, 'los_test', 'Neispravna oznaka testa.');
      const verzija = Number.isInteger(b.verzija) && b.verzija >= 1 && b.verzija <= 1000 ? b.verzija : 1;
      const jezik = b.jezik === 'en' ? 'en' : 'sr';
      const sajt = odrediSajt(req.headers.origin, b.sajt);   // 11.12.2026 – ranije: iz tela zahteva (b.sajt)
      const naslov = typeof b.naslov === 'string' && b.naslov.trim() ? b.naslov.trim().slice(0, 200) : b.test;
      // 11.12.2026 – oblast testa i nazivi tema (za admin pregled po temama); oba nisu obavezna
      const oblast = typeof b.oblast === 'string' && b.oblast.trim() ? b.oblast.trim().slice(0, 80) : null;
      let teme = null;
      if (b.teme && typeof b.teme === 'object' && !Array.isArray(b.teme)) {
        const parovi = Object.entries(b.teme)
          .filter(([k, v]) => typeof k === 'string' && k && typeof v === 'string' && v.trim())
          .slice(0, 50)
          .map(([k, v]) => [k.slice(0, 60), v.trim().slice(0, 80)]);
        if (parovi.length) teme = JSON.stringify(Object.fromEntries(parovi));
      }
      const odgovori = Array.isArray(b.odgovori) ? b.odgovori : [];
      if (!odgovori.length || odgovori.length > 200) return lose(res, 'losi_odgovori', 'Nema odgovora ili ih je previše.');

      // svaki odgovor: redni broj pitanja (bez ponavljanja), tema, tačno/netačno, poeni
      const vidjeno = new Set();
      const redovi = [];
      for (const o of odgovori) {
        const pitanje = o && Number.isInteger(o.pitanje) ? o.pitanje : 0;
        const poeniO = broj(o?.poeni);
        if (pitanje < 1 || pitanje > 200 || vidjeno.has(pitanje) || typeof o.tacno !== 'boolean' || !(poeniO >= 0 && poeniO <= 100)) {
          return lose(res, 'losi_odgovori', 'Neispravan odgovor u rezultatu.');
        }
        vidjeno.add(pitanje);
        redovi.push({ pitanje, tema: typeof o.tema === 'string' ? o.tema.slice(0, 60) : null, tacno: o.tacno, poeni: poeniO });
      }

      const maxPoeni = broj(b.max_poeni);
      if (!(maxPoeni > 0 && maxPoeni <= 10000)) return lose(res, 'losi_poeni', 'Neispravan broj poena.');
      // osvojeni poeni se računaju iz odgovora (ne veruje se zbiru koji pošalje pregledač)
      const poeni = redovi.reduce((s, o) => s + (o.tacno ? o.poeni : 0), 0);
      if (poeni > maxPoeni) return lose(res, 'losi_poeni', 'Osvojeno je više poena od najvećeg broja.');
      const procenat = Math.round((poeni / maxPoeni) * 10000) / 100;
      const skala = procitajSkalu(b.skala);
      const ocena = izracunajOcenu(procenat, skala);
      const trajanje = Number.isInteger(b.trajanje_s) && b.trajanje_s >= 0 && b.trajanje_s <= 7 * 24 * 3600 ? b.trajanje_s : null;

      const sacuvano = await baza.uTransakciji(async (q) => {
        const { rows: [t] } = await q(
          // 11.12.2026 – i oblast i nazivi tema (migracija 005); postojeća vrednost ostaje ako nova nije poslata
          `INSERT INTO testovi (oznaka, verzija, sajt, jezik, naslov, broj_pitanja, oblast, teme)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)
           ON CONFLICT (sajt, oznaka, verzija) DO UPDATE SET naslov = EXCLUDED.naslov, broj_pitanja = EXCLUDED.broj_pitanja,
             oblast = coalesce(EXCLUDED.oblast, testovi.oblast), teme = coalesce(EXCLUDED.teme, testovi.teme)
           RETURNING id`,
          [b.test, verzija, sajt, jezik, naslov, redovi.length, oblast, teme]
        );
        const { rows: [p] } = await q(
          `INSERT INTO pokusaji (korisnik_id, test_id, trajanje_s, poeni, max_poeni, procenat, ocena, skala)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id, zavrseno`,
          [req.korisnik.id, t.id, trajanje, poeni, maxPoeni, procenat, ocena, skala.join(',')]
        );
        for (const o of redovi) {
          await q('INSERT INTO odgovori (pokusaj_id, pitanje, tema, tacno, poeni) VALUES ($1, $2, $3, $4, $5)',
            [p.id, o.pitanje, o.tema, o.tacno, o.poeni]);
        }
        return p;
      });

      // 11.12.2026 – u odgovoru i sajt (ON CONFLICT iznad: 11.12.2026 – jedinstveno po sajtu, oznaci i verziji)
      res.status(201).json({ pokusaj: { id: sacuvano.id, zavrseno: sacuvano.zavrseno, sajt, poeni, max_poeni: maxPoeni, procenat, ocena } });
    } catch (g) { dalje(g); }
  });

  return r;
}
