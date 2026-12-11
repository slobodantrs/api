// 10.12.2026 – faza 2: admin rute (samo uloga admin).
// GET /korisnici, POST /korisnici/:id/lozinka (nova lozinka za učenika koji je zaboravio), DELETE /korisnici/:id
// 10.12.2026 – faza 3: „Ko je radio testove“ – GET /testovi, /pokusaji, /pokusaji.csv, /pokusaji/:id, /statistika
// 11.12.2026 – GET /pregled (učenici × teme, za kartice i tabelu u bojama); filter oblast; oblast u pokušajima
import { Router } from 'express';
import { hesirajLozinku } from '../lozinke.js';
import { proveriLozinkuPravila } from '../pravila.js';
import { obrisiSesijeKorisnika } from '../sesije.js';
import { traziUlogu } from '../zastita.js';
// 11.12.2026 – filter po sajtu (svetprogramiranja, tehnikavozila, simulacije)
import { SAJTOVI } from './rezultati.js';

const lose = (res, status, greska, poruka) => res.status(status).json({ greska, poruka });

function idIzPutanje(req) {
  const id = Number(req.params.id);
  return Number.isInteger(id) && id > 0 ? id : null;
}

// 10.12.2026 – filteri za pregled pokušaja: korisnik_id (tačno), nadimak (deo), test (oznaka), od/do (datum, po beogradskom vremenu)
// 11.12.2026 – i sajt
const DATUM = /^\d{4}-\d{2}-\d{2}$/;
function filteriPokusaja(upit) {
  const uslovi = [];
  const vrednosti = [];
  const dodaj = (uslov, v) => { vrednosti.push(v); uslovi.push(uslov.replace('?', `$${vrednosti.length}`)); };
  const id = Number(upit.korisnik_id);
  if (Number.isInteger(id) && id > 0) dodaj('p.korisnik_id = ?', id);
  if (typeof upit.nadimak === 'string' && upit.nadimak.trim()) dodaj("lower(k.nadimak) LIKE '%' || lower(?) || '%'", upit.nadimak.trim().slice(0, 30));
  if (typeof upit.test === 'string' && upit.test.trim()) dodaj('t.oznaka = ?', upit.test.trim().slice(0, 80));
  // 11.12.2026 – sajt (tačna oznaka iz spiska SAJTOVI; nepoznata vrednost se ne uzima u obzir)
  if (SAJTOVI.includes(upit.sajt)) dodaj('t.sajt = ?', upit.sajt);
  // 11.12.2026 – oblast (tačan naziv; stari testovi bez oblasti imaju naslov testa kao oblast)
  if (typeof upit.oblast === 'string' && upit.oblast.trim()) dodaj('coalesce(t.oblast, t.naslov) = ?', upit.oblast.trim().slice(0, 200));
  if (DATUM.test(upit.od || '')) dodaj("(p.zavrseno AT TIME ZONE 'Europe/Belgrade')::date >= ?::date", upit.od);
  if (DATUM.test(upit.do || '')) dodaj("(p.zavrseno AT TIME ZONE 'Europe/Belgrade')::date <= ?::date", upit.do);
  return { gde: uslovi.length ? 'WHERE ' + uslovi.join(' AND ') : '', vrednosti };
}

const UPIT_POKUSAJA = `
  SELECT p.id, p.korisnik_id, coalesce(k.nadimak, '(anonimno)') AS nadimak, t.sajt, t.oznaka AS test, t.naslov, t.jezik, t.verzija,
         coalesce(t.oblast, t.naslov) AS oblast,
         p.zavrseno, p.trajanje_s, p.poeni, p.max_poeni, p.procenat, p.ocena
    FROM pokusaji p
    JOIN testovi t ON t.id = p.test_id
    LEFT JOIN korisnici k ON k.id = p.korisnik_id`;

