// 17.12.2026 – nalozi nastavnika (migracija 011; plan: svetprogramiranja docs/nalozi_nastavnika_plan.md).
// Admin (samo uloga admin):
//   GET /nastavnici?sajt=, POST /nastavnici, PATCH /nastavnici/:id, POST /nastavnici/:id/kod, DELETE /nastavnici/:id
//   GET /skole, POST /skole, PATCH /skole/:id, GET /dnevnik, GET /baza
// Admin i nastavnik: GET /moj-pregled (ograničenja, iskorišćenost, zauzeće baze).
// Nalog nastavnika pravi admin, bez lozinke; nastavnik dobija jednokratni kod i sam bira lozinku na /aktivacija.
import { Router } from 'express';
import { hesirajLozinku } from '../lozinke.js';
import { proveriNadimak } from '../pravila.js';
import { obrisiSesijeKorisnika } from '../sesije.js';
import { tekst } from '../sadrzaj.js';
import { traziUlogu } from '../zastita.js';
import { odrediSajt, SAJTOVI } from './rezultati.js';
import {
  KOD_DANA, NASTAVNIKA_PO_SAJTU, OGRANICENJA, krajSkolskeGodine, noviKod, srediKod, stanjeNastavnika, upisiUDnevnik, zauzeceBaze
} from '../nastavnici.js';
import { DANA_DO_BRISANJA_NASTAVNIKA, DANA_DO_BRISANJA_ODELJENJA } from '../ciscenje.js';   // 17.12.2026

const lose = (res, status, greska, poruka) => res.status(status).json({ greska, poruka });
const idIz = (req) => (/^[1-9]\d{0,14}$/.test(req.params.id) ? Number(req.params.id) : null);
const DATUM = /^\d{4}-\d{2}-\d{2}$/;
const EPOSTA = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;
const N_KODA = 4096;   // kod živi 7 dana i koristi se jednom (kao šifra testiranja), pa je heš blaži

// istekao nalog je aktivan nalog kome je prošao datum „važi do“
const STANJE = `CASE WHEN k.stanje = 'aktivan' AND k.vazi_do < current_date THEN 'istekao' ELSE k.stanje END`;
const UPIT_NASTAVNIKA = `
  SELECT k.id, k.nadimak, k.ime, k.eposta, k.predmet, k.sajt, ${STANJE} AS stanje, k.vazi_do, k.kreiran, k.poslednja_prijava,
         k.vazi_do + ${DANA_DO_BRISANJA_ODELJENJA} AS brisanje_odeljenja, k.vazi_do + ${DANA_DO_BRISANJA_NASTAVNIKA} AS brisanje_naloga,   -- 17.12.2026 – automatsko brisanje (ciscenje.js)
         k.skola_id, s.naziv AS skola, s.mesto, s.vrsta,
         k.limit_odeljenja, k.limit_po_odeljenju, k.limit_ucenika, k.limit_testiranja,
         (SELECT count(*)::int FROM grupe g WHERE g.nastavnik_id = k.id) AS odeljenja,
         (SELECT count(*)::int FROM clanstva c JOIN grupe g ON g.id = c.grupa_id WHERE g.nastavnik_id = k.id AND c.broj IS NOT NULL) AS ucenika,
         (SELECT z.istice FROM kodovi_za_ulaz z WHERE z.korisnik_id = k.id AND z.istice > now()) AS kod_istice
    FROM korisnici k LEFT JOIN skole s ON s.id = k.skola_id
   WHERE k.uloga = 'nastavnik'`;

// ograničenje iz tela zahteva: undefined = ne menja se, null = podrazumevano, broj u granicama
function limit(v, od, doBroja) {
  if (v === undefined) return { ok: true, menja: false };
  if (v === null) return { ok: true, menja: true, v: null };
  return Number.isInteger(v) && v >= od && v <= doBroja ? { ok: true, menja: true, v } : { ok: false };
}
const LIMITI = [['odeljenja', 'limit_odeljenja', 0, 50], ['po_odeljenju', 'limit_po_odeljenju', 1, 60], ['ucenika', 'limit_ucenika', 0, 2000], ['testiranja', 'limit_testiranja', 0, 500]];

