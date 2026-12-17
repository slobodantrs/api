// 10.12.2026 – sesije: slučajan token ide u kolačić, a u bazu samo njegov SHA-256 heš.
// Kolačić je „host-only“ (bez Domain): važi samo za api.svetprogramiranja.com, odnosno api.tehnikavozila.com.
// Sajtovi na istom domenu (svetprogramiranja.com, simulacije.…) su za pregledač „isti sajt“, pa ga fetch sa
// credentials: 'include' šalje i uz SameSite=Lax.
import { randomBytes, createHash } from 'node:crypto';

export const IME_KOLACICA = 'sp_sesija';
export const TRAJANJE_DANA = 30;

const hes = token => createHash('sha256').update(token).digest('hex');

// 16.12.2026 – testiranjeId i sati: sesija učenika u testiranju (kraća, sme samo da preda taj test)
export async function napraviSesiju(baza, korisnikId, { testiranjeId = null, sati = TRAJANJE_DANA * 24 } = {}) {
  const token = randomBytes(32).toString('base64url');
  await baza.query(
    `INSERT INTO sesije (token_hes, korisnik_id, istice, testiranje_id) VALUES ($1, $2, now() + make_interval(hours => $3), $4)`,
    [hes(token), korisnikId, sati, testiranjeId]
  );
  return token;
}

export async function korisnikZaToken(baza, token) {
  if (!token || token.length > 100) return null;
  const { rows } = await baza.query(
    // 16.12.2026 – sesija testiranja važi samo dok je testiranje otvoreno i broj zauzet (nastavnik ga nije oslobodio)
    `SELECT k.id, k.nadimak, k.uloga, k.nastavnik_odobren, k.saglasan_odgovori, k.dodeljen,
            k.stanje, k.sajt AS sajt_naloga, (k.vazi_do < current_date) AS istekao,   -- 17.12.2026 – nalog nastavnika
            t.id AS testiranje_id, t.test, t.sajt, t.naslov, g.naziv AS odeljenje, g.smer, c.broj,
            t.redni_broj, t.otvoreno_do, t.vise_nacin, t.vise_kazna,   -- 16.12.2026 – podaci o kontrolnom i bodovanje
            t.vreme_min, ${preostaloSql('u.usao')} AS preostalo_s,
           
            u.saglasan_odgovori AS saglasan_u_testiranju, u.pokusaj_id IS NOT NULL AS predat
       FROM sesije s JOIN korisnici k ON k.id = s.korisnik_id
       LEFT JOIN testiranja t ON t.id = s.testiranje_id
       LEFT JOIN grupe g ON g.id = t.grupa_id
       LEFT JOIN ulasci u ON u.testiranje_id = t.id AND u.korisnik_id = k.id
       LEFT JOIN clanstva c ON c.grupa_id = g.id AND c.korisnik_id = k.id
      WHERE s.token_hes = $1 AND s.istice > now()
        AND (s.testiranje_id IS NULL OR (t.otvoreno_do > now() AND u.korisnik_id IS NOT NULL))`,
    [hes(token)]
  );
  if (!rows[0]) return null;
  const { testiranje_id, test, sajt, naslov, odeljenje, smer, broj, saglasan_u_testiranju, predat, redni_broj, otvoreno_do, vise_nacin, vise_kazna, vreme_min, preostalo_s, ...korisnik } = rows[0];
  korisnik.testiranje = testiranje_id
    ? { id: testiranje_id, test, sajt, naslov, odeljenje, smer, broj, saglasan_odgovori: saglasan_u_testiranju, predat, redni_broj, otvoreno_do, vise_nacin, vise_kazna, vreme_min, preostalo_s } : null;
  return korisnik;
}

export async function obrisiSesiju(baza, token) {
  if (token) await baza.query('DELETE FROM sesije WHERE token_hes = $1', [hes(token)]);
}

// 16.12.2026 – koliko je sekundi ostalo učeniku (t = testiranja, usao = vreme ulaska); NULL kada vreme nije ograničeno.
// Najkasnije 2 minuta pre zatvaranja testiranja, da učenik stigne da pošalje urađeno. Negativno: vreme je isteklo.
export const preostaloSql = (usao) => `CASE WHEN t.vreme_min IS NOT NULL THEN
  floor(extract(epoch FROM least(${usao} + make_interval(mins => t.vreme_min), t.otvoreno_do - interval '2 minutes') - now()))::int END`;

// posle promene lozinke: odjava sa svih drugih uređaja (osimTokena = trenutna sesija ostaje)
export async function obrisiSesijeKorisnika(baza, korisnikId, osimTokena = null) {
  await baza.query(
    'DELETE FROM sesije WHERE korisnik_id = $1 AND token_hes <> $2',
    [korisnikId, osimTokena ? hes(osimTokena) : '']
  );
}

export async function obrisiIsteklo(baza) {
  await baza.query('DELETE FROM sesije WHERE istice <= now()');
}

// kolačići: Express nema čitanje kolačića bez dodatnog paketa, a nama treba samo jedan
export function procitajKolacic(req, ime = IME_KOLACICA) {
  const zaglavlje = req.headers.cookie || '';
  for (const deo of zaglavlje.split(';')) {
    const i = deo.indexOf('=');
    if (i > 0 && deo.slice(0, i).trim() === ime) return decodeURIComponent(deo.slice(i + 1).trim());
  }
  return null;
}

function opcijeKolacica(podesavanja) {
  return { httpOnly: true, secure: !podesavanja.razvoj, sameSite: 'lax', path: '/' };
}

// 16.12.2026 – doZatvaranja: kolačić nestaje kada se zatvori pregledač (testiranje na školskom računaru)
export function postaviKolacic(res, token, podesavanja, { doZatvaranja = false } = {}) {
  res.cookie(IME_KOLACICA, token, { ...opcijeKolacica(podesavanja), ...(doZatvaranja ? {} : { maxAge: TRAJANJE_DANA * 24 * 3600 * 1000 }) });
}

export function obrisiKolacic(res, podesavanja) {
  res.clearCookie(IME_KOLACICA, opcijeKolacica(podesavanja));
}
