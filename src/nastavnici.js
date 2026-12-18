// 17.12.2026 – nalozi nastavnika: ograničenja (odluka vlasnika 17.12.2026) i zauzeće besplatne baze.
// Plan: svetprogramiranja docs/nalozi_nastavnika_plan.md, odeljci 5 i 10.
import { randomInt } from 'node:crypto';
import { odrediSajt } from './routes/rezultati.js';

// podrazumevana ograničenja; admin ih menja za pojedinog nastavnika (kolone limit_* u korisnici)
export const OGRANICENJA = { odeljenja: 5, po_odeljenju: 40, ucenika: 150, testiranja: 30 };
export const OTVORENIH_TESTIRANJA = 3;   // istovremeno otvorenih testiranja po nastavniku (stalno)
export const NASTAVNIKA_PO_SAJTU = 10;   // aktivnih i onih koji čekaju aktivaciju
export const KOD_DANA = 7;               // koliko dana važi kod za ulaz
export const BAZA_UPOZORENJE = 70;       // % zauzeća: upozorenje u panelu
export const BAZA_STOP = 85;             // % zauzeća: nastavnik ne može da pravi odeljenja ni testiranja

const ZNAKOVI = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';   // bez 0/O i 1/I/L
const grupa = () => Array.from({ length: 4 }, () => ZNAKOVI[randomInt(ZNAKOVI.length)]).join('');
export const noviKod = () => `NAST-${grupa()}-${grupa()}`;
// velika i mala slova, razmaci i crtice nisu bitni pri unosu
export const srediKod = (v) => (typeof v === 'string' ? v.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 30) : '');

// kraj školske godine: 31. 8. (posle 31. 8. – sledeće godine)
export function krajSkolskeGodine(danas = new Date()) {
  const g = danas.getMonth() >= 8 ? danas.getFullYear() + 1 : danas.getFullYear();
  return `${g}-08-31`;
}

export async function zauzeceBaze(baza, podesavanja) {
  const { rows: [{ b }] } = await baza.query('SELECT pg_database_size(current_database())::bigint AS b');
  const mb = Number(b) / 1024 / 1024;
  const najvise = podesavanja?.bazaMb || 512;
  const procenat = Math.round((1000 * mb) / najvise) / 10;
  return { mb: Math.round(mb * 10) / 10, najvise_mb: najvise, procenat, upozorenje: procenat >= BAZA_UPOZORENJE, stop: procenat >= BAZA_STOP };
}

// ograničenja i iskorišćenost za jednog nastavnika
export async function stanjeNastavnika(baza, id) {
  const { rows: [k] } = await baza.query(
    `SELECT k.limit_odeljenja, k.limit_po_odeljenju, k.limit_ucenika, k.limit_testiranja,
            (SELECT count(*)::int FROM grupe g WHERE g.nastavnik_id = k.id) AS odeljenja,
            (SELECT count(*)::int FROM clanstva c JOIN grupe g ON g.id = c.grupa_id WHERE g.nastavnik_id = k.id AND c.broj IS NOT NULL) AS ucenika,
            (SELECT count(*)::int FROM testiranja t JOIN grupe g ON g.id = t.grupa_id
              WHERE g.nastavnik_id = k.id AND t.otvoreno_do IS NOT NULL AND t.otvoreno_do > now()) AS otvorenih
       FROM korisnici k WHERE k.id = $1`, [id]);
  if (!k) return null;
  return {
    ogranicenja: {
      odeljenja: k.limit_odeljenja ?? OGRANICENJA.odeljenja,
      po_odeljenju: k.limit_po_odeljenju ?? OGRANICENJA.po_odeljenju,
      ucenika: k.limit_ucenika ?? OGRANICENJA.ucenika,
      testiranja: k.limit_testiranja ?? OGRANICENJA.testiranja,
      otvorenih: OTVORENIH_TESTIRANJA
    },
    iskorisceno: { odeljenja: k.odeljenja, ucenika: k.ucenika, otvorenih: k.otvorenih }
  };
}

export async function upisiUDnevnik(baza, adminId, radnja, nadimak = null, opis = null) {
  await baza.query('INSERT INTO dnevnik_admina (admin_id, radnja, nadimak, opis) VALUES ($1, $2, $3, $4)',
    [adminId, radnja, nadimak, opis ? String(opis).slice(0, 500) : null]);
}

export const IME_SAJTA = { svetprogramiranja: 'svetprogramiranja.com', tehnikavozila: 'tehnikavozila.com', simulacije: 'simulacije.svetprogramiranja.com' };
// 18.12.2026 – kontakt po sajtu naloga; ranije svuda kontakt@svetprogramiranja.com
export const kontakt = (sajt) => (sajt === 'tehnikavozila' ? 'kontakt@tehnikavozila.com' : 'kontakt@svetprogramiranja.com');

// zašto nalog nastavnika trenutno ne sme da radi (null = sme); k: korisnik iz baze ili sesije, sajt: sajt zahteva
export function zabranaNastavnika(k, sajt) {
  if (k.stanje === 'pauziran') return ['nalog_pauziran', `Nalog nastavnika je pauziran. Javi se adminu na ${kontakt(k.sajt_naloga)}.`];
  if (k.stanje !== 'aktivan') return ['nije_aktiviran', 'Nalog nastavnika još nije aktiviran. Otvori stranu Aktivacija i upiši kod za ulaz.'];
  // 17.12.2026 – i kada se brišu odeljenja (src/ciscenje.js)
  if (k.istekao) return ['nalog_istekao', 'Nalog nastavnika je istekao (kraj školske godine). Javi se adminu da ga produži: 30 dana posle isteka odeljenja i rezultati se automatski brišu.'];
  if (sajt !== k.sajt_naloga) return ['drugi_sajt', `Ovaj nalog nastavnika je za sajt ${IME_SAJTA[k.sajt_naloga] || k.sajt_naloga}.`];
  return null;
}

// za /v1/admin: nastavnik prolazi samo sa aktivnim nalogom i samo na svom sajtu (sajt iz porekla zahteva, kao kod testiranja)
export function proveriNastavnika(req, res, dalje) {
  const k = req.korisnik;
  if (!k || k.uloga !== 'nastavnik' || k.testiranje) return dalje();
  const z = zabranaNastavnika(k, odrediSajt(req.headers.origin, req.query?.sajt ?? req.body?.sajt));
  if (z) return res.status(403).json({ greska: z[0], poruka: z[1] });
  dalje();
}
