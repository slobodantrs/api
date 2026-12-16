// 10.12.2026 – provera nadimka i lozinke (isto pravilo za registraciju, promenu lozinke i admina).

// slova (i naša: č, ć, ž, š, đ), cifre, _ . - ; bez razmaka, da se nadimak lako izgovori i ukuca na času
const NADIMAK = /^[\p{L}\p{N}_.-]{3,30}$/u;

// nadimci koji bi mogli da zbune (izgledaju kao zvanični nalog)
const REZERVISANI = new Set(['admin', 'administrator', 'nastavnik', 'svetprogramiranja', 'tehnikavozila', 'moderator', 'root', 'sistem']);

export function proveriNadimak(nadimak) {
  if (typeof nadimak !== 'string') return 'Nadimak je obavezan.';
  const n = nadimak.trim();
  if (!NADIMAK.test(n)) return 'Nadimak mora imati 3–30 znakova: slova, cifre, _ . - (bez razmaka).';
  if (REZERVISANI.has(n.toLowerCase())) return 'Taj nadimak nije dozvoljen. Izaberi drugi.';
  // 16.12.2026 – oblik rezervisan za naloge odeljenja (M46_2026_ucenik7)
  if (/_\d{4}_ucenik\d+$/i.test(n)) return 'Taj nadimak nije dozvoljen. Izaberi drugi.';
  return null;
}

export function proveriLozinkuPravila(lozinka, nadimak = '') {
  if (typeof lozinka !== 'string') return 'Lozinka je obavezna.';
  if (lozinka.length < 8) return 'Lozinka mora imati bar 8 znakova.';
  if (lozinka.length > 200) return 'Lozinka može imati najviše 200 znakova.';
  if (nadimak && lozinka.toLowerCase().includes(String(nadimak).trim().toLowerCase())) return 'Lozinka ne sme da sadrži nadimak.';
  return null;
}