export function nastavnici({ baza, podesavanja }) {
  const r = Router();
  const samoAdmin = traziUlogu('admin');
  const ucitaj = async (id) => (id ? (await baza.query(`${UPIT_NASTAVNIKA} AND k.id = $1`, [id])).rows[0] : null);
  const nema = (res) => lose(res, 404, 'ne_postoji', 'Nastavnik ne postoji.');

  // novi kod: stari prestaje da važi; vraća { kod, istice }
  async function dajKod(q, id) {
    const kod = noviKod();
    const { rows: [z] } = await q(
      `INSERT INTO kodovi_za_ulaz (korisnik_id, kod_hes, istice) VALUES ($1, $2, now() + make_interval(days => $3))
       ON CONFLICT (korisnik_id) DO UPDATE SET kod_hes = EXCLUDED.kod_hes, istice = EXCLUDED.istice, napravljen = now() RETURNING istice`,
      [id, await hesirajLozinku(srediKod(kod), N_KODA), KOD_DANA]);
    return { kod, istice: z.istice };
  }

  // admin i nastavnik: svoja ograničenja, iskorišćenost i zauzeće baze (za vrh panela)
  r.get('/moj-pregled', traziUlogu('admin', 'nastavnik'), async (req, res, dalje) => {
    try {
      const baz = await zauzeceBaze(baza, podesavanja);
      if (req.korisnik.uloga === 'admin') return res.json({ uloga: 'admin', baza: baz });
      const n = await ucitaj(req.korisnik.id);
      res.json({ uloga: 'nastavnik', skola: n.skola ? `${n.skola}, ${n.mesto}` : null, vazi_do: n.vazi_do, brisanje_odeljenja: n.brisanje_odeljenja, ...(await stanjeNastavnika(baza, n.id)),   // 17.12.2026 – i brisanje_odeljenja
        baza: { procenat: baz.procenat, stop: baz.stop } });
    } catch (g) { dalje(g); }
  });

  /* ---------- škole ---------- */
  r.get('/skole', samoAdmin, async (req, res, dalje) => {
    try {
      const { rows } = await baza.query(
        `SELECT s.id, s.naziv, s.mesto, s.vrsta, (SELECT count(*)::int FROM korisnici k WHERE k.skola_id = s.id AND k.uloga = 'nastavnik') AS nastavnika
           FROM skole s ORDER BY s.mesto, s.naziv`);
      res.json({ skole: rows });
    } catch (g) { dalje(g); }
  });

  function procitajSkolu(b) {
    const naziv = tekst(b.naziv, 120), mesto = tekst(b.mesto, 80);
    const vrsta = b.vrsta === undefined ? 'osnovna' : b.vrsta;
    if (!naziv || !mesto || !['osnovna', 'srednja'].includes(vrsta)) return null;
    return { naziv, mesto, vrsta };
  }

  r.post('/skole', samoAdmin, async (req, res, dalje) => {
    try {
      const s = procitajSkolu(req.body || {});
      if (!s) return lose(res, 400, 'losa_skola', 'Upiši naziv i mesto škole i izaberi vrstu.');
      try {
        const { rows: [x] } = await baza.query('INSERT INTO skole (naziv, mesto, vrsta) VALUES ($1, $2, $3) RETURNING id, naziv, mesto, vrsta', [s.naziv, s.mesto, s.vrsta]);
        await upisiUDnevnik(baza, req.korisnik.id, 'nova_skola', null, `${s.naziv}, ${s.mesto}`);
        res.status(201).json({ skola: x });
      } catch (g) {
        if (g.code === '23505') return lose(res, 409, 'postoji', 'Ta škola već postoji.');
        throw g;
      }
    } catch (g) { dalje(g); }
  });

  r.patch('/skole/:id', samoAdmin, async (req, res, dalje) => {
    try {
      const s = procitajSkolu(req.body || {});
      if (!s) return lose(res, 400, 'losa_skola', 'Upiši naziv i mesto škole i izaberi vrstu.');
      const { rows } = await baza.query('UPDATE skole SET naziv = $2, mesto = $3, vrsta = $4 WHERE id = $1 RETURNING id, naziv, mesto, vrsta',
        [idIz(req) || 0, s.naziv, s.mesto, s.vrsta]);
      if (!rows.length) return lose(res, 404, 'ne_postoji', 'Škola ne postoji.');
      await upisiUDnevnik(baza, req.korisnik.id, 'izmena_skole', null, `${s.naziv}, ${s.mesto}`);
      res.json({ skola: rows[0] });
    } catch (g) { dalje(g); }
  });

  /* ---------- nastavnici ---------- */
  r.get('/nastavnici', samoAdmin, async (req, res, dalje) => {
    try {
      const sajt = SAJTOVI.includes(req.query.sajt) ? req.query.sajt : null;
      const { rows } = await baza.query(`${UPIT_NASTAVNIKA} AND ($1::text IS NULL OR k.sajt = $1) ORDER BY k.kreiran DESC`, [sajt]);
      res.json({ nastavnici: rows, podrazumevano: OGRANICENJA, najvise_po_sajtu: NASTAVNIKA_PO_SAJTU });
    } catch (g) { dalje(g); }
  });

  r.post('/nastavnici', samoAdmin, async (req, res, dalje) => {
    try {
      const b = req.body || {};
      const nadimak = typeof b.nadimak === 'string' ? b.nadimak.trim() : '';
      const g = proveriNadimak(nadimak);
      if (g) return lose(res, 400, 'los_nadimak', g);
      const ime = tekst(b.ime, 100);
      if (!ime) return lose(res, 400, 'nema_imena', 'Upiši ime i prezime nastavnika.');
      const eposta = typeof b.eposta === 'string' ? b.eposta.trim().toLowerCase() : '';
      if (!EPOSTA.test(eposta)) return lose(res, 400, 'losa_eposta', 'Upiši ispravnu e-adresu.');
      const skola = Number.isInteger(b.skola_id) ? b.skola_id : null;
      if (!skola || !(await baza.query('SELECT 1 FROM skole WHERE id = $1', [skola])).rows.length) return lose(res, 400, 'nema_skole', 'Izaberi školu (ako je nema, prvo je dodaj).');
      const vaziDo = b.vazi_do === undefined ? krajSkolskeGodine() : (DATUM.test(b.vazi_do || '') ? b.vazi_do : null);
      if (!vaziDo) return lose(res, 400, 'los_datum', 'Neispravan datum „važi do“.');
      const vrednosti = [];
      for (const [kljuc, , od, doBroja] of LIMITI) {
        const l = limit(b.ogranicenja?.[kljuc], od, doBroja);
        if (!l.ok) return lose(res, 400, 'lose_ogranicenje', 'Neispravno ograničenje.');
        vrednosti.push(l.menja ? l.v : null);
      }
      const sajt = odrediSajt(req.headers.origin, b.sajt);
      const { rows: [{ n }] } = await baza.query(
        "SELECT count(*)::int AS n FROM korisnici WHERE uloga = 'nastavnik' AND sajt = $1 AND stanje IN ('aktivan', 'ceka_aktivaciju')", [sajt]);
      if (n >= NASTAVNIKA_PO_SAJTU) return lose(res, 409, 'previse_nastavnika', `Na ovom sajtu već ima ${NASTAVNIKA_PO_SAJTU} nastavnika (ograničenje besplatne baze). Pauziraj ili obriši nekog.`);
      let ishod;
      try {
        ishod = await baza.uTransakciji(async (q) => {
          // lozinka '!' nije heš, pa prijava ne uspeva dok nastavnik ne aktivira nalog
          const { rows: [k] } = await q(
            `INSERT INTO korisnici (nadimak, lozinka_hes, uloga, ime, eposta, predmet, skola_id, sajt, stanje, vazi_do,
                                    limit_odeljenja, limit_po_odeljenju, limit_ucenika, limit_testiranja)
             VALUES ($1, '!', 'nastavnik', $2, $3, $4, $5, $6, 'ceka_aktivaciju', $7, $8, $9, $10, $11) RETURNING id`,
            [nadimak, ime, eposta, tekst(b.predmet, 100) || null, skola, sajt, vaziDo, ...vrednosti]);
          return { id: k.id, ...(await dajKod(q, k.id)) };
        });
      } catch (g2) {
        if (g2.code === '23505') return lose(res, 409, 'nadimak_zauzet', 'Taj nadimak je zauzet. Za drugi sajt dodaj nastavak, npr. n_petrovic_tv.');
        throw g2;
      }
      await upisiUDnevnik(baza, req.korisnik.id, 'novi_nastavnik', nadimak, tekst(b.provera, 300) || null);
      res.status(201).json({ nastavnik: await ucitaj(ishod.id), kod: ishod.kod, kod_istice: ishod.istice });
    } catch (g) { dalje(g); }
  });

  // novi kod za ulaz: zaboravljena lozinka ili kod koji je istekao; stara lozinka i sve sesije prestaju da važe
  r.post('/nastavnici/:id/kod', samoAdmin, async (req, res, dalje) => {
    try {
      const n = await ucitaj(idIz(req));
      if (!n) return nema(res);
      const k = await baza.uTransakciji(async (q) => {
        await q("UPDATE korisnici SET lozinka_hes = '!' WHERE id = $1", [n.id]);
        return dajKod(q, n.id);
      });
      await obrisiSesijeKorisnika(baza, n.id);
      await upisiUDnevnik(baza, req.korisnik.id, 'novi_kod', n.nadimak);
      res.json({ kod: k.kod, kod_istice: k.istice });
    } catch (g) { dalje(g); }
  });

  // izmena: ime, e-adresa, predmet, škola, važi do, stanje (aktivan / pauziran), ograničenja
  r.patch('/nastavnici/:id', samoAdmin, async (req, res, dalje) => {
    try {
      const n = await ucitaj(idIz(req));
      if (!n) return nema(res);
      const b = req.body || {};
      const izmene = [], vrednosti = [n.id];
      const postavi = (kolona, v) => { vrednosti.push(v); izmene.push(`${kolona} = $${vrednosti.length}`); };
      if (b.ime !== undefined) { const v = tekst(b.ime, 100); if (!v) return lose(res, 400, 'nema_imena', 'Upiši ime i prezime.'); postavi('ime', v); }
      if (b.eposta !== undefined) {
        const v = typeof b.eposta === 'string' ? b.eposta.trim().toLowerCase() : '';
        if (!EPOSTA.test(v)) return lose(res, 400, 'losa_eposta', 'Upiši ispravnu e-adresu.');
        postavi('eposta', v);
      }
      if (b.predmet !== undefined) postavi('predmet', tekst(b.predmet, 100) || null);
      if (b.skola_id !== undefined) {
        if (!Number.isInteger(b.skola_id) || !(await baza.query('SELECT 1 FROM skole WHERE id = $1', [b.skola_id])).rows.length) return lose(res, 400, 'nema_skole', 'Izaberi školu.');
        postavi('skola_id', b.skola_id);
      }
      if (b.vazi_do !== undefined) { if (!DATUM.test(b.vazi_do || '')) return lose(res, 400, 'los_datum', 'Neispravan datum.'); postavi('vazi_do', b.vazi_do); }
      if (b.stanje !== undefined) {
        if (!['aktivan', 'pauziran'].includes(b.stanje)) return lose(res, 400, 'lose_stanje', 'Stanje je aktivan ili pauziran.');
        if (n.stanje === 'ceka_aktivaciju') return lose(res, 409, 'ceka_aktivaciju', 'Nastavnik još nije aktivirao nalog.');
        postavi('stanje', b.stanje);
      }
      for (const [kljuc, kolona, od, doBroja] of LIMITI) {
        const l = limit(b.ogranicenja?.[kljuc], od, doBroja);
        if (!l.ok) return lose(res, 400, 'lose_ogranicenje', 'Neispravno ograničenje.');
        if (l.menja) postavi(kolona, l.v);
      }
      if (!izmene.length) return lose(res, 400, 'nema_izmena', 'Nema izmena.');
      await baza.query(`UPDATE korisnici SET ${izmene.join(', ')} WHERE id = $1`, vrednosti);
      if (b.stanje === 'pauziran') await obrisiSesijeKorisnika(baza, n.id);   // odjava odmah
      const opis = Object.keys(b).filter((x) => x !== 'ogranicenja').concat(b.ogranicenja ? ['ograničenja'] : []).join(', ');
      await upisiUDnevnik(baza, req.korisnik.id, b.stanje === 'pauziran' ? 'pauziran' : b.stanje === 'aktivan' ? 'aktiviran' : 'izmena_nastavnika', n.nadimak, opis);
      res.json({ nastavnik: await ucitaj(n.id) });
    } catch (g) { dalje(g); }
  });

  // brisanje: { potvrda: nadimak, odeljenja: 'obrisi' | 'prenesi' } – odeljenja (sa nalozima i rezultatima) se brišu ili prelaze na admina
  r.delete('/nastavnici/:id', samoAdmin, async (req, res, dalje) => {
    try {
      const n = await ucitaj(idIz(req));
      if (!n) return nema(res);
      const b = req.body || {};
      if (b.potvrda !== n.nadimak) return lose(res, 400, 'nema_potvrde', `Za brisanje upiši ${n.nadimak}.`);
      if (!['obrisi', 'prenesi'].includes(b.odeljenja)) return lose(res, 400, 'nema_izbora', 'Izaberi da li se odeljenja brišu ili prelaze na tebe.');
      await baza.uTransakciji(async (q) => {
        if (b.odeljenja === 'prenesi') {
          await q('UPDATE grupe SET nastavnik_id = $2 WHERE nastavnik_id = $1', [n.id, req.korisnik.id]);
        } else {
          await q(`DELETE FROM korisnici WHERE dodeljen AND id IN (
                     SELECT c.korisnik_id FROM clanstva c JOIN grupe g ON g.id = c.grupa_id WHERE g.nastavnik_id = $1)`, [n.id]);
          await q('DELETE FROM grupe WHERE nastavnik_id = $1', [n.id]);
        }
        await q('DELETE FROM korisnici WHERE id = $1', [n.id]);
      });
      await upisiUDnevnik(baza, req.korisnik.id, 'obrisan_nastavnik', n.nadimak, `odeljenja: ${b.odeljenja === 'prenesi' ? 'prenesena na admina' : 'obrisana'} (${n.odeljenja})`);
      res.json({ ok: true });
    } catch (g) { dalje(g); }
  });

  r.get('/dnevnik', samoAdmin, async (req, res, dalje) => {
    try {
      const { rows } = await baza.query(
        `SELECT d.id, d.vreme, a.nadimak AS admin, d.radnja, d.nadimak, d.opis
           FROM dnevnik_admina d LEFT JOIN korisnici a ON a.id = d.admin_id
          WHERE d.vreme > now() - interval '1 year' ORDER BY d.vreme DESC, d.id DESC LIMIT 300`);
      res.json({ dnevnik: rows });
    } catch (g) { dalje(g); }
  });

  r.get('/baza', samoAdmin, async (req, res, dalje) => {
    try { res.json({ baza: await zauzeceBaze(baza, podesavanja) }); } catch (g) { dalje(g); }
  });

  return r;
}
