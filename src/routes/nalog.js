// 10.12.2026 – faza 2: nalozi bez e-adrese (nadimak + lozinka).
// POST /registracija, POST /prijava, POST /odjava, GET /ja, POST /lozinka, GET /moji-podaci, DELETE /
import { Router } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { hesirajLozinku, proveriLozinku, lazanaProvera } from '../lozinke.js';
import { proveriNadimak, proveriLozinkuPravila } from '../pravila.js';
import {
  napraviSesiju, obrisiSesiju, obrisiSesijeKorisnika, obrisiIsteklo, postaviKolacic, obrisiKolacic
} from '../sesije.js';
import { traziPrijavu, samoLicniNalog } from '../zastita.js';
// 15.12.2026 – pristanak na čuvanje teksta odgovora (POST /saglasnost) i novi podaci u /moji-podaci (migracija 006)
import { KOLONE_STANJA, saOznakom } from '../sadrzaj.js';
// 17.12.2026 – nalozi nastavnika: prijava samo na svom sajtu, aktivacija kodom za ulaz (POST /aktivacija)
import { odrediSajt } from './rezultati.js';
import { kontakt, srediKod, zabranaNastavnika } from '../nastavnici.js';

const NASTAVNIK_LOZINKA = 10;   // najmanje znakova u lozinci nastavnika (plan, odeljak 6)

const lose = (res, status, greska, poruka) => res.status(status).json({ greska, poruka });

