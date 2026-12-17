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
// 15.12.2026 – predmet, smer, stanje, ID testa, otvaranje odgovora i ocenjivanje (migracija 006):
// GET /ceka (koliko testova čeka ocenu i koji je sledeći), GET /filteri, PUT /pokusaji/:id/ocena
import { KOLONE_STANJA, UPIT_ODGOVORA, brojIzOznake, saOznakom, tekst, ucitajSnimak } from '../sadrzaj.js';

const lose = (res, status, greska, poruka) => res.status(status).json({ greska, poruka });

function idIzPutanje(req) {
  const id = Number(req.params.id);
  return Number.isInteger(id) && id > 0 ? id : null;
}

// 10.12.2026 – filteri za pregled pokušaja: korisnik_id (tačno), nadimak (deo), test (oznaka), od/do (datum, po beogradskom vremenu)
// 11.12.2026 – i sajt
const DATUM = /^\d{4}-\d{2}-\d{2}$/;
// 17.12.2026 – req: nastavnik vidi samo pokušaje iz testiranja svojih odeljenja (nikad lične vežbe učenika)
export const SAMO_NASTAVNIKOVI = 'p.testiranje_id IN (SELECT ti.id FROM testiranja ti JOIN grupe gi ON gi.id = ti.grupa_id WHERE gi.nastavnik_id = ?)';
const nastavnikId = (req) => (req?.korisnik?.uloga === 'nastavnik' ? req.korisnik.id : null);
function filteriPokusaja(upit, req = null) {
  const uslovi = [];
  const vrednosti = [];
  const dodaj = (uslov, v) => { vrednosti.push(v); uslovi.push(uslov.replace('?', `$${vrednosti.length}`)); };
  if (nastavnikId(req)) dodaj(SAMO_NASTAVNIKOVI, nastavnikId(req));
  const id = Number(upit.korisnik_id);
  if (Number.isInteger(id) && id > 0) dodaj('p.korisnik_id = ?', id);
  if (typeof upit.nadimak === 'string' && upit.nadimak.trim()) dodaj("lower(k.nadimak) LIKE '%' || lower(?) || '%'", upit.nadimak.trim().slice(0, 30));
  if (typeof upit.test === 'string' && upit.test.trim()) dodaj('t.oznaka = ?', upit.test.trim().slice(0, 80));
  // 11.12.2026 – sajt (tačna oznaka iz spiska SAJTOVI; nepoznata vrednost se ne uzima u obzir)
  if (SAJTOVI.includes(upit.sajt)) dodaj('t.sajt = ?', upit.sajt);
  // 11.12.2026 – oblast (tačan naziv; stari testovi bez oblasti imaju naslov testa kao oblast)
  if (typeof upit.oblast === 'string' && upit.oblast.trim()) dodaj('coalesce(t.oblast, t.naslov) = ?', upit.oblast.trim().slice(0, 200));
  // 15.12.2026 – predmet i smer (tačan naziv; '-' = bez predmeta / svi smerovi), stanje i ID testa
  const naziv = (v) => (typeof v === 'string' ? v.trim().slice(0, 100) : '');
  if (naziv(upit.predmet) === '-') uslovi.push('t.predmet IS NULL');
  else if (naziv(upit.predmet)) dodaj('t.predmet = ?', naziv(upit.predmet));
  if (naziv(upit.smer) === '-') uslovi.push('coalesce(t.smer, p.smer) IS NULL');
  else if (naziv(upit.smer)) dodaj('coalesce(t.smer, p.smer) = ?', naziv(upit.smer));
  if (upit.stanje === 'ceka') uslovi.push('p.poslato IS NOT NULL AND p.ocenjeno IS NULL');
  if (upit.stanje === 'ocenjen') uslovi.push('p.ocenjeno IS NOT NULL');
  if (upit.stanje === 'sacuvan') uslovi.push('p.poslato IS NULL AND p.ocenjeno IS NULL');
  if (typeof upit.id === 'string' && upit.id.trim()) {
    const broj = brojIzOznake(upit.id);
    if (broj) dodaj('p.id = ?', broj);
    else uslovi.push('false');   // neispravan ID: prazan spisak, a ne svi testovi
  }
  // 16.12.2026 – jedno testiranje ili celo odeljenje (migracija 007)
  if (/^[1-9]\d{0,14}$/.test(upit.testiranje_id || '')) dodaj('p.testiranje_id = ?', Number(upit.testiranje_id));
  if (/^[1-9]\d{0,14}$/.test(upit.odeljenje_id || '')) dodaj('p.korisnik_id IN (SELECT korisnik_id FROM clanstva WHERE grupa_id = ?)', Number(upit.odeljenje_id));
  if (DATUM.test(upit.od || '')) dodaj("(p.zavrseno AT TIME ZONE 'Europe/Belgrade')::date >= ?::date", upit.od);
  if (DATUM.test(upit.do || '')) dodaj("(p.zavrseno AT TIME ZONE 'Europe/Belgrade')::date <= ?::date", upit.do);
  return { gde: uslovi.length ? 'WHERE ' + uslovi.join(' AND ') : '', vrednosti };
}

