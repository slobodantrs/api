// 10.12.2026 – heš lozinki ugrađenim scrypt-om iz Node.js (bez dodatnih paketa koji se prevode, kao argon2/bcrypt).
// Zapis: scrypt$N$r$p$so$hes (base64url). Parametri su u zapisu, pa se kasnije mogu pojačati bez gubitka starih naloga.
import { scrypt, randomBytes, timingSafeEqual } from 'node:crypto';

const N = 32768;   // 2^15 – oko 32 MB memorije po hešu; dovoljno jako, a ne guši besplatni Render (512 MB)
const R = 8;
const P = 1;
const DUZINA = 32;

function scryptAsync(lozinka, so, n, r, p) {
  return new Promise((resi, odbij) => {
    scrypt(lozinka, so, DUZINA, { N: n, r, p, maxmem: 128 * n * r * 2 }, (g, kljuc) => (g ? odbij(g) : resi(kljuc)));
  });
}

// 16.12.2026 – n: blaži heš za kratkotrajnu šifru testiranja (routes/odeljenja.js); lozinke uvek koriste N
export async function hesirajLozinku(lozinka, n = N) {
  const so = randomBytes(16);
  const kljuc = await scryptAsync(lozinka, so, n, R, P);
  return `scrypt$${n}$${R}$${P}$${so.toString('base64url')}$${kljuc.toString('base64url')}`;
}

export async function proveriLozinku(lozinka, zapis) {
  const delovi = String(zapis || '').split('$');
  if (delovi.length !== 6 || delovi[0] !== 'scrypt') return false;
  const [, n, r, p, so, hes] = delovi;
  const ocekivano = Buffer.from(hes, 'base64url');
  const kljuc = await scryptAsync(lozinka, Buffer.from(so, 'base64url'), Number(n), Number(r), Number(p));
  return kljuc.length === ocekivano.length && timingSafeEqual(kljuc, ocekivano);
}

// za prijavu nepostojećeg nadimka: isti posao kao prava provera, da se po vremenu odgovora ne vidi da li nadimak postoji
let lazniZapis = null;
export async function lazanaProvera(lozinka) {
  if (!lazniZapis) lazniZapis = await hesirajLozinku('nepostojeci-nalog');
  await proveriLozinku(lozinka, lazniZapis);
  return false;
}