// CSV za Excel: ; kao razdvajač (srpska podešavanja), BOM da bi se č ć ž š đ videli ispravno
function csvPolje(v) {
  if (v === null || v === undefined) return '';
  const s = v instanceof Date ? v.toISOString() : String(v);
  return /[;"\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

export function admin({ baza }) {
  const r = Router();
  r.use(traziUlogu('admin'));

  // katalog testova sa brojem pokušaja i prosekom (za izbor u filteru)
  // 11.12.2026 – i sajt testa; ?sajt= samo testovi jednog sajta
  r.get('/testovi', async (req, res, dalje) => {
    try {
      const sajt = SAJTOVI.includes(req.query.sajt) ? req.query.sajt : '';
      const { rows } = await baza.query(
        // 11.12.2026 – i oblast (stari testovi bez oblasti: naslov testa)
        `SELECT t.id, t.sajt, t.oznaka, t.verzija, t.jezik, t.naslov, t.broj_pitanja, coalesce(t.oblast, t.naslov) AS oblast,
                count(p.id)::int AS broj_pokusaja,
                round(avg(p.procenat), 1)::float AS prosek_procenat,
                max(p.zavrseno) AS poslednji
           FROM testovi t LEFT JOIN pokusaji p ON p.test_id = t.id
          WHERE $1 = '' OR t.sajt = $1
          GROUP BY t.id ORDER BY max(p.zavrseno) DESC NULLS LAST, t.oznaka`,
        [sajt]
      );
      res.json({ testovi: rows });
    } catch (g) { dalje(g); }
  });

  // „Ko je radio testove“: najnoviji prvi, ?strana= (po 200)
  r.get('/pokusaji', async (req, res, dalje) => {
    try {
      const { gde, vrednosti } = filteriPokusaja(req.query);
      const strana = Math.max(1, Math.min(1000, Number(req.query.strana) || 1));
      const { rows: [{ ukupno }] } = await baza.query(
        `SELECT count(*)::int AS ukupno FROM pokusaji p JOIN testovi t ON t.id = p.test_id LEFT JOIN korisnici k ON k.id = p.korisnik_id ${gde}`,
        vrednosti
      );
      const { rows } = await baza.query(
        `${UPIT_POKUSAJA} ${gde} ORDER BY p.zavrseno DESC, p.id DESC LIMIT 200 OFFSET ${(strana - 1) * 200}`,
        vrednosti
      );
      res.json({ ukupno, strana, po_strani: 200, pokusaji: rows });
    } catch (g) { dalje(g); }
  });

  r.get('/pokusaji.csv', async (req, res, dalje) => {
    try {
      const { gde, vrednosti } = filteriPokusaja(req.query);
      const { rows } = await baza.query(`${UPIT_POKUSAJA} ${gde} ORDER BY p.zavrseno DESC, p.id DESC LIMIT 50000`, vrednosti);
      // 11.12.2026 – dodata kolona sajt
      const kolone = ['id', 'nadimak', 'sajt', 'test', 'naslov', 'jezik', 'zavrseno', 'trajanje_s', 'poeni', 'max_poeni', 'procenat', 'ocena'];
      const tekst = '\uFEFF' + [kolone.join(';'), ...rows.map((red) => kolone.map((k) => csvPolje(red[k])).join(';'))].join('\r\n') + '\r\n';
      res.set('Content-Type', 'text/csv; charset=utf-8');
      res.set('Content-Disposition', 'attachment; filename="pokusaji.csv"');
      res.send(tekst);
    } catch (g) { dalje(g); }
  });

  // jedan pokušaj sa odgovorima na svako pitanje
  r.get('/pokusaji/:id', async (req, res, dalje) => {
    try {
      const id = idIzPutanje(req);
      if (!id) return lose(res, 400, 'los_id', 'Neispravan broj pokušaja.');
      const { rows: [pokusaj] } = await baza.query(`${UPIT_POKUSAJA} WHERE p.id = $1`, [id]);
      if (!pokusaj) return lose(res, 404, 'ne_postoji', 'Pokušaj ne postoji.');
      const { rows: odgovori } = await baza.query(
        'SELECT pitanje, tema, tacno, poeni FROM odgovori WHERE pokusaj_id = $1 ORDER BY pitanje', [id]);
      res.json({ pokusaj, odgovori });
    } catch (g) { dalje(g); }
  });

  // statistika po pitanju za jedan test (?test=oznaka): koliko puta je pitanje tačno urađeno – „najteža pitanja“
  // 11.12.2026 – ?sajt= (ista oznaka testa može da postoji na dva sajta)
  r.get('/statistika', async (req, res, dalje) => {
    try {
      const test = typeof req.query.test === 'string' ? req.query.test.slice(0, 80) : '';
      const sajt = SAJTOVI.includes(req.query.sajt) ? req.query.sajt : '';
      if (!test) return lose(res, 400, 'nema_testa', 'Izaberi test.');
      const { rows } = await baza.query(
        `SELECT o.pitanje, max(o.tema) AS tema, count(*)::int AS odgovora,
                sum(CASE WHEN o.tacno THEN 1 ELSE 0 END)::int AS tacnih,
                round(100.0 * sum(CASE WHEN o.tacno THEN 1 ELSE 0 END) / count(*), 1)::float AS procenat_tacnih
           FROM odgovori o JOIN pokusaji p ON p.id = o.pokusaj_id JOIN testovi t ON t.id = p.test_id
          WHERE t.oznaka = $1 AND ($2 = '' OR t.sajt = $2)
          GROUP BY o.pitanje ORDER BY o.pitanje`,
        [test, sajt]
      );
      res.json({ test, sajt: sajt || null, pitanja: rows });
    } catch (g) { dalje(g); }
  });

  // 11.12.2026 – pregled po učenicima i temama (admin strana, kartice i tabela u bojama).
  // Filteri kao za pokušaje (sajt, oblast, nadimak, od, do). Vraća:
  //   korisnici – po učeniku: broj pokušaja, prosečna ocena i procenat, poslednja aktivnost, oblasti;
  //   teme      – kolone tabele (oblast, tema, naziv), samo teme koje su radili učenici iz filtera;
  //   celije    – po učeniku i temi: koliko odgovora i koliko tačnih.
  r.get('/pregled', async (req, res, dalje) => {
    try {
      const { gde, vrednosti } = filteriPokusaja(req.query);
      const izvor = `FROM pokusaji p JOIN testovi t ON t.id = p.test_id JOIN korisnici k ON k.id = p.korisnik_id ${gde}`;
      const { rows: korisnici } = await baza.query(
        `SELECT k.id, k.nadimak, count(p.id)::int AS broj_pokusaja,
                round(avg(p.ocena), 2)::float AS prosek_ocena,
                round(avg(p.procenat), 1)::float AS prosek_procenat,
                max(p.zavrseno) AS poslednji,
                array_agg(DISTINCT coalesce(t.oblast, t.naslov)) AS oblasti
           ${izvor}
          GROUP BY k.id, k.nadimak
          ORDER BY max(p.zavrseno) DESC
          LIMIT 500`,
        vrednosti
      );
      const { rows: celije } = await baza.query(
        // pitanja bez teme (npr. quiz.js na tehnikavozila) idu u jednu kolonu „ceo test“ (tema '')
        `SELECT p.korisnik_id, coalesce(t.oblast, t.naslov) AS oblast, coalesce(o.tema, '') AS tema,
                CASE WHEN o.tema IS NULL THEN 'ceo test' ELSE max(t.teme ->> o.tema) END AS naziv,
                count(*)::int AS ukupno,
                sum(CASE WHEN o.tacno THEN 1 ELSE 0 END)::int AS tacnih
           FROM odgovori o JOIN pokusaji p ON p.id = o.pokusaj_id JOIN testovi t ON t.id = p.test_id
           JOIN korisnici k ON k.id = p.korisnik_id
           ${gde}
          GROUP BY p.korisnik_id, coalesce(t.oblast, t.naslov), o.tema`,
        vrednosti
      );
      const kolone = new Map();
      for (const c of celije) {
        const kljuc = c.oblast + '\u0000' + c.tema;
        if (!kolone.has(kljuc) || (!kolone.get(kljuc).naziv && c.naziv)) kolone.set(kljuc, { oblast: c.oblast, tema: c.tema, naziv: c.naziv || null });
      }
      const teme = [...kolone.values()].sort((a, b) => a.oblast.localeCompare(b.oblast, 'sr') || (a.naziv || a.tema).localeCompare(b.naziv || b.tema, 'sr'));
      res.json({ korisnici, teme, celije: celije.map(({ naziv, ...c }) => c) });
    } catch (g) { dalje(g); }
  });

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