export function nalog({ baza, podesavanja }) {
  const r = Router();

  // prijava: najviše 10 neuspešnih pokušaja za isti nadimak sa iste adrese u 15 minuta (pogađanje lozinke).
  // Ključ je adresa + nadimak, jer ceo razred na času izlazi na internet preko iste adrese škole.
  const ogranicenjePrijave = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: podesavanja.pokusajaPrijave,
    skipSuccessfulRequests: true,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: req => `${ipKeyGenerator(req.ip)}|${String(req.body?.nadimak || '').trim().toLowerCase()}`,
    message: { greska: 'previse_pokusaja', poruka: 'Previše pogrešnih pokušaja. Pokušaj ponovo za 15 minuta.' }
  });

  // registracija: najviše 60 novih naloga na sat sa iste adrese (dovoljno za dva razreda na času)
  const ogranicenjeRegistracije = rateLimit({
    windowMs: 60 * 60 * 1000,
    limit: podesavanja.registracijaNaSat,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { greska: 'previse_registracija', poruka: 'Previše novih naloga sa ove mreže. Pokušaj kasnije.' }
  });

  r.post('/registracija', ogranicenjeRegistracije, async (req, res, dalje) => {
    try {
      const { nadimak, lozinka, prihvatam, saglasan_odgovori } = req.body || {};
      const g1 = proveriNadimak(nadimak);
      if (g1) return lose(res, 400, 'los_nadimak', g1);
      const g2 = proveriLozinkuPravila(lozinka, nadimak);
      if (g2) return lose(res, 400, 'losa_lozinka', g2);
      if (prihvatam !== true) {
        return lose(res, 400, 'nisu_prihvacena_pravila', 'Potvrdi da nadimak nije tvoje ime i prezime i da si pročitao/la politiku privatnosti.');
      }
      const hes = await hesirajLozinku(lozinka);
      let korisnik;
      try {
        const { rows } = await baza.query(
          `INSERT INTO korisnici (nadimak, lozinka_hes, prihvatio_pravila, poslednja_prijava, saglasan_odgovori)
           VALUES ($1, $2, now(), now(), CASE WHEN $3::boolean THEN now() END) RETURNING id, nadimak, uloga`,
          [nadimak.trim(), hes, saglasan_odgovori === true]   // 15.12.2026 – samo sajt čija politika to već opisuje šalje ovo polje
        );
        korisnik = rows[0];
      } catch (g) {
        if (g.code === '23505') return lose(res, 409, 'nadimak_zauzet', 'Taj nadimak je zauzet. Izaberi drugi.');
        throw g;
      }
      postaviKolacic(res, await napraviSesiju(baza, korisnik.id), podesavanja);
      res.status(201).json({ korisnik });
    } catch (g) { dalje(g); }
  });

  r.post('/prijava', ogranicenjePrijave, async (req, res, dalje) => {
    try {
      const { nadimak, lozinka } = req.body || {};
      if (typeof nadimak !== 'string' || typeof lozinka !== 'string' || lozinka.length > 200) {
        return lose(res, 400, 'nepotpuno', 'Upiši nadimak i lozinku.');
      }
      const { rows } = await baza.query(
        // 16.12.2026 – nalozi odeljenja nemaju lozinku i ne ulaze ovuda (isti odgovor kao za nepostojeći nadimak)
        // 17.12.2026 – i stanje, sajt i važenje naloga nastavnika
        `SELECT id, nadimak, uloga, lozinka_hes, stanje, sajt AS sajt_naloga, (vazi_do < current_date) AS istekao
           FROM korisnici WHERE lower(nadimak) = lower($1) AND NOT dodeljen`,
        [nadimak.trim()]
      );
      const k = rows[0];
      const ispravno = k ? await proveriLozinku(lozinka, k.lozinka_hes) : await lazanaProvera(lozinka);
      // ista poruka za nepostojeći nadimak i pogrešnu lozinku – ne otkriva se koji nadimci postoje
      if (!ispravno) return lose(res, 401, 'pogresni_podaci', 'Pogrešan nadimak ili lozinka.');
      // 17.12.2026 – nastavnik: samo aktivan nalog i samo na svom sajtu (poseban nalog po sajtu, odluka 5)
      if (k.uloga === 'nastavnik') {
        const zabrana = zabranaNastavnika(k, odrediSajt(req.headers.origin, req.body?.sajt));
        if (zabrana) return lose(res, 403, zabrana[0], zabrana[1]);
      }
      await obrisiIsteklo(baza);
      await baza.query('UPDATE korisnici SET poslednja_prijava = now() WHERE id = $1', [k.id]);
      postaviKolacic(res, await napraviSesiju(baza, k.id), podesavanja);
      res.json({ korisnik: { id: k.id, nadimak: k.nadimak, uloga: k.uloga } });
    } catch (g) { dalje(g); }
  });

  // 17.12.2026 – aktivacija naloga nastavnika: { nadimak, kod, lozinka, prihvatam }. Kod za ulaz daje admin
  // (važi 7 dana, jednom). Nastavnik sam bira lozinku; posle toga kod ne važi, a nastavnik je odmah prijavljen.
  // Isto i posle „Novi kod za ulaz“ (zaboravljena lozinka). Ograničenje pogrešnih pokušaja kao za prijavu.
  r.post('/aktivacija', ogranicenjePrijave, async (req, res, dalje) => {
    try {
      const { nadimak, kod, lozinka, prihvatam } = req.body || {};
      if (typeof nadimak !== 'string' || !srediKod(kod) || typeof lozinka !== 'string' || lozinka.length > 200) {
        return lose(res, 400, 'nepotpuno', 'Upiši nadimak, kod za ulaz i novu lozinku.');
      }
      const { rows: [k] } = await baza.query(
        `SELECT k.id, k.nadimak, k.uloga, k.stanje, k.sajt AS sajt_naloga, z.kod_hes
           FROM korisnici k JOIN kodovi_za_ulaz z ON z.korisnik_id = k.id AND z.istice > now()
          WHERE lower(k.nadimak) = lower($1) AND k.uloga = 'nastavnik'`, [nadimak.trim()]);
      const ispravno = k ? await proveriLozinku(srediKod(kod), k.kod_hes) : await lazanaProvera(srediKod(kod));
      if (!ispravno) return lose(res, 401, 'pogresan_kod', 'Pogrešan nadimak ili kod, ili je kod istekao. Javi se adminu za novi kod.');
      const sajt = odrediSajt(req.headers.origin, req.body?.sajt);
      if (sajt !== k.sajt_naloga) return lose(res, 403, 'drugi_sajt', zabranaNastavnika({ ...k, stanje: 'aktivan' }, sajt)[1]);
      if (k.stanje === 'pauziran') return lose(res, 403, 'nalog_pauziran', zabranaNastavnika(k, sajt)[1]);
      const g = proveriLozinkuPravila(lozinka, k.nadimak);
      if (g) return lose(res, 400, 'losa_lozinka', g);
      if (lozinka.length < NASTAVNIK_LOZINKA) return lose(res, 400, 'losa_lozinka', `Lozinka nastavnika mora imati bar ${NASTAVNIK_LOZINKA} znakova.`);
      if (prihvatam !== true) return lose(res, 400, 'nisu_prihvaceni_uslovi', 'Potvrdi da si pročitao/la uslove za nastavnike.');
      const hes = await hesirajLozinku(lozinka);
      await baza.uTransakciji(async (q) => {
        await q(`UPDATE korisnici SET lozinka_hes = $2, stanje = 'aktivan', prihvatio_pravila = now(), poslednja_prijava = now()
                  WHERE id = $1`, [k.id, hes]);
        await q('DELETE FROM kodovi_za_ulaz WHERE korisnik_id = $1', [k.id]);
        await q('DELETE FROM sesije WHERE korisnik_id = $1', [k.id]);   // stare sesije (npr. sa tuđeg računara) prestaju
      });
      await obrisiSesiju(baza, req.token);   // prethodna prijava u ovom pregledaču
      postaviKolacic(res, await napraviSesiju(baza, k.id), podesavanja);
      res.json({ korisnik: { id: k.id, nadimak: k.nadimak, uloga: k.uloga, sajt: k.sajt_naloga } });
    } catch (g) { dalje(g); }
  });

  r.post('/odjava', async (req, res, dalje) => {
    try {
      await obrisiSesiju(baza, req.token);
      obrisiKolacic(res, podesavanja);
      res.json({ ok: true });
    } catch (g) { dalje(g); }
  });

  // ko je prijavljen (sajt ovim proverava da li da prikaže „Prijavi se“ ili nadimak)
  r.get('/ja', (req, res) => {
    if (!req.korisnik) return res.json({ korisnik: null });
    const { id, nadimak, uloga, testiranje } = req.korisnik;
    // 15.12.2026 – i da li je dozvolio čuvanje teksta odgovora (sajt po tome zna da li da traži dozvolu)
    // 16.12.2026 – i testiranje (null kod obične prijave)
    // 17.12.2026 – nastavnik: i sajt naloga (panel po tome zna da li je na pravom sajtu)
    res.json({ korisnik: { id, nadimak, uloga, ...(uloga === 'nastavnik' ? { sajt: req.korisnik.sajt_naloga } : {}) }, saglasan_odgovori: testiranje ? testiranje.saglasan_odgovori : !!req.korisnik.saglasan_odgovori, testiranje });
  });

  r.post('/lozinka', traziPrijavu, samoLicniNalog, async (req, res, dalje) => {
    try {
      const { stara, nova } = req.body || {};
      const { rows: [k] } = await baza.query('SELECT lozinka_hes FROM korisnici WHERE id = $1', [req.korisnik.id]);
      if (typeof stara !== 'string' || !(await proveriLozinku(stara, k.lozinka_hes))) {
        return lose(res, 401, 'pogresna_lozinka', 'Trenutna lozinka nije tačna.');
      }
      const g = proveriLozinkuPravila(nova, req.korisnik.nadimak);
      if (g) return lose(res, 400, 'losa_lozinka', g);
      if (req.korisnik.uloga === 'nastavnik' && nova.length < NASTAVNIK_LOZINKA) {   // 17.12.2026
        return lose(res, 400, 'losa_lozinka', `Lozinka nastavnika mora imati bar ${NASTAVNIK_LOZINKA} znakova.`);
      }
      await baza.query('UPDATE korisnici SET lozinka_hes = $1 WHERE id = $2', [await hesirajLozinku(nova), req.korisnik.id]);
      await obrisiSesijeKorisnika(baza, req.korisnik.id, req.token);   // odjava sa drugih uređaja
      res.json({ ok: true });
    } catch (g) { dalje(g); }
  });

  // 15.12.2026 – pristanak na čuvanje teksta odgovora: { odgovori: true | false }.
  // Povlačenje briše tekst odgovora iz svih testova koji nisu poslati nastavniku; poslati ostaju dok postoji nalog.
  r.post('/saglasnost', traziPrijavu, async (req, res, dalje) => {
    try {
      const da = req.body?.odgovori;
      if (typeof da !== 'boolean') return lose(res, 400, 'nepotpuno', 'Nedostaje izbor.');
      await baza.uTransakciji(async (q) => {
        await q('UPDATE korisnici SET saglasan_odgovori = CASE WHEN $2::boolean THEN coalesce(saglasan_odgovori, now()) END WHERE id = $1', [req.korisnik.id, da]);
        if (!da) {
          await q(`DELETE FROM sadrzaji WHERE pokusaj_id IN (
                     SELECT id FROM pokusaji WHERE korisnik_id = $1 AND poslato IS NULL AND ocenjeno IS NULL)`, [req.korisnik.id]);
        }
      });
      res.json({ ok: true, odgovori: da });
    } catch (g) { dalje(g); }
  });

  // pravo na uvid: sve što servis čuva o korisniku (bez heša lozinke)
  r.get('/moji-podaci', traziPrijavu, async (req, res, dalje) => {
    try {
      const { rows: [k] } = await baza.query(
        'SELECT nadimak, uloga, kreiran, poslednja_prijava, prihvatio_pravila, saglasan_odgovori FROM korisnici WHERE id = $1',
        [req.korisnik.id]
      );
      const { rows: pokusaji } = await baza.query(
        // 11.12.2026 – i sajt testa (nalog je zajednički za tri sajta)
        // 15.12.2026 – i ID, predmet, smer, stanje i ocena nastavnika
        `SELECT p.id, t.sajt, t.oznaka AS test, t.naslov, t.jezik, p.zavrseno, p.trajanje_s, p.poeni, p.max_poeni, p.procenat, p.ocena, ${KOLONE_STANJA}
           FROM pokusaji p JOIN testovi t ON t.id = p.test_id
          WHERE p.korisnik_id = $1 ORDER BY p.zavrseno DESC`,
        [req.korisnik.id]
      );
      // 15.12.2026 – ?kratko=1 (spisak na strani Moj nalog) bez sadržaja; bez toga ide sve: odgovori po pitanju, komentari i snimak
      let puni = pokusaji.map(saOznakom);
      if (req.query.kratko !== '1' && puni.length) {
        const { rows: odgovori } = await baza.query(
          `SELECT o.pokusaj_id, o.pitanje, o.tema, o.tacno, o.poeni, o.osvojeno, o.ceka, o.nastavnik_poeni, o.nastavnik_komentar
             FROM odgovori o JOIN pokusaji p ON p.id = o.pokusaj_id WHERE p.korisnik_id = $1 ORDER BY o.pokusaj_id, o.pitanje`,
          [req.korisnik.id]
        );
        const { rows: snimci } = await baza.query(
          'SELECT s.pokusaj_id, s.pitanja FROM sadrzaji s JOIN pokusaji p ON p.id = s.pokusaj_id WHERE p.korisnik_id = $1', [req.korisnik.id]);
        const poPokusaju = new Map(puni.map((p) => [String(p.id), []]));
        for (const { pokusaj_id, ...o } of odgovori) poPokusaju.get(String(pokusaj_id))?.push(o);
        const snimak = new Map(snimci.map((s) => [String(s.pokusaj_id), s.pitanja]));
        puni = puni.map((p) => ({ ...p, odgovori: poPokusaju.get(String(p.id)), sadrzaj: snimak.get(String(p.id)) || null }));
      }
      res.json({ korisnik: k, pokusaji: puni });
    } catch (g) { dalje(g); }
  });

  // brisanje naloga: briše nalog, sesije i sve rezultate (ON DELETE CASCADE); traži lozinku kao potvrdu
  r.delete('/', traziPrijavu, samoLicniNalog, async (req, res, dalje) => {
    try {
      const { lozinka } = req.body || {};
      const { rows: [k] } = await baza.query('SELECT lozinka_hes, uloga FROM korisnici WHERE id = $1', [req.korisnik.id]);
      if (typeof lozinka !== 'string' || !(await proveriLozinku(lozinka, k.lozinka_hes))) {
        return lose(res, 401, 'pogresna_lozinka', 'Lozinka nije tačna.');
      }
      // 17.12.2026 – nalog nastavnika briše admin (bira šta biva sa odeljenjima i rezultatima)
      if (k.uloga === 'nastavnik') return lose(res, 409, 'nastavnik', `Nalog nastavnika briše admin. Piši na ${kontakt(req.korisnik.sajt_naloga)}.`);
      if (k.uloga === 'admin') {
        const { rows: [{ n }] } = await baza.query("SELECT count(*)::int AS n FROM korisnici WHERE uloga = 'admin'");
        if (n <= 1) return lose(res, 409, 'poslednji_admin', 'Ovo je jedini admin nalog i ne može se obrisati.');
      }
      await baza.query('DELETE FROM korisnici WHERE id = $1', [req.korisnik.id]);
      obrisiKolacic(res, podesavanja);
      res.json({ ok: true });
    } catch (g) { dalje(g); }
  });

  return r;
}
