// 16.12.2026 – odeljenja i testiranja sa zajedničkom šifrom (migracija 007; strategija, odeljak 10).
// Javni deo (/v1/testiranja): GET / – otvorena testiranja i slobodni brojevi, POST /:id/ulazak – broj i šifra.
// Admin deo (/v1/admin): /odeljenja (spisak, novo, brojevi, brisanje) i /testiranja (novo, otvori, zatvori, šifra, uživo, oslobodi, brisanje).
// Nalog odeljenja nema ime, e-adresu ni lozinku. Šifra se čuva samo kao heš i vraća se jednom, kada se postavi.
import { randomInt } from 'node:crypto';
import { Router } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { hesirajLozinku, proveriLozinku } from '../lozinke.js';
import { napraviSesiju, obrisiSesiju, postaviKolacic, preostaloSql } from '../sesije.js';
import { oznakaPokusaja, tekst } from '../sadrzaj.js';
import { traziUlogu } from '../zastita.js';
import { odrediSajt, SAJTOVI } from './rezultati.js';   // 17.12.2026 – i SAJTOVI
// 17.12.2026 – nalozi nastavnika: ograničenja i zauzeće baze
import { BAZA_STOP, stanjeNastavnika, zauzeceBaze } from '../nastavnici.js';

const lose = (res, status, greska, poruka) => res.status(status).json({ greska, poruka });
const ceoBroj = (v, od, doBroja) => (Number.isInteger(v) && v >= od && v <= doBroja ? v : null);
const idIz = (req) => (/^[1-9]\d{0,14}$/.test(req.params.id) ? Number(req.params.id) : null);

export const NAJVISE_UCENIKA = 60;
const SESIJA_SATI = 12;       // najduže trajanje sesije testiranja; prestaje i ranije, čim se testiranje zatvori
// šifra živi nekoliko sati i ceo razred ulazi u istom minutu, pa je heš blaži nego za lozinke (2^15) – besplatni server ima malo procesora
const N_SIFRE = 4096;

// bez znakova koji se mešaju pri čitanju sa table (0/O, 1/I/L)
const ZNAKOVI = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
export const predloziSifru = (odeljenje) =>
  `${odeljenje.toUpperCase()}-${Array.from({ length: 4 }, () => ZNAKOVI[randomInt(ZNAKOVI.length)]).join('')}`;
// velika i mala slova i razmaci nisu bitni
export const srediSifru = (v) => (typeof v === 'string' ? v.replace(/\s+/g, '').toUpperCase().slice(0, 60) : '');

const ODELJENJE = /^[\p{L}\p{N}-]{1,10}$/u;
const TEST = /^[a-z0-9_]{3,80}$/;
const OTVORENO = '(t.otvoreno_do IS NOT NULL AND t.otvoreno_do > now())';

const UPIT_TESTIRANJA = `
  SELECT t.id, t.grupa_id AS odeljenje_id, g.naziv AS odeljenje, g.godina, g.smer, t.sajt, t.test, t.naslov, t.redni_broj, t.naziv,
         t.napravljeno, t.otvoreno_od, t.otvoreno_do, t.vise_nacin, t.vise_kazna, t.vreme_min, ${OTVORENO} AS otvoreno,
         (SELECT count(*)::int FROM clanstva c WHERE c.grupa_id = g.id AND c.broj IS NOT NULL) AS ucenika,
         (SELECT count(*)::int FROM ulasci u WHERE u.testiranje_id = t.id AND u.pokusaj_id IS NULL) AS rade,
         (SELECT count(DISTINCT p.korisnik_id)::int FROM pokusaji p WHERE p.testiranje_id = t.id) AS predalo
    FROM testiranja t JOIN grupe g ON g.id = t.grupa_id`;

