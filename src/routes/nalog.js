// 10.12.2026 – faza 2: nalozi bez e-adrese (nadimak + lozinka).
// POST /registracija, POST /prijava, POST /odjava, GET /ja, POST /lozinka, GET /moji-podaci, DELETE /
import { Router } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { hesirajLozinku, proveriLozinku, lazanaProvera } from '../lozinke.js';
import { proveriNadimak, proveriLozinkuPravila } from '../pravila.js';
import {
  napraviSesiju, obrisiSesiju, obrisiSesijeKorisnika, obrisiIsteklo, postaviKolacic, obrisiKolacic
} from '../sesije.js';
import { traziPrijavu } from '../zastita.js';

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
      const { nadimak, lozinka, prihvatam } = req.body || {};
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
          `INSERT INTO korisnici (nadimak, lozinka_hes, prihvatio_pravila, poslednja_prijava)
           VALUES ($1, $2, now(), now()) RETURNING id, nadimak, uloga`,
          [nadimak.trim(), hes]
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
        'SELECT id, nadimak, uloga, lozinka_hes FROM korisnici WHERE lower(nadimak) = lower($1)',
        [nadimak.trim()]
      );
      const k = rows[0];
      const ispravno = k ? await proveriLozinku(lozinka, k.lozinka_hes) : await lazanaProvera(lozinka);
      // ista poruka za nepostojeći nadimak i pogrešnu lozinku – ne otkriva se koji nadimci postoje
      if (!ispravno) return lose(res, 401, 'pogresni_podaci', 'Pogrešan nadimak ili lozinka.');
      await obrisiIsteklo(baza);
      await baza.query('UPDATE korisnici SET poslednja_prijava = now() WHERE id = $1', [k.id]);
      postaviKolacic(res, await napraviSesiju(baza, k.id), podesavanja);
      res.json({ korisnik: { id: k.id, nadimak: k.nadimak, uloga: k.uloga } });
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
    const { id, nadimak, uloga } = req.korisnik;
    res.json({ korisnik: { id, nadimak, uloga } });
  });

  r.post('/lozinka', traziPrijavu, async (req, res, dalje) => {
    try {
      const { stara, nova } = req.body || {};
      const { rows: [k] } = await baza.query('SELECT lozinka_hes FROM korisnici WHERE id = $1', [req.korisnik.id]);
      if (typeof stara !== 'string' || !(await proveriLozinku(stara, k.lozinka_hes))) {
        return lose(res, 401, 'pogresna_lozinka', 'Trenutna lozinka nije tačna.');
      }
      const g = proveriLozinkuPravila(nova, req.korisnik.nadimak);
      if (g) return lose(res, 400, 'losa_lozinka', g);
      await baza.query('UPDATE korisnici SET lozinka_hes = $1 WHERE id = $2', [await hesirajLozinku(nova), req.korisnik.id]);
      await obrisiSesijeKorisnika(baza, req.korisnik.id, req.token);   // odjava sa drugih uređaja
      res.json({ ok: true });
    } catch (g) { dalje(g); }
  });

  // pravo na uvid: sve što servis čuva o korisniku (bez heša lozinke)
  r.get('/moji-podaci', traziPrijavu, async (req, res, dalje) => {
    try {
      const { rows: [k] } = await baza.query(
        'SELECT nadimak, uloga, kreiran, poslednja_prijava, prihvatio_pravila FROM korisnici WHERE id = $1',
        [req.korisnik.id]
      );
      const { rows: pokusaji } = await baza.query(
        // 11.12.2026 – i sajt testa (nalog je zajednički za tri sajta)
        `SELECT t.sajt, t.oznaka AS test, t.naslov, t.jezik, p.zavrseno, p.trajanje_s, p.poeni, p.max_poeni, p.procenat, p.ocena
           FROM pokusaji p JOIN testovi t ON t.id = p.test_id
          WHERE p.korisnik_id = $1 ORDER BY p.zavrseno DESC`,
        [req.korisnik.id]
      );
      res.json({ korisnik: k, pokusaji });
    } catch (g) { dalje(g); }
  });

  // brisanje naloga: briše nalog, sesije i sve rezultate (ON DELETE CASCADE); traži lozinku kao potvrdu
  r.delete('/', traziPrijavu, async (req, res, dalje) => {
    try {
      const { lozinka } = req.body || {};
      const { rows: [k] } = await baza.query('SELECT lozinka_hes, uloga FROM korisnici WHERE id = $1', [req.korisnik.id]);
      if (typeof lozinka !== 'string' || !(await proveriLozinku(lozinka, k.lozinka_hes))) {
        return lose(res, 401, 'pogresna_lozinka', 'Lozinka nije tačna.');
      }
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
