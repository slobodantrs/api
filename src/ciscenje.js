// 10.12.2026 – čišćenje po politici privatnosti (odluka vlasnika u docs/politika_privatnosti_nacrt.md):
// nalog koji se nije prijavio 2 godine briše se zajedno sa rezultatima (ON DELETE CASCADE); admin nalozi se ne diraju.
// Istekle sesije se takođe brišu. Pokreće se pri startu servisa i zatim jednom dnevno (src/server.js).
export const GODINA_BEZ_PRIJAVE = 2;

export async function ocistiStareNaloge(baza) {
  const { rowCount: nalozi } = await baza.query(
    `DELETE FROM korisnici
      WHERE uloga <> 'admin'
        AND coalesce(poslednja_prijava, kreiran) < now() - make_interval(years => $1)`,
    [GODINA_BEZ_PRIJAVE]
  );
  const { rowCount: sesije } = await baza.query('DELETE FROM sesije WHERE istice <= now()');
  return { nalozi, sesije };
}