// 17.12.2026 – upitOdeljenja(sajt): sajt je SQL izraz (npr. '$1::text'); kada nije NULL, broje se samo testiranja i rezultati tog sajta.
// ukupno_testova su svi rezultati (brisanje odeljenja briše i njih). Ranije konstanta bez sajta (isti upit, bez uslova za sajt).
const upitOdeljenja = (sajt = 'NULL::text') => `
  SELECT g.id, g.naziv, g.kod, g.godina, g.smer, g.sajt, g.kreirana,
         g.nastavnik_id, (SELECT n.nadimak FROM korisnici n WHERE n.id = g.nastavnik_id) AS nastavnik,   -- 17.12.2026 – vlasnik odeljenja
         (SELECT count(*)::int FROM clanstva c WHERE c.grupa_id = g.id AND c.broj IS NOT NULL) AS ucenika,
         (SELECT count(*)::int FROM testiranja t WHERE t.grupa_id = g.id AND (${sajt} IS NULL OR t.sajt = ${sajt})) AS testiranja,
         (SELECT count(*)::int FROM pokusaji p JOIN clanstva c ON c.korisnik_id = p.korisnik_id JOIN testovi ts ON ts.id = p.test_id
           WHERE c.grupa_id = g.id AND c.broj IS NOT NULL AND (${sajt} IS NULL OR ts.sajt = ${sajt})) AS testova,
         (SELECT count(*)::int FROM pokusaji p JOIN clanstva c ON c.korisnik_id = p.korisnik_id
           WHERE c.grupa_id = g.id AND c.broj IS NOT NULL) AS ukupno_testova
    FROM grupe g WHERE g.godina IS NOT NULL`;