const UPIT_POKUSAJA = `
  SELECT p.id, p.korisnik_id, coalesce(k.nadimak, '(anonimno)') AS nadimak, t.sajt, t.oznaka AS test, t.naslov, t.jezik, t.verzija,
         coalesce(t.oblast, t.naslov) AS oblast,
         p.zavrseno, p.trajanje_s, p.poeni, p.max_poeni, p.procenat, p.ocena,
         p.testiranje_id, (SELECT x.naziv FROM testiranja x WHERE x.id = p.testiranje_id) AS testiranje, ${KOLONE_STANJA}
    FROM pokusaji p
    JOIN testovi t ON t.id = p.test_id
    LEFT JOIN korisnici k ON k.id = p.korisnik_id`;

// CSV za Excel: ; kao razdvajač (srpska podešavanja), BOM da bi se č ć ž š đ videli ispravno
function csvPolje(v) {
  if (v === null || v === undefined) return '';
  let s = v instanceof Date ? v.toISOString() : String(v);
  // 15.12.2026 – tekst koji počinje znakom formule Excel bi izvršio; apostrof ga ostavlja kao tekst
  if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[;"\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

// 15.12.2026 – u statistici po pitanju važi nastavnikova ocena (bar pola poena = tačno); opisni odgovor koji
// učenik nije procenio ne računa se dok ga nastavnik ne oceni
// 16.12.2026 – i delimično bodovan odgovor (osvojeno) računa se kao tačan ako ima bar pola poena; ranije samo nastavnik_poeni
const TACNO = '(CASE WHEN coalesce(o.nastavnik_poeni, o.osvojeno) IS NULL THEN o.tacno ELSE coalesce(o.nastavnik_poeni, o.osvojeno) * 2 >= o.poeni END)';
const PROCENJENO = '(NOT o.ceka OR o.nastavnik_poeni IS NOT NULL)';
// konačan rezultat: nastavnikova ocena ako postoji, inače automatska
const PROCENAT = '(CASE WHEN p.nastavnik_poeni IS NULL THEN p.procenat ELSE 100 * p.nastavnik_poeni / p.max_poeni END)';

export function admin({ baza }) {
  const r = Router();
  // 17.12.2026 – i nastavnik (samo svoji rezultati, filteriPokusaja); „Korisnici“ samo admin. Ranije: r.use(traziUlogu('admin'));
  r.use('/korisnici', traziUlogu('admin'));
  r.use(traziUlogu('admin', 'nastavnik'));
  // pokušaj koji nastavnik sme da vidi i oceni (admin sve)
  async function dozvoljenPokusaj(req, id) {
    if (!nastavnikId(req)) return true;
    const { rows } = await baza.query(`SELECT 1 FROM pokusaji p WHERE p.id = $1 AND ${SAMO_NASTAVNIKOVI.replace('?', '$2')}`, [id, nastavnikId(req)]);
    return rows.length > 0;
  }

  // katalog testova sa brojem pokušaja i prosekom (za izbor u filteru)
  // 11.12.2026 – i sajt testa; ?sajt= samo testovi jednog sajta
  r.get('/testovi', async (req, res, dalje) => {
    try {
      const sajt = SAJTOVI.includes(req.query.sajt) ? req.query.sajt : '';
      const { rows } = await baza.query(
        // 11.12.2026 – i oblast (stari testovi bez oblasti: naslov testa)
        `SELECT t.id, t.sajt, t.oznaka, t.verzija, t.jezik, t.naslov, t.broj_pitanja, coalesce(t.oblast, t.naslov) AS oblast,
                t.predmet, t.smer,
                count(p.id)::int AS broj_pokusaja,
                round(avg(${PROCENAT}), 1)::float AS prosek_procenat,
                max(p.zavrseno) AS poslednji
           FROM testovi t LEFT JOIN pokusaji p ON p.test_id = t.id
                AND ($2::bigint IS NULL OR ${SAMO_NASTAVNIKOVI.replace('?', '$2')})   -- 17.12.2026 – nastavnik: samo njegovi
          WHERE $1 = '' OR t.sajt = $1
          GROUP BY t.id ORDER BY max(p.zavrseno) DESC NULLS LAST, t.oznaka`,
        [sajt, nastavnikId(req)]
      );
      res.json({ testovi: rows });
    } catch (g) { dalje(g); }
  });

  // „Ko je radio testove“: najnoviji prvi, ?strana= (po 200)
  r.get('/pokusaji', async (req, res, dalje) => {
    try {
      const { gde, vrednosti } = filteriPokusaja(req.query, req);   // 17.12.2026 – i req (nastavnik)
      const strana = Math.max(1, Math.min(1000, Number(req.query.strana) || 1));
      const { rows: [{ ukupno }] } = await baza.query(
        `SELECT count(*)::int AS ukupno FROM pokusaji p JOIN testovi t ON t.id = p.test_id LEFT JOIN korisnici k ON k.id = p.korisnik_id ${gde}`,
        vrednosti
      );
      const { rows } = await baza.query(
        `${UPIT_POKUSAJA} ${gde} ORDER BY p.zavrseno DESC, p.id DESC LIMIT 200 OFFSET ${(strana - 1) * 200}`,
        vrednosti
      );
      res.json({ ukupno, strana, po_strani: 200, pokusaji: rows.map(saOznakom) });
    } catch (g) { dalje(g); }
  });

  r.get('/pokusaji.csv', async (req, res, dalje) => {
    try {
      const { gde, vrednosti } = filteriPokusaja(req.query, req);   // 17.12.2026 – i req (nastavnik)
      const { rows } = await baza.query(`${UPIT_POKUSAJA} ${gde} ORDER BY p.zavrseno DESC, p.id DESC LIMIT 50000`, vrednosti);
      // 11.12.2026 – dodata kolona sajt
      const kolone = ['id', 'nadimak', 'sajt', 'test', 'naslov', 'jezik', 'zavrseno', 'trajanje_s', 'poeni', 'max_poeni', 'procenat', 'ocena',
        // 15.12.2026 – nove kolone su na kraju, da se postojeće ne pomeraju
        'broj', 'predmet', 'smer', 'stanje', 'poslato', 'ocenjeno', 'nastavnik_poeni', 'nastavnik_ocena', 'nastavnik_komentar', 'testiranje'];   // 16.12.2026 – testiranje
      const tekst = '\uFEFF' + [kolone.join(';'), ...rows.map(saOznakom).map((red) => kolone.map((k) => csvPolje(red[k])).join(';'))].join('\r\n') + '\r\n';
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
      if (pokusaj && !(await dozvoljenPokusaj(req, id))) return lose(res, 404, 'ne_postoji', 'Pokušaj ne postoji.');   // 17.12.2026
      if (!pokusaj) return lose(res, 404, 'ne_postoji', 'Pokušaj ne postoji.');
      // 15.12.2026 – i stanje procene, ocena nastavnika po pitanju i snimak odgovora (null kad ga nema)
      const { rows: odgovori } = await baza.query(UPIT_ODGOVORA, [id]);
      res.json({ pokusaj: saOznakom(pokusaj), odgovori, sadrzaj: await ucitajSnimak(baza, id) });
    } catch (g) { dalje(g); }
  });

  // 15.12.2026 – koliko testova čeka ocenu (isti filteri kao /pokusaji) i koji je na redu – prvi poslat; ?osim= preskače otvoreni
  r.get('/ceka', async (req, res, dalje) => {
    try {
      const { gde, vrednosti } = filteriPokusaja({ ...req.query, stanje: 'ceka' }, req);   // 17.12.2026 – i req
      const izvor = 'FROM pokusaji p JOIN testovi t ON t.id = p.test_id LEFT JOIN korisnici k ON k.id = p.korisnik_id';
      const { rows: [{ ukupno }] } = await baza.query(`SELECT count(*)::int AS ukupno ${izvor} ${gde}`, vrednosti);
      const { rows: [s] } = await baza.query(
        `SELECT p.id ${izvor} ${gde} AND p.id <> $${vrednosti.length + 1} ORDER BY p.poslato, p.id LIMIT 1`,
        [...vrednosti, brojIzOznake(req.query.osim) || 0]
      );
      res.json({ ukupno, sledeci: s ? s.id : null });
    } catch (g) { dalje(g); }
  });

  // 15.12.2026 – predmeti i smerovi koji postoje u bazi, za izbor u filterima
  r.get('/filteri', async (req, res, dalje) => {
    try {
      const sajt = SAJTOVI.includes(req.query.sajt) ? req.query.sajt : '';
      const { rows: p } = await baza.query(
        "SELECT DISTINCT predmet FROM testovi WHERE predmet IS NOT NULL AND ($1 = '' OR sajt = $1) ORDER BY predmet", [sajt]);
      const { rows: s } = await baza.query(
        `SELECT DISTINCT coalesce(t.smer, p.smer) AS smer FROM testovi t LEFT JOIN pokusaji p ON p.test_id = t.id
          WHERE coalesce(t.smer, p.smer) IS NOT NULL AND ($1 = '' OR t.sajt = $1) ORDER BY 1`, [sajt]);
      res.json({ predmeti: p.map((x) => x.predmet), smerovi: s.map((x) => x.smer) });
    } catch (g) { dalje(g); }
  });

  // 15.12.2026 – ocena nastavnika (nova ili izmenjena): { poeni, ocena, komentar, pitanja: [{ pitanje, poeni, komentar }] }.
  // Automatska ocena se ne menja. Zbir ne mora da bude jednak zbiru po pitanjima – nastavnik sme da ga promeni.
  r.put('/pokusaji/:id/ocena', async (req, res, dalje) => {
    try {
      const id = idIzPutanje(req);
      if (!id) return lose(res, 400, 'los_id', 'Neispravan broj pokušaja.');
      const { rows: [p] } = await baza.query('SELECT id, max_poeni FROM pokusaji WHERE id = $1', [id]);
      if (p && !(await dozvoljenPokusaj(req, id))) return lose(res, 404, 'ne_postoji', 'Pokušaj ne postoji.');   // 17.12.2026
      if (!p) return lose(res, 404, 'ne_postoji', 'Pokušaj ne postoji.');
      const b = req.body || {};
      const uGranicama = (x, najvise) => typeof x === 'number' && Number.isFinite(x) && x >= 0 && x <= Number(najvise);
      if (!uGranicama(b.poeni, p.max_poeni)) return lose(res, 400, 'losi_poeni', `Poeni moraju biti od 0 do ${Number(p.max_poeni)}.`);
      if (!Number.isInteger(b.ocena) || b.ocena < 1 || b.ocena > 5) return lose(res, 400, 'losa_ocena', 'Ocena mora biti od 1 do 5.');
      const { rows: odgovori } = await baza.query('SELECT pitanje, poeni FROM odgovori WHERE pokusaj_id = $1', [id]);
      const najvise = new Map(odgovori.map((o) => [o.pitanje, o.poeni]));
      const pitanja = b.pitanja === undefined ? [] : b.pitanja;
      if (!Array.isArray(pitanja)) return lose(res, 400, 'losa_pitanja', 'Neispravan spisak pitanja.');
      for (const x of pitanja) {
        if (!x || !najvise.has(x.pitanje) || !uGranicama(x.poeni, najvise.get(x.pitanje))) {
          return lose(res, 400, 'losa_pitanja', 'Neispravni poeni za pitanje.');
        }
        najvise.delete(x.pitanje);   // isto pitanje samo jednom
      }
      await baza.uTransakciji(async (q) => {
        await q(
          `UPDATE pokusaji SET nastavnik_poeni = $2, nastavnik_ocena = $3, nastavnik_komentar = $4, ocenjeno = now(), ocenio_id = $5
            WHERE id = $1`,
          [id, b.poeni, b.ocena, tekst(b.komentar, 1000) || null, req.korisnik.id]
        );
        for (const x of pitanja) {
          await q('UPDATE odgovori SET nastavnik_poeni = $3, nastavnik_komentar = $4 WHERE pokusaj_id = $1 AND pitanje = $2',
            [id, x.pitanje, x.poeni, tekst(x.komentar, 500) || null]);
        }
      });
      const { rows: [posle] } = await baza.query(`${UPIT_POKUSAJA} WHERE p.id = $1`, [id]);
      res.json({ pokusaj: saOznakom(posle) });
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
                sum(CASE WHEN ${TACNO} THEN 1 ELSE 0 END)::int AS tacnih,
                round(100.0 * sum(CASE WHEN ${TACNO} THEN 1 ELSE 0 END) / count(*), 1)::float AS procenat_tacnih
           FROM odgovori o JOIN pokusaji p ON p.id = o.pokusaj_id JOIN testovi t ON t.id = p.test_id
          WHERE t.oznaka = $1 AND ($2 = '' OR t.sajt = $2) AND ${PROCENJENO}
            AND ($3::bigint IS NULL OR ${SAMO_NASTAVNIKOVI.replace('?', '$3')})   -- 17.12.2026 – nastavnik: samo njegovi
          GROUP BY o.pitanje ORDER BY o.pitanje`,
        [test, sajt, nastavnikId(req)]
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
      const { gde, vrednosti } = filteriPokusaja(req.query, req);   // 17.12.2026 – i req (nastavnik)
      const izvor = `FROM pokusaji p JOIN testovi t ON t.id = p.test_id JOIN korisnici k ON k.id = p.korisnik_id ${gde}`;
      const { rows: korisnici } = await baza.query(
        `SELECT k.id, k.nadimak, count(p.id)::int AS broj_pokusaja,
                round(avg(coalesce(p.nastavnik_ocena, p.ocena)), 2)::float AS prosek_ocena,
                round(avg(${PROCENAT}), 1)::float AS prosek_procenat,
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
                sum(CASE WHEN ${TACNO} THEN 1 ELSE 0 END)::int AS tacnih
           FROM odgovori o JOIN pokusaji p ON p.id = o.pokusaj_id JOIN testovi t ON t.id = p.test_id
           JOIN korisnici k ON k.id = p.korisnik_id
           ${gde ? gde + ' AND ' : 'WHERE '}${PROCENJENO}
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
      // 17.12.2026 – ?sajt=: nalog odeljenja samo na sajtu svog odeljenja (isto pravilo kao GET /odeljenja?sajt=);
      // lični nalog ako ima test na tom sajtu ili nema nijedan; admin uvek. Broj testova je tada samo za taj sajt. Bez filtera svi.
      const sajt = SAJTOVI.includes(req.query.sajt) ? req.query.sajt : null;
      const { rows } = await baza.query(
        `SELECT k.id, k.nadimak, k.uloga, k.dodeljen, k.kreiran, k.poslednja_prijava,
                (SELECT count(*)::int FROM pokusaji p JOIN testovi t ON t.id = p.test_id
                  WHERE p.korisnik_id = k.id AND ($2::text IS NULL OR t.sajt = $2)) AS broj_pokusaja
           FROM korisnici k
          WHERE ($1 = '' OR lower(k.nadimak) LIKE '%' || lower($1) || '%')
            AND k.uloga <> 'nastavnik'   -- 17.12.2026 – nastavnici su u delu „Nastavnici“
            AND ($2::text IS NULL OR k.uloga = 'admin'
              OR (k.dodeljen AND EXISTS (SELECT 1 FROM clanstva c JOIN grupe g ON g.id = c.grupa_id WHERE c.korisnik_id = k.id
                    AND (g.sajt IS NULL OR g.sajt = $2 OR EXISTS (SELECT 1 FROM testiranja ti WHERE ti.grupa_id = g.id AND ti.sajt = $2))))
              OR (NOT k.dodeljen AND (NOT EXISTS (SELECT 1 FROM pokusaji p WHERE p.korisnik_id = k.id)
                    OR EXISTS (SELECT 1 FROM pokusaji p JOIN testovi t ON t.id = p.test_id WHERE p.korisnik_id = k.id AND t.sajt = $2))))
          ORDER BY k.kreiran DESC
          LIMIT 500`,
        [trazi, sajt]
      );
      res.json({ korisnici: rows });
    } catch (g) { dalje(g); }
  });

  // nova lozinka za korisnika (učenik nema e-adresu, pa lozinku vraća admin ili, kasnije, nastavnik)
  r.post('/korisnici/:id/lozinka', async (req, res, dalje) => {
    try {
      const id = idIzPutanje(req);
      if (!id) return lose(res, 400, 'los_id', 'Neispravan broj korisnika.');
      const { rows: [k] } = await baza.query('SELECT id, nadimak, dodeljen, uloga FROM korisnici WHERE id = $1', [id]);   // 17.12.2026 – i uloga
      if (!k) return lose(res, 404, 'ne_postoji', 'Korisnik ne postoji.');
      if (k.dodeljen) return lose(res, 409, 'nalog_odeljenja', 'Nalog odeljenja nema lozinku; učenik ulazi šifrom testiranja.');   // 16.12.2026
      if (k.uloga === 'nastavnik') return lose(res, 409, 'nastavnik', 'Nastavniku daj novi kod za ulaz u delu „Nastavnici“.');   // 17.12.2026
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
      // 17.12.2026 – nastavnik se briše u delu „Nastavnici“ (tamo se bira šta biva sa odeljenjima)
      const { rows: [u] } = await baza.query('SELECT uloga FROM korisnici WHERE id = $1', [id]);
      if (u?.uloga === 'nastavnik') return lose(res, 409, 'nastavnik', 'Nastavnika obriši u delu „Nastavnici“.');
      const { rowCount } = await baza.query('DELETE FROM korisnici WHERE id = $1', [id]);
      if (!rowCount) return lose(res, 404, 'ne_postoji', 'Korisnik ne postoji.');
      res.json({ ok: true });
    } catch (g) { dalje(g); }
  });

  return r;
}
