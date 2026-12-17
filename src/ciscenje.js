// 10.12.2026 – čišćenje po politici privatnosti (odluka vlasnika u docs/politika_privatnosti_nacrt.md):
// nalog koji se nije prijavio 2 godine briše se zajedno sa rezultatima (ON DELETE CASCADE); admin nalozi se ne diraju.
// Istekle sesije se takođe brišu. Pokreće se pri startu servisa i zatim jednom dnevno (src/server.js).
export const GODINA_BEZ_PRIJAVE = 2;

// 17.12.2026 – nalozi nastavnika (migracija 011, plan svetprogramiranja docs/nalozi_nastavnika_plan.md, odeljci 5 i 7):
//   – odeljenja nastavnika (nalozi učenika, testiranja i rezultati) brišu se 30 dana posle isteka naloga (važi do), ako ga admin ne produži;
//   – nalog nastavnika briše se godinu dana posle isteka, a nalog koji nije aktiviran 30 dana posle isteka koda za ulaz;
//   – kada se zbog 2 godine bez prijave briše nastavnik, prvo se brišu nalozi učenika iz njegovih odeljenja (inače bi ostali bez odeljenja);
//   – dnevnik admin radnji čuva se godinu dana, istekli kodovi za ulaz 30 dana.
export const DANA_DO_BRISANJA_ODELJENJA = 30;
export const DANA_DO_BRISANJA_NASTAVNIKA = 365;
export const DANA_NEAKTIVIRAN = 30;

// nalozi učenika (dodeljeni) iz odeljenja nastavnika koje izabere uslov nad k (korisnici, nastavnik)
const NALOZI_ODELJENJA = (uslov) => `
  DELETE FROM korisnici WHERE dodeljen AND id IN (
    SELECT c.korisnik_id FROM clanstva c JOIN grupe g ON g.id = c.grupa_id JOIN korisnici k ON k.id = g.nastavnik_id
     WHERE k.uloga = 'nastavnik' AND ${uslov})`;
const ISTEKAO_ODELJENJA = `k.vazi_do < current_date - ${DANA_DO_BRISANJA_ODELJENJA}`;
const BEZ_PRIJAVE = `coalesce(k.poslednja_prijava, k.kreiran) < now() - make_interval(years => ${GODINA_BEZ_PRIJAVE})`;

export async function ocistiStareNaloge(baza) {
  // 17.12.2026 – nastavnici (pre opšteg pravila, da nalozi učenika ne ostanu bez odeljenja)
  const { rowCount: ucenika } = await baza.query(NALOZI_ODELJENJA(`(${ISTEKAO_ODELJENJA} OR ${BEZ_PRIJAVE})`));
  const { rowCount: odeljenja } = await baza.query(
    `DELETE FROM grupe g USING korisnici k WHERE k.id = g.nastavnik_id AND k.uloga = 'nastavnik' AND ${ISTEKAO_ODELJENJA}`);
  const { rowCount: nastavnici } = await baza.query(
    `DELETE FROM korisnici k WHERE k.uloga = 'nastavnik' AND (
       k.vazi_do < current_date - ${DANA_DO_BRISANJA_NASTAVNIKA}
       OR (k.stanje = 'ceka_aktivaciju' AND coalesce((SELECT z.istice FROM kodovi_za_ulaz z WHERE z.korisnik_id = k.id), k.kreiran)
            < now() - make_interval(days => ${DANA_NEAKTIVIRAN})))`);
  const { rowCount: dnevnik } = await baza.query("DELETE FROM dnevnik_admina WHERE vreme < now() - interval '1 year'");
  await baza.query(`DELETE FROM kodovi_za_ulaz WHERE istice < now() - make_interval(days => ${DANA_NEAKTIVIRAN})`);
  const { rowCount: nalozi } = await baza.query(
    `DELETE FROM korisnici
      WHERE uloga <> 'admin'
        AND coalesce(poslednja_prijava, kreiran) < now() - make_interval(years => $1)`,
    [GODINA_BEZ_PRIJAVE]
  );
  const { rowCount: sesije } = await baza.query('DELETE FROM sesije WHERE istice <= now()');
  return { nalozi, sesije, nastavnici, odeljenja, ucenika, dnevnik };   // 17.12.2026 – i brojevi za nastavnike
}