export function odeljenja({ baza, podesavanja }) {
  /* ---------- ograničenje pogrešnih šifara ----------
     Ceo razred ima istu adresu, pa se broji po testiranju i broju učenika (uz adresu), i ukupno po testiranju. */
  const zajednicko = {
    windowMs: 15 * 60 * 1000,
    skipSuccessfulRequests: true,
    requestWasSuccessful: (req, res) => res.statusCode !== 401,   // računa se samo pogrešna šifra
    standardHeaders: 'draft-7',
    legacyHeaders: false
  };
  const poBroju = rateLimit({
    ...zajednicko,
    limit: podesavanja.pokusajaPrijave,
    keyGenerator: (req) => `${ipKeyGenerator(req.ip)}|${req.params.id}|${Number(req.body?.broj) || 0}`,
    message: { greska: 'previse_pokusaja', poruka: 'Previše pogrešnih pokušaja za ovaj broj. Pozovi nastavnika.' }
  });
  const poTestiranju = rateLimit({
    ...zajednicko,
    limit: podesavanja.pogresnihSifara,
    keyGenerator: (req) => `testiranje:${req.params.id}`,
    message: { greska: 'previse_pokusaja', poruka: 'Previše pogrešnih šifara za ovo testiranje. Nastavnik treba da postavi novu šifru.' }
  });

  /* ---------- javni deo: spisak i ulazak ---------- */
  const javno = Router();

  // pre šifre se vide samo odeljenje, naziv testa i slobodni brojevi
  javno.get('/', async (req, res, dalje) => {
    try {
      const sajt = odrediSajt(req.headers.origin, req.query.sajt);
      const { rows } = await baza.query(
        `SELECT t.id, g.naziv AS odeljenje, t.naslov, t.test,
                coalesce((SELECT array_agg(c.broj ORDER BY c.broj) FROM clanstva c
                  WHERE c.grupa_id = g.id AND c.broj IS NOT NULL
                    AND NOT EXISTS (SELECT 1 FROM ulasci u WHERE u.testiranje_id = t.id AND u.korisnik_id = c.korisnik_id)), '{}') AS slobodni
           FROM testiranja t JOIN grupe g ON g.id = t.grupa_id
          WHERE ${OTVORENO} AND t.sajt = $1 ORDER BY g.naziv, t.naslov, t.id`,
        [sajt]
      );
      res.json({ testiranja: rows });
    } catch (g) { dalje(g); }
  });

  javno.post('/:id/ulazak', poTestiranju, poBroju, async (req, res, dalje) => {
    try {
      const id = idIz(req);
      const broj = ceoBroj(req.body?.broj, 1, NAJVISE_UCENIKA);
      const sifra = srediSifru(req.body?.sifra);
      if (!id || !broj || !sifra) return lose(res, 400, 'nepotpuno', 'Izaberi testiranje i svoj broj i upiši šifru.');
      const { rows: [t] } = await baza.query(
        `SELECT t.id, t.grupa_id, t.sifra_hes, t.naslov, t.test, t.redni_broj, t.otvoreno_do, t.vise_nacin, t.vise_kazna, t.vreme_min, ${preostaloSql('now()')} AS preostalo_s, g.naziv AS odeljenje
           FROM testiranja t JOIN grupe g ON g.id = t.grupa_id WHERE t.id = $1 AND ${OTVORENO}`, [id]);
      if (!t) return lose(res, 404, 'nije_otvoreno', 'Ovo testiranje nije otvoreno.');
      if (!(await proveriLozinku(sifra, t.sifra_hes))) return lose(res, 401, 'pogresna_sifra', 'Šifra nije tačna.');
      if (t.vreme_min && t.preostalo_s <= 0) return lose(res, 409, 'kasno', 'Testiranje se upravo zatvara. Pozovi nastavnika.');   // 16.12.2026
      const { rows: [k] } = await baza.query(
        'SELECT k.id, k.nadimak FROM clanstva c JOIN korisnici k ON k.id = c.korisnik_id WHERE c.grupa_id = $1 AND c.broj = $2',
        [t.grupa_id, broj]
      );
      if (!k) return lose(res, 400, 'nema_broja', 'Taj broj ne postoji u odeljenju.');
      // zauzimanje broja je jedna naredba: od dva istovremena zahteva za isti broj uspeva samo jedan
      const { rows: zauzeto } = await baza.query(
        `INSERT INTO ulasci (testiranje_id, korisnik_id, saglasan_odgovori)
         SELECT t.id, $2, $3 FROM testiranja t WHERE t.id = $1 AND ${OTVORENO}
         ON CONFLICT DO NOTHING RETURNING korisnik_id`,
        [id, k.id, req.body.saglasan_odgovori === true]
      );
      if (!zauzeto.length) return lose(res, 409, 'broj_zauzet', 'Taj broj je zauzet. Ako je to tvoj broj, pozovi nastavnika da ga oslobodi.');
      await baza.query('UPDATE korisnici SET poslednja_prijava = now() WHERE id = $1', [k.id]);
      await obrisiSesiju(baza, req.token);   // prethodna prijava u ovom pregledaču
      postaviKolacic(res, await napraviSesiju(baza, k.id, { testiranjeId: id, sati: SESIJA_SATI }), podesavanja, { doZatvaranja: true });
      res.status(201).json({
        korisnik: { id: k.id, nadimak: k.nadimak, uloga: 'ucenik' },
        testiranje: {
          id: t.id, odeljenje: t.odeljenje, naslov: t.naslov, test: t.test, broj,
          redni_broj: t.redni_broj, otvoreno_do: t.otvoreno_do, vise_nacin: t.vise_nacin, vise_kazna: t.vise_kazna,   // 16.12.2026
          vreme_min: t.vreme_min, preostalo_s: t.preostalo_s   // 16.12.2026 – ograničeno vreme
        }
      });
    } catch (g) { dalje(g); }
  });

  /* ---------- admin deo ---------- */
  const admin = Router();
  // 17.12.2026 – i nastavnik, ali samo za svoja odeljenja (g.nastavnik_id); aktivan nalog i sajt proverava proveriNastavnika (v1.js)
  // Ranije: admin.use(['/odeljenja', '/testiranja'], traziUlogu('admin'));
  admin.use(['/odeljenja', '/testiranja'], traziUlogu('admin', 'nastavnik'));
  // id nastavnika čija odeljenja sme da vidi; null = admin (sva odeljenja)
  const vlasnik = (req) => (req.korisnik.uloga === 'nastavnik' ? req.korisnik.id : null);

  // 17.12.2026 – req: nastavnik dobija samo svoje (tuđe odeljenje ili testiranje je za njega „ne postoji“)
  const ucitajTestiranje = async (id, req = null) => (id ? (await baza.query(
    `${UPIT_TESTIRANJA} WHERE t.id = $1 AND ($2::bigint IS NULL OR g.nastavnik_id = $2)`, [id, req ? vlasnik(req) : null])).rows[0] : null);
  const ucitajOdeljenje = async (id, req = null) => (id ? (await baza.query(
    `${upitOdeljenja()} AND g.id = $1 AND ($2::bigint IS NULL OR g.nastavnik_id = $2)`, [id, req ? vlasnik(req) : null])).rows[0] : null);

  // 17.12.2026 – ograničenja nastavnika; vraća poruku ili null. Za admina nema ograničenja (osim NAJVISE_UCENIKA).
  async function prekoracenje(req, { novoOdeljenje = false, dodatnihUcenika = 0, ukupnoUOdeljenju = 0, odeljenjeId = null, novoTestiranje = false } = {}) {
    if (!vlasnik(req)) return null;
    if ((novoOdeljenje || novoTestiranje) && (await zauzeceBaze(baza, podesavanja)).procenat >= BAZA_STOP) {
      return 'Baza sajta je skoro puna, pa trenutno ne mogu da se prave nova odeljenja ni testiranja. Javi se adminu.';
    }
    const { ogranicenja: o, iskorisceno: i } = await stanjeNastavnika(baza, req.korisnik.id);
    if (novoOdeljenje && i.odeljenja >= o.odeljenja) return `Možeš da imaš najviše ${o.odeljenja} odeljenja. Obriši staro ili se javi adminu.`;
    if (ukupnoUOdeljenju > o.po_odeljenju) return `U odeljenju može da bude najviše ${o.po_odeljenju} učenika.`;
    if (i.ucenika + dodatnihUcenika > o.ucenika) return `Možeš da imaš najviše ${o.ucenika} učenika ukupno (sada ${i.ucenika}).`;
    if (novoTestiranje) {
      const { rows: [{ n }] } = await baza.query('SELECT count(*)::int AS n FROM testiranja WHERE grupa_id = $1', [odeljenjeId]);
      if (n >= o.testiranja) return `U jednom odeljenju može da bude najviše ${o.testiranja} testiranja u školskoj godini.`;
    }
    return null;
  }
  const preko = (res, poruka) => lose(res, 409, 'ogranicenje', poruka);
  const nemaTestiranja = (res) => lose(res, 404, 'ne_postoji', 'Testiranje ne postoji.');
  const nemaOdeljenja = (res) => lose(res, 404, 'ne_postoji', 'Odeljenje ne postoji.');

  // pravi naloge za brojeve 1..koliko koji još ne postoje
  async function napraviBrojeve(q, odeljenje, koliko) {
    const { rows } = await q('SELECT broj FROM clanstva WHERE grupa_id = $1 AND broj IS NOT NULL', [odeljenje.id]);
    const ima = new Set(rows.map((x) => x.broj));
    for (let broj = 1; broj <= koliko; broj++) {
      if (ima.has(broj)) continue;
      const { rows: [k] } = await q(
        // '!' nije heš, pa nijedna lozinka ne odgovara
        "INSERT INTO korisnici (nadimak, lozinka_hes, dodeljen) VALUES ($1, '!', true) RETURNING id",
        [`${odeljenje.kod}_ucenik${broj}`]
      );
      await q('INSERT INTO clanstva (grupa_id, korisnik_id, broj) VALUES ($1, $2, $3)', [odeljenje.id, k.id, broj]);
    }
  }

  admin.get('/odeljenja', async (req, res, dalje) => {
    try {
      // 17.12.2026 – ?sajt=: odeljenja tog sajta, ona bez sajta i ona koja imaju testiranje na tom sajtu; bez filtera sva
      const sajt = SAJTOVI.includes(req.query.sajt) ? req.query.sajt : null;
      // 17.12.2026 – nastavnik samo svoja ($2)
      const { rows } = await baza.query(
        `${upitOdeljenja('$1::text')} AND ($1::text IS NULL OR g.sajt IS NULL OR g.sajt = $1
           OR EXISTS (SELECT 1 FROM testiranja t WHERE t.grupa_id = g.id AND t.sajt = $1))
           AND ($2::bigint IS NULL OR g.nastavnik_id = $2) ORDER BY g.godina DESC, g.naziv`, [sajt, vlasnik(req)]);
      res.json({ odeljenja: rows });
    } catch (g) { dalje(g); }
  });

  admin.post('/odeljenja', async (req, res, dalje) => {
    try {
      const b = req.body || {};
      const naziv = typeof b.naziv === 'string' ? b.naziv.trim() : '';
      if (!ODELJENJE.test(naziv)) return lose(res, 400, 'los_naziv', 'Oznaka odeljenja: 1–10 slova, cifara ili crtica, bez razmaka (npr. M46).');
      const godina = ceoBroj(b.godina, 2020, 2100);
      if (!godina) return lose(res, 400, 'losa_godina', 'Neispravna školska godina.');
      const koliko = ceoBroj(b.ucenika, 1, NAJVISE_UCENIKA);
      if (!koliko) return lose(res, 400, 'los_broj', `Broj učenika mora biti od 1 do ${NAJVISE_UCENIKA}.`);
      const sajt = odrediSajt(req.headers.origin, b.sajt);
      const p = await prekoracenje(req, { novoOdeljenje: true, dodatnihUcenika: koliko, ukupnoUOdeljenju: koliko });   // 17.12.2026
      if (p) return preko(res, p);
      // 18.12.2026 – oznaka je jedinstvena po nastavniku i sajtu. Ako istu već ima drugi nastavnik (ili isti na drugom sajtu), novo odeljenje dobija
      // nastavak: M49-N2, M49-N3 … Nastavak je deo naziva, pa je isti u panelu, na strani Prijava, u šifri i u nadimcima (M49-N2_2026_ucenik7).
      // Ranije: kod je bio jedinstven u celoj bazi, pa je nastavnik dobijao „već postoji“ za odeljenje koje ne sme da vidi.
      let id = null, moje = null;
      for (let n = 1; n <= 50 && !id && !moje; n++) try {
        const oznaka = n === 1 ? naziv : `${naziv}-N${n}`, kod = `${oznaka}_${godina}`;
        id = await baza.uTransakciji(async (q) => {
          await q('SELECT id FROM korisnici WHERE id = $1 FOR UPDATE', [req.korisnik.id]);   // dvostruki klik ne pravi dva odeljenja
          const { rows: svoja } = await q(
            'SELECT naziv FROM grupe WHERE nastavnik_id = $1 AND godina = $2 AND (sajt = $3 OR sajt IS NULL)', [req.korisnik.id, godina, sajt]);
          const ista = (x) => x.toLowerCase().replace(/-n\d+$/, '') === naziv.toLowerCase() || x.toLowerCase() === naziv.toLowerCase();
          moje = svoja.map((x) => x.naziv).find(ista) || null;
          if (moje) return null;
          const { rows: [g] } = await q(
            'INSERT INTO grupe (nastavnik_id, naziv, kod, godina, smer, sajt) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, kod',   // 17.12.2026 – i sajt
            [req.korisnik.id, oznaka, kod, godina, tekst(b.smer, 100) || null, sajt]
          );
          await napraviBrojeve(q, g, koliko);
          return g.id;
        });
      } catch (g) {
        if (g.code !== '23505') throw g;   // zauzeta oznaka ili nadimak: probaj sledeći nastavak
      }
      if (moje) return lose(res, 409, 'postoji', `Već imaš odeljenje ${moje} za školsku ${godina}/${godina + 1}. godinu. Vidi se u spisku odeljenja.`);
      if (!id) return lose(res, 409, 'postoji', `Oznaka ${naziv} je zauzeta. Izaberi drugu.`);
      res.status(201).json({ odeljenje: await ucitajOdeljenje(id) });
    } catch (g) { dalje(g); }
  });

  // 17.12.2026 – izmena smera postojećeg odeljenja (nastavnik samo svoje; prazno = bez smera). Oznaka i godina se ne menjaju,
  // jer su deo nadimaka učenika (VII3_2026_ucenik7).
  admin.patch('/odeljenja/:id', async (req, res, dalje) => {
    try {
      const o = await ucitajOdeljenje(idIz(req), req);
      if (!o) return nemaOdeljenja(res);
      const b = req.body || {};
      if (!('smer' in b) || (b.smer !== null && typeof b.smer !== 'string')) return lose(res, 400, 'los_smer', 'Pošalji smer kao tekst (prazno = bez smera).');
      if (typeof b.smer === 'string' && b.smer.trim().length > 100) return lose(res, 400, 'los_smer', 'Smer može da ima najviše 100 znakova.');
      await baza.query('UPDATE grupe SET smer = $2 WHERE id = $1', [o.id, tekst(b.smer, 100) || null]);
      res.json({ odeljenje: await ucitajOdeljenje(o.id) });
    } catch (g) { dalje(g); }
  });

  // ukupan broj učenika posle dopune; brojevi se samo dodaju, nikad ne brišu
  admin.post('/odeljenja/:id/brojevi', async (req, res, dalje) => {
    try {
      const o = await ucitajOdeljenje(idIz(req), req);   // 17.12.2026 – nastavnik samo svoje
      if (!o) return nemaOdeljenja(res);
      const koliko = ceoBroj(req.body?.ucenika, 1, NAJVISE_UCENIKA);
      if (!koliko || koliko < o.ucenika) return lose(res, 400, 'los_broj', `Upiši ukupan broj učenika, od ${o.ucenika} do ${NAJVISE_UCENIKA}.`);
      const p = await prekoracenje(req, { dodatnihUcenika: koliko - o.ucenika, ukupnoUOdeljenju: koliko });   // 17.12.2026
      if (p) return preko(res, p);
      try {
        await baza.uTransakciji(async (q) => {
          await q('SELECT id FROM grupe WHERE id = $1 FOR UPDATE', [o.id]);
          await napraviBrojeve(q, o, koliko);
        });
      } catch (g) {
        if (g.code === '23505') return lose(res, 409, 'postoji', 'Nalog sa takvim nadimkom već postoji.');
        throw g;
      }
      res.json({ odeljenje: await ucitajOdeljenje(o.id) });
    } catch (g) { dalje(g); }
  });

  // kraj godine: odeljenje, njegovi nalozi, testiranja i svi rezultati; potvrda je cela oznaka (M46_2026)
  admin.delete('/odeljenja/:id', async (req, res, dalje) => {
    try {
      const o = await ucitajOdeljenje(idIz(req), req);   // 17.12.2026 – nastavnik samo svoje
      if (!o) return nemaOdeljenja(res);
      if (req.body?.potvrda !== o.kod) return lose(res, 400, 'nema_potvrde', `Za brisanje upiši ${o.kod}.`);
      await baza.uTransakciji(async (q) => {
        // samo nalozi koje je odeljenje napravilo; lični nalog učenika se nikad ne briše ovim putem
        await q('DELETE FROM korisnici WHERE dodeljen AND id IN (SELECT korisnik_id FROM clanstva WHERE grupa_id = $1)', [o.id]);
        await q('DELETE FROM grupe WHERE id = $1', [o.id]);
      });
      res.json({ ok: true, obrisano: { ucenika: o.ucenika, testova: o.ukupno_testova } });   // 17.12.2026 – ranije o.testova (sada samo jednog sajta)
    } catch (g) { dalje(g); }
  });

  admin.get('/testiranja', async (req, res, dalje) => {
    try {
      // 17.12.2026 – ?sajt=: panel svakog sajta vidi samo svoja testiranja (odeljenja su zajednička); bez filtera sva
      const sajt = SAJTOVI.includes(req.query.sajt) ? req.query.sajt : null;
      const { rows } = await baza.query(
        `${UPIT_TESTIRANJA} WHERE ($1::text IS NULL OR t.sajt = $1) AND ($2::bigint IS NULL OR g.nastavnik_id = $2)
          ORDER BY ${OTVORENO} DESC, t.napravljeno DESC, t.id DESC LIMIT 200`, [sajt, vlasnik(req)]);   // 17.12.2026 – nastavnik samo svoja
      res.json({ testiranja: rows });
    } catch (g) { dalje(g); }
  });

  // nastavnikova šifra ili predlog; null kada nije ispravna
  function procitajSifru(v, odeljenje, naziv) {
    if (v === undefined || v === null || v === '') return predloziSifru(odeljenje);
    const s = srediSifru(v);
    return s.length >= 6 && s.length <= 40 && s !== naziv.toUpperCase() ? s : null;
  }
  const LOSA_SIFRA = 'Šifra mora imati 6–40 znakova i ne sme da bude naziv testiranja.';

  admin.post('/testiranja', async (req, res, dalje) => {
    try {
      const b = req.body || {};
      const o = await ucitajOdeljenje(ceoBroj(Number(b.odeljenje_id), 1, 1e15), req);   // 17.12.2026 – nastavnik samo u svom
      if (!o) return nemaOdeljenja(res);
      if (typeof b.test !== 'string' || !TEST.test(b.test)) return lose(res, 400, 'los_test', 'Izaberi test.');
      const sajt = odrediSajt(req.headers.origin, b.sajt);
      const naslov = tekst(b.naslov, 200) || b.test;
      // 16.12.2026 – bodovanje pitanja sa više tačnih odgovora (migracija 008); bez izbora važi strogo, kao i do sada
      const nacin = b.vise_nacin === undefined ? 'strogo' : b.vise_nacin;
      const kazna = b.vise_kazna === undefined ? 100 : ceoBroj(b.vise_kazna, 0, 300);
      if (!['strogo', 'delimicno'].includes(nacin) || kazna === null) {
        return lose(res, 400, 'lose_bodovanje', 'Izaberi način bodovanja; oduzimanje je od 0 do 300 %.');
      }
      // 16.12.2026 – ograničeno vreme rada u minutima; bez njega nema ograničenja
      const vreme = b.vreme_min === undefined || b.vreme_min === null ? null : ceoBroj(b.vreme_min, 1, 240);
      if (vreme === null && b.vreme_min !== undefined && b.vreme_min !== null) {
        return lose(res, 400, 'lose_vreme', 'Vreme rada je od 1 do 240 minuta.');
      }
      const p = await prekoracenje(req, { novoTestiranje: true, odeljenjeId: o.id });   // 17.12.2026
      if (p) return preko(res, p);
      const ishod = await baza.uTransakciji(async (q) => {
        await q('SELECT id FROM grupe WHERE id = $1 FOR UPDATE', [o.id]);   // redni broj bez duplih
        const { rows: [{ n }] } = await q(
          'SELECT coalesce(max(redni_broj), 0)::int + 1 AS n FROM testiranja WHERE grupa_id = $1 AND sajt = $2 AND test = $3', [o.id, sajt, b.test]);
        const naziv = `${o.naziv}_${b.test}_${n}`;
        const sifra = procitajSifru(b.sifra, o.naziv, naziv);
        if (!sifra) return null;
        const { rows: [t] } = await q(
          'INSERT INTO testiranja (grupa_id, sajt, test, naslov, redni_broj, naziv, sifra_hes, vise_nacin, vise_kazna, vreme_min) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id',
          [o.id, sajt, b.test, naslov, n, naziv, await hesirajLozinku(sifra, N_SIFRE), nacin, kazna, vreme]
        );
        return { id: t.id, sifra };
      });
      if (!ishod) return lose(res, 400, 'losa_sifra', LOSA_SIFRA);
      res.status(201).json({ testiranje: await ucitajTestiranje(ishod.id), sifra: ishod.sifra });
    } catch (g) { dalje(g); }
  });

  // pregled uživo: svaki broj, da li je ušao i da li je predao
  admin.get('/testiranja/:id', async (req, res, dalje) => {
    try {
      const testiranje = await ucitajTestiranje(idIz(req), req);   // 17.12.2026 – nastavnik samo svoje
      if (!testiranje) return nemaTestiranja(res);
      const { rows } = await baza.query(
        `SELECT c.broj, k.id AS korisnik_id, k.nadimak, u.usao, u.saglasan_odgovori,
                CASE WHEN u.pokusaj_id IS NOT NULL THEN 'predao' WHEN ${preostaloSql('u.usao')} <= 0 THEN 'isteklo' WHEN u.korisnik_id IS NOT NULL THEN 'radi'
                     WHEN p.id IS NOT NULL THEN 'oslobodjen' ELSE 'nije_usao' END AS stanje,
                ${preostaloSql('u.usao')} AS preostalo_s,   -- 16.12.2026 – ograničeno vreme i početak predatog testa
                p.id AS pokusaj_id, p.zapoceto, p.zavrseno, p.poeni, p.max_poeni, p.ocena, p.nastavnik_poeni, p.nastavnik_ocena, p.ocenjeno
           FROM clanstva c JOIN korisnici k ON k.id = c.korisnik_id JOIN testiranja t ON t.id = $1
           LEFT JOIN ulasci u ON u.testiranje_id = $1 AND u.korisnik_id = k.id
           LEFT JOIN LATERAL (SELECT * FROM pokusaji x WHERE x.testiranje_id = $1 AND x.korisnik_id = k.id ORDER BY x.id DESC LIMIT 1) p ON true
          WHERE c.grupa_id = $2 AND c.broj IS NOT NULL ORDER BY c.broj`,
        [testiranje.id, testiranje.odeljenje_id]
      );
      res.json({ testiranje, ucenici: rows.map((x) => ({ ...x, oznaka: x.pokusaj_id ? oznakaPokusaja(testiranje.sajt, x.pokusaj_id) : null })) });
    } catch (g) { dalje(g); }
  });

  admin.post('/testiranja/:id/otvori', async (req, res, dalje) => {
    try {
      const sati = req.body?.sati === undefined ? 2 : ceoBroj(req.body.sati, 1, 8);
      if (!sati) return lose(res, 400, 'losi_sati', 'Testiranje može da bude otvoreno od 1 do 8 sati.');
      // 16.12.2026 – testiranje mora da bude otvoreno bar koliko traje test i još 2 minuta za slanje
      const t = await ucitajTestiranje(idIz(req), req);   // 17.12.2026 – nastavnik samo svoje
      if (!t) return nemaTestiranja(res);
      // 17.12.2026 – nastavnik: najviše 3 istovremeno otvorena testiranja (ovo se ne računa ako je već otvoreno)
      if (vlasnik(req) && !t.otvoreno) {
        const s = await stanjeNastavnika(baza, req.korisnik.id);
        if (s.iskorisceno.otvorenih >= s.ogranicenja.otvorenih) return preko(res, `Istovremeno mogu da budu otvorena najviše ${s.ogranicenja.otvorenih} testiranja. Zatvori neko.`);
      }
      if (t?.vreme_min && sati * 60 < t.vreme_min + 2) {
        return lose(res, 400, 'kratko_otvoreno', `Učenik ima ${t.vreme_min} minuta, pa testiranje otvori na više sati.`);
      }
      const { rows } = await baza.query(
        'UPDATE testiranja SET otvoreno_od = now(), otvoreno_do = now() + make_interval(hours => $2) WHERE id = $1 RETURNING id', [idIz(req) || 0, sati]);
      if (!rows.length) return nemaTestiranja(res);
      res.json({ testiranje: await ucitajTestiranje(rows[0].id) });
    } catch (g) { dalje(g); }
  });

  // sesije učenika se ne brišu: ako se testiranje ponovo otvori, započet test može da se preda
  admin.post('/testiranja/:id/zatvori', async (req, res, dalje) => {
    try {
      if (!(await ucitajTestiranje(idIz(req), req))) return nemaTestiranja(res);   // 17.12.2026 – nastavnik samo svoje
      const { rows } = await baza.query(
        'UPDATE testiranja SET otvoreno_do = least(otvoreno_do, now()) WHERE id = $1 RETURNING id', [idIz(req) || 0]);
      if (!rows.length) return nemaTestiranja(res);
      res.json({ testiranje: await ucitajTestiranje(rows[0].id) });
    } catch (g) { dalje(g); }
  });

  admin.post('/testiranja/:id/sifra', async (req, res, dalje) => {
    try {
      const t = await ucitajTestiranje(idIz(req), req);   // 17.12.2026 – nastavnik samo svoje
      if (!t) return nemaTestiranja(res);
      const sifra = procitajSifru(req.body?.sifra, t.odeljenje, t.naziv);
      if (!sifra) return lose(res, 400, 'losa_sifra', LOSA_SIFRA);
      await baza.query('UPDATE testiranja SET sifra_hes = $2 WHERE id = $1', [t.id, await hesirajLozinku(sifra, N_SIFRE)]);
      await poTestiranju.resetKey(`testiranje:${t.id}`);   // nova šifra – pogrešni pokušaji se broje od početka
      res.json({ sifra });
    } catch (g) { dalje(g); }
  });

  // vraća zauzet broj: učenik mora ponovo da uđe. Predat test ostaje, a ovim se odobrava ponavljanje
  admin.post('/testiranja/:id/oslobodi', async (req, res, dalje) => {
    try {
      const id = idIz(req), korisnik = ceoBroj(Number(req.body?.korisnik_id), 1, 1e15);
      if (!id || !korisnik) return lose(res, 400, 'nepotpuno', 'Izaberi broj učenika.');
      if (!(await ucitajTestiranje(id, req))) return nemaTestiranja(res);   // 17.12.2026 – nastavnik samo svoje
      const oslobodjen = await baza.uTransakciji(async (q) => {
        const { rows } = await q('DELETE FROM ulasci WHERE testiranje_id = $1 AND korisnik_id = $2 RETURNING korisnik_id', [id, korisnik]);
        await q('DELETE FROM sesije WHERE testiranje_id = $1 AND korisnik_id = $2', [id, korisnik]);
        return rows.length > 0;
      });
      if (!oslobodjen) return lose(res, 404, 'nije_zauzet', 'Taj broj nije zauzet.');
      res.json({ ok: true });
    } catch (g) { dalje(g); }
  });

  // samo greškom napravljeno testiranje, u koje niko nije ušao
  admin.delete('/testiranja/:id', async (req, res, dalje) => {
    try {
      const id = idIz(req) || 0;
      if (!(await ucitajTestiranje(id, req))) return nemaTestiranja(res);   // 17.12.2026 – nastavnik samo svoje
      const { rows } = await baza.query(
        `DELETE FROM testiranja t WHERE t.id = $1 AND NOT EXISTS (SELECT 1 FROM ulasci u WHERE u.testiranje_id = t.id)
            AND NOT EXISTS (SELECT 1 FROM pokusaji p WHERE p.testiranje_id = t.id) RETURNING t.id`, [id]);
      if (rows.length) return res.json({ ok: true });
      if (!(await ucitajTestiranje(id))) return nemaTestiranja(res);
      lose(res, 409, 'ima_ucenika', 'U ovo testiranje su učenici već ušli, pa se ne briše. Briše se zajedno sa odeljenjem.');
    } catch (g) { dalje(g); }
  });

  return { javno, admin };
}
