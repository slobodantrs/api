// 10.12.2026 – faza 3: čuvanje rezultata testa za prijavljenog korisnika.
// POST /v1/rezultati – sajt (public/js/testOblast.js) šalje rezultat kada učenik završi test.
// Test se sam upisuje u katalog (tabela testovi) po oznaci i verziji; procenat i ocenu računa servis.
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { traziPrijavu, traziPrijavuIliTestiranje } from '../zastita.js';
// 15.12.2026 – snimak odgovora, slanje nastavniku i pregled sopstvenog testa (migracija 006):
// GET /v1/rezultati/:id (samo svoj), POST /v1/rezultati/:id/posalji; POST / prima i predmet, smer, kljuc, sadrzaj, odgovori[].ceka
import {
  GRANICE, KOLONE_STANJA, UPIT_ODGOVORA, deoZaVise, oznakaPokusaja, procitajSadrzaj, saOznakom, tekst, ucitajSnimak,
  bezOdgovora   // 17.12.2026
} from '../sadrzaj.js';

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

// 15.12.2026 – oznaka jedne izrade (pravi je pregledač)
const KLJUC = /^[A-Za-z0-9-]{8,64}$/;

// 15.12.2026 – upis snimka; za stare neposlate testove tekst odgovora se briše (ostaju poeni), da baza ne raste bez kraja
async function upisiSnimak(q, korisnikId, pokusajId, pitanja) {
  await q('INSERT INTO sadrzaji (pokusaj_id, pitanja) VALUES ($1, $2::jsonb) ON CONFLICT (pokusaj_id) DO NOTHING',
    [pokusajId, JSON.stringify(pitanja)]);
  await q(
    `DELETE FROM sadrzaji WHERE pokusaj_id IN (
       SELECT p.id FROM pokusaji p JOIN sadrzaji s ON s.pokusaj_id = p.id
        WHERE p.korisnik_id = $1 AND p.poslato IS NULL AND p.ocenjeno IS NULL
        ORDER BY p.id DESC OFFSET ${GRANICE.neposlatih})`,
    [korisnikId]
  );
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

  // 16.12.2026 – i učenik u testiranju: samo test iz tog testiranja, jednom; test je odmah i poslat nastavniku
  r.post('/', traziPrijavuIliTestiranje, ogranicenje, async (req, res, dalje) => {
    try {
      const b = req.body || {};
      if (typeof b.test !== 'string' || !OZNAKA.test(b.test)) return lose(res, 'los_test', 'Neispravna oznaka testa.');
      const verzija = Number.isInteger(b.verzija) && b.verzija >= 1 && b.verzija <= 1000 ? b.verzija : 1;
      const jezik = b.jezik === 'en' ? 'en' : 'sr';
      const sajt = odrediSajt(req.headers.origin, b.sajt);   // 11.12.2026 – ranije: iz tela zahteva (b.sajt)
      const testiranje = req.korisnik.testiranje;
      if (testiranje && (testiranje.test !== b.test || testiranje.sajt !== sajt)) {
        return res.status(403).json({ greska: 'drugi_test', poruka: `Prijavljen/a si samo za test „${testiranje.naslov}“.` });
      }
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
      // 15.12.2026 – predmet i smer testa (nisu obavezni) i oznaka izrade
      const predmet = tekst(b.predmet, 100) || null;
      const smer = tekst(b.smer, 100) || null;
      const kljuc = typeof b.kljuc === 'string' && KLJUC.test(b.kljuc) ? b.kljuc : null;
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
        // 15.12.2026 – ceka: opisni odgovor koji učenik nije procenio (računa se kao 0 dok ga nastavnik ne oceni)
        const ceka = o.ceka === true;
        redovi.push({ pitanje, tema: typeof o.tema === 'string' ? o.tema.slice(0, 60) : null, tacno: o.tacno && !ceka, poeni: poeniO, ceka });
      }

      // 15.12.2026 – snimak se čuva samo uz pristanak učenika; bez njega (ili kad je prevelik) čuva se rezultat kao i do sada
      const snimak = b.sadrzaj === undefined ? { razlog: 'nema' } : procitajSadrzaj(b.sadrzaj, vidjeno);
      const saglasan = testiranje ? testiranje.saglasan_odgovori : !!req.korisnik.saglasan_odgovori;
      // 17.12.2026 – u testiranju odeljenja bez dozvole čuvaju se pitanja bez odgovora učenika (nastavnik vidi šta ocenjuje)
      const pitanja = saglasan ? snimak.pitanja : testiranje && snimak.pitanja ? bezOdgovora(snimak.pitanja) : null;

      // 16.12.2026 – delimično bodovanje „više tačnih“, samo ako ga je nastavnik izabrao za ovo testiranje. Računa se iz snimka
      // (i kada se snimak ne čuva); ako snimka nema, uzima se deo koji je izračunao sajt. Ostala pitanja: tačno ili netačno.
      if (testiranje?.vise_nacin === 'delimicno') {
        const snimljena = new Map((snimak.pitanja || []).map((p) => [p.pitanje, p]));
        const naDve = (v) => Math.round(v * 100) / 100;
        for (const [i, o] of redovi.entries()) {
          const p = snimljena.get(o.pitanje);
          const sSajta = broj(odgovori[i].osvojeno);
          if (p ? p.tip !== 'vise' : !(sSajta >= 0 && sSajta <= o.poeni)) continue;
          o.osvojeno = naDve(p ? deoZaVise(p.izabrano, p.tacno, testiranje.vise_kazna) * o.poeni : sSajta);
          o.tacno = o.osvojeno === o.poeni;
        }
      }

      const maxPoeni = broj(b.max_poeni);
      if (!(maxPoeni > 0 && maxPoeni <= 10000)) return lose(res, 'losi_poeni', 'Neispravan broj poena.');
      // osvojeni poeni se računaju iz odgovora (ne veruje se zbiru koji pošalje pregledač)
      const poeni = Math.round(redovi.reduce((s, o) => s + (o.osvojeno ?? (o.tacno ? o.poeni : 0)), 0) * 100) / 100;   // 16.12.2026 – i delovi boda
      if (poeni > maxPoeni) return lose(res, 'losi_poeni', 'Osvojeno je više poena od najvećeg broja.');
      const procenat = Math.round((poeni / maxPoeni) * 10000) / 100;
      const skala = procitajSkalu(b.skala);
      const ocena = izracunajOcenu(procenat, skala);
      const trajanje = Number.isInteger(b.trajanje_s) && b.trajanje_s >= 0 && b.trajanje_s <= 7 * 24 * 3600 ? b.trajanje_s : null;

      const sacuvano = await baza.uTransakciji(async (q) => {
        // 16.12.2026 – red ulaska je zaključan do kraja: dva istovremena zahteva ne mogu oba da predaju test
        let ulazak = null;
        if (testiranje) {
          const { rows: [u] } = await q('SELECT pokusaj_id, usao FROM ulasci WHERE testiranje_id = $1 AND korisnik_id = $2 FOR UPDATE', [testiranje.id, req.korisnik.id]);
          if (!u) return { greska: 401 };   // nastavnik je u međuvremenu oslobodio broj
          ulazak = u;
        }
        // 15.12.2026 – ista izrada poslata ponovo (prekid veze, pristanak dat posle čuvanja): vraća se postojeći zapis.
        // Dopunjava se samo snimak koji nedostaje, i to dok test nije poslat ni ocenjen; poeni se ne menjaju.
        if (kljuc) {
          await q('SELECT id FROM korisnici WHERE id = $1 FOR UPDATE', [req.korisnik.id]);   // dva istovremena zahteva idu jedan za drugim
          const { rows: [vec] } = await q(
            `SELECT p.id, p.zavrseno, p.poeni, p.max_poeni, p.procenat, p.ocena, p.poslato, p.ocenjeno, t.sajt,
                    EXISTS (SELECT 1 FROM sadrzaji s WHERE s.pokusaj_id = p.id) AS ima
               FROM pokusaji p JOIN testovi t ON t.id = p.test_id WHERE p.korisnik_id = $1 AND p.kljuc = $2`,
            [req.korisnik.id, kljuc]
          );
          if (vec) {
            const dopuni = pitanja && !vec.ima && !vec.poslato && !vec.ocenjeno;
            if (dopuni) await upisiSnimak(q, req.korisnik.id, vec.id, pitanja);
            if (testiranje && String(ulazak.pokusaj_id) !== String(vec.id)) return { greska: 409 };   // 16.12.2026 – isti test iz ranijeg ulaska
            return { ...vec, postoji: true, snimak: vec.ima || !!dopuni };
          }
        }
        if (ulazak?.pokusaj_id) return { greska: 409 };   // 16.12.2026 – test je već predat
        const { rows: [t] } = await q(
          // 11.12.2026 – i oblast i nazivi tema (migracija 005); postojeća vrednost ostaje ako nova nije poslata
          `INSERT INTO testovi (oznaka, verzija, sajt, jezik, naslov, broj_pitanja, oblast, teme, predmet, smer)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10)
           ON CONFLICT (sajt, oznaka, verzija) DO UPDATE SET naslov = EXCLUDED.naslov, broj_pitanja = EXCLUDED.broj_pitanja,
             oblast = coalesce(EXCLUDED.oblast, testovi.oblast), teme = coalesce(EXCLUDED.teme, testovi.teme),
             predmet = coalesce(EXCLUDED.predmet, testovi.predmet), smer = coalesce(EXCLUDED.smer, testovi.smer)
           RETURNING id`,
          [b.test, verzija, sajt, jezik, naslov, redovi.length, oblast, teme, predmet, smer]
        );
        const { rows: [p] } = await q(
          `INSERT INTO pokusaji (korisnik_id, test_id, trajanje_s, poeni, max_poeni, procenat, ocena, skala, kljuc)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id, zavrseno`,
          [req.korisnik.id, t.id, trajanje, poeni, maxPoeni, procenat, ocena, skala.join(','), kljuc]
        );
        if (testiranje) {   // 16.12.2026
          await q('UPDATE pokusaji SET testiranje_id = $2, poslato = now(), smer = $3, zapoceto = $4 WHERE id = $1', [p.id, testiranje.id, testiranje.smer, ulazak.usao]);
          await q('UPDATE ulasci SET pokusaj_id = $3 WHERE testiranje_id = $1 AND korisnik_id = $2', [testiranje.id, req.korisnik.id, p.id]);
        }
        for (const o of redovi) {
          await q('INSERT INTO odgovori (pokusaj_id, pitanje, tema, tacno, poeni, ceka, osvojeno) VALUES ($1, $2, $3, $4, $5, $6, $7)',
            [p.id, o.pitanje, o.tema, o.tacno, o.poeni, o.ceka, o.osvojeno ?? null]);
        }
        if (pitanja) await upisiSnimak(q, req.korisnik.id, p.id, pitanja);   // 15.12.2026
        return { ...p, sajt, poeni, max_poeni: maxPoeni, procenat, ocena, snimak: !!pitanja && !!saglasan };   // 17.12.2026 – „odgovori sačuvani“ samo uz dozvolu
      });

      if (sacuvano.greska === 401) return res.status(401).json({ greska: 'nije_prijavljen', poruka: 'Nastavnik je oslobodio tvoj broj. Uđi ponovo u testiranje.' });
      if (sacuvano.greska === 409) return res.status(409).json({ greska: 'vec_predato', poruka: 'Test pod ovim brojem je već predat.' });
      // 11.12.2026 – u odgovoru i sajt (ON CONFLICT iznad: 11.12.2026 – jedinstveno po sajtu, oznaci i verziji)
// 15.12.2026 – i oznaka (TV-000123), da li je snimak sačuvan i da li treba pristanak; ranije: { id, zavrseno, sajt, poeni, max_poeni, procenat, ocena }
      res.status(sacuvano.postoji ? 200 : 201).json({
        pokusaj: {
          id: sacuvano.id, broj: oznakaPokusaja(sacuvano.sajt, sacuvano.id), zavrseno: sacuvano.zavrseno, sajt: sacuvano.sajt,
          poeni: Number(sacuvano.poeni), max_poeni: Number(sacuvano.max_poeni), procenat: Number(sacuvano.procenat), ocena: sacuvano.ocena
        },
        odgovori_sacuvani: sacuvano.snimak,
        treba_saglasnost: !!snimak.pitanja && !saglasan && !testiranje,
        ...(testiranje ? { predato: true } : {})   // 16.12.2026
      });
    } catch (g) { dalje(g); }
  });

  // 15.12.2026 – pokušaj prijavljenog korisnika; tuđi i nepostojeći daju isti odgovor (404), da se ne otkriva šta postoji
  async function mojPokusaj(req) {
    const id = /^[1-9]\d{0,14}$/.test(req.params.id) ? Number(req.params.id) : null;
    if (!id) return null;
    const { rows: [p] } = await baza.query(
      `SELECT p.id, t.sajt, t.oznaka AS test, t.naslov, p.zavrseno, p.trajanje_s, p.poeni, p.max_poeni, p.procenat, p.ocena, ${KOLONE_STANJA}
         FROM pokusaji p JOIN testovi t ON t.id = p.test_id
        WHERE p.id = $1 AND p.korisnik_id = $2`,
      [id, req.korisnik.id]
    );
    return p ? saOznakom(p) : null;
  }
  const nemaGa = (res) => res.status(404).json({ greska: 'ne_postoji', poruka: 'Test ne postoji.' });

  // učenik otvara svoj test: pitanja, svoji odgovori, ocena i komentar nastavnika
  r.get('/:id', traziPrijavu, async (req, res, dalje) => {
    try {
      const pokusaj = await mojPokusaj(req);
      if (!pokusaj) return nemaGa(res);
      const { rows: odgovori } = await baza.query(UPIT_ODGOVORA, [pokusaj.id]);
      res.json({ pokusaj, odgovori, sadrzaj: await ucitajSnimak(baza, pokusaj.id) });
    } catch (g) { dalje(g); }
  });

  // slanje nastavniku: jednom; ponovljen zahtev vraća isto stanje. Telo: { smer } samo za testove bez svog smera.
  const ogranicenjeSlanja = rateLimit({
    windowMs: 60 * 60 * 1000,
    limit: 40,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: (req) => `slanje:${req.korisnik.id}`,
    message: { greska: 'previse_slanja', poruka: 'Previše poslatih testova. Pokušaj kasnije.' }
  });
  r.post('/:id/posalji', traziPrijavu, ogranicenjeSlanja, async (req, res, dalje) => {
    try {
      const pre = await mojPokusaj(req);
      if (!pre) return nemaGa(res);
      if (pre.stanje === 'ocenjen') return res.status(409).json({ greska: 'vec_ocenjen', poruka: 'Test je već ocenjen.' });
      const smer = pre.smer_se_bira ? tekst(req.body?.smer, 100) || null : null;
      await baza.query(
        'UPDATE pokusaji SET poslato = now(), smer = $3 WHERE id = $1 AND korisnik_id = $2 AND poslato IS NULL AND ocenjeno IS NULL',
        [pre.id, req.korisnik.id, smer]
      );
      res.json({ pokusaj: await mojPokusaj(req) });
    } catch (g) { dalje(g); }
  });

  return r;
}
