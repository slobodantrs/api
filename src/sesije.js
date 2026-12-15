// 10.12.2026 – sesije: slučajan token ide u kolačić, a u bazu samo njegov SHA-256 heš.
// Kolačić je „host-only“ (bez Domain): važi samo za api.svetprogramiranja.com, odnosno api.tehnikavozila.com.
// Sajtovi na istom domenu (svetprogramiranja.com, simulacije.…) su za pregledač „isti sajt“, pa ga fetch sa
// credentials: 'include' šalje i uz SameSite=Lax.
import { randomBytes, createHash } from 'node:crypto';

export const IME_KOLACICA = 'sp_sesija';
export const TRAJANJE_DANA = 30;

const hes = token => createHash('sha256').update(token).digest('hex');

export async function napraviSesiju(baza, korisnikId) {
  const token = randomBytes(32).toString('base64url');
  await baza.query(
    `INSERT INTO sesije (token_hes, korisnik_id, istice) VALUES ($1, $2, now() + make_interval(days => $3))`,
    [hes(token), korisnikId, TRAJANJE_DANA]
  );
  return token;
}

export async function korisnikZaToken(baza, token) {
  if (!token || token.length > 100) return null;
  const { rows } = await baza.query(
    `SELECT k.id, k.nadimak, k.uloga, k.nastavnik_odobren, k.saglasan_odgovori
       FROM sesije s JOIN korisnici k ON k.id = s.korisnik_id
      WHERE s.token_hes = $1 AND s.istice > now()`,
    [hes(token)]
  );
  return rows[0] || null;
}

export async function obrisiSesiju(baza, token) {
  if (token) await baza.query('DELETE FROM sesije WHERE token_hes = $1', [hes(token)]);
}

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

export function postaviKolacic(res, token, podesavanja) {
  res.cookie(IME_KOLACICA, token, { ...opcijeKolacica(podesavanja), maxAge: TRAJANJE_DANA * 24 * 3600 * 1000 });
}

export function obrisiKolacic(res, podesavanja) {
  res.clearCookie(IME_KOLACICA, opcijeKolacica(podesavanja));
}
