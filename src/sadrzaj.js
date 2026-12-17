// 15.12.2026 – snimak testa (pitanja, ponuđeno, odgovor učenika, tačan odgovor) i zajednički delovi za učenika i admina.
// Iz zahteva se prepisuju samo poznata polja, skraćena na najveću dužinu; sve ostalo se odbacuje.
// Ovaj sadržaj nikad ne ide u dnevnik servera.

export const GRANICE = {
  pitanja: 60, tekst: 600, ponudjeno: 12, opcija: 300, odgovor: 2000, tacan: 1000, objasnjenje: 1000,
  ukupno: 40 * 1024,          // najveća veličina snimka jednog testa (bajtova)
  neposlatih: 100             // za toliko poslednjih neposlatih testova po korisniku čuva se tekst odgovora
};
const TIPOVI = ['jedan', 'vise', 'dopuni', 'opisno'];

// tekst bez upravljačkih znakova (NUL ne može u bazu) i bez prepolovljenog znaka na kraju; uvek običan tekst, ne HTML
export function tekst(v, najvise) {
  if (typeof v !== 'string') return '';
  // eslint-disable-next-line no-control-regex
  return v.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, najvise).toWellFormed();
}

const redniBrojevi = (v, n) =>
  (Array.isArray(v) ? [...new Set(v)].filter((i) => Number.isInteger(i) && i >= 0 && i < n).slice(0, n) : []);

// vraća { pitanja } ili { razlog }; brojevi: pitanja koja postoje u rezultatu (odgovori[].pitanje)
export function procitajSadrzaj(ulaz, brojevi) {
  if (!Array.isArray(ulaz) || !ulaz.length) return { razlog: 'nema' };
  if (ulaz.length > GRANICE.pitanja) return { razlog: 'prevelik' };
  const poznati = new Set(brojevi);
  const pitanja = [];
  for (const p of ulaz) {
    if (!p || !poznati.has(p.pitanje) || !TIPOVI.includes(p.tip)) return { razlog: 'neispravan' };
    poznati.delete(p.pitanje);
    const red = { pitanje: p.pitanje, tip: p.tip, tekst: tekst(p.tekst, GRANICE.tekst) };
    if (p.tip === 'jedan' || p.tip === 'vise') {
      red.ponudjeno = (Array.isArray(p.ponudjeno) ? p.ponudjeno : []).slice(0, GRANICE.ponudjeno).map((o) => tekst(o, GRANICE.opcija));
      red.izabrano = redniBrojevi(p.izabrano, red.ponudjeno.length);
      red.tacno = redniBrojevi(p.tacno, red.ponudjeno.length);
    } else {
      red.odgovor = tekst(p.odgovor, GRANICE.odgovor);
      red.tacan = tekst(p.tacan, GRANICE.tacan);
    }
    const objasnjenje = tekst(p.objasnjenje, GRANICE.objasnjenje);
    if (objasnjenje) red.objasnjenje = objasnjenje;
    pitanja.push(red);
  }
  if (Buffer.byteLength(JSON.stringify(pitanja)) > GRANICE.ukupno) return { razlog: 'prevelik' };
  return { pitanja };
}

// 16.12.2026 – delimično bodovanje pitanja sa više tačnih: svaki tačan nosi 1/broj tačnih, a za svaki netačan označen
// oduzima se kazna (u procentima te vrednosti). Nikad ispod 0 ni iznad 1. Ista računica je u kontrolni_vezba.js na sajtu.
export function deoZaVise(izabrano, tacno, kazna) {
  if (!tacno.length) return 0;
  const pogodaka = izabrano.filter((i) => tacno.includes(i)).length;
  const deo = (pogodaka - (izabrano.length - pogodaka) * kazna / 100) / tacno.length;
  return Math.round(Math.min(1, Math.max(0, deo)) * 100) / 100;
}

// čitljiv ID testa: slova sajta i broj pokušaja, npr. TV-000123 (broj je jedinstven za sva tri sajta)
const SLOVA = { tehnikavozila: 'TV', svetprogramiranja: 'SP', simulacije: 'SIM' };
export const oznakaPokusaja = (sajt, id) => `${SLOVA[sajt] || 'T'}-${String(id).padStart(6, '0')}`;

// 17.12.2026 – snimak bez odgovora učenika: ostaju tekst pitanja, ponuđeni i tačni odgovori (to nisu podaci o učeniku),
// a briše se šta je učenik označio ili napisao. Koristi se u testiranju odeljenja kada učenik nije dao dozvolu,
// da nastavnik ipak vidi pitanja koja ocenjuje. Znak: bez_odgovora = true u svakom pitanju.
export function bezOdgovora(pitanja) {
  return pitanja.map(({ izabrano, odgovor, ...p }) => ({ ...p, bez_odgovora: true }));
}

// „TV-000123“, „tv 123“ ili „123“ → 123; null kada nije ispravno
export function brojIzOznake(v) {
  const m = /^(?:[a-z]{1,3}[\s-]*)?0*([1-9]\d{0,14})$/i.exec(String(v ?? '').trim());
  return m ? Number(m[1]) : null;
}

// polja za stanje, slanje i ocenu (p = pokusaji, t = testovi); dodaju se na kraj spiska kolona u SELECT-u
export const KOLONE_STANJA = `
         t.predmet, coalesce(t.smer, p.smer) AS smer, t.smer IS NULL AS smer_se_bira,
         CASE WHEN p.ocenjeno IS NOT NULL THEN 'ocenjen' WHEN p.poslato IS NOT NULL THEN 'ceka' ELSE 'sacuvan' END AS stanje,
         p.poslato, p.ocenjeno, p.nastavnik_poeni, p.nastavnik_ocena, p.nastavnik_komentar, p.skala,
         (SELECT count(*)::int FROM odgovori x WHERE x.pokusaj_id = p.id AND x.ceka) AS opisnih_bez_procene,
         EXISTS (SELECT 1 FROM sadrzaji s WHERE s.pokusaj_id = p.id
                  AND NOT coalesce((s.pitanja->0->>'bez_odgovora')::boolean, false)) AS ima_odgovore`;   // 17.12.2026 – snimak bez odgovora (bez_odgovora) ne računa se

export const saOznakom = (red) => ({ broj: oznakaPokusaja(red.sajt, red.id), ...red });

export const UPIT_ODGOVORA = `SELECT pitanje, tema, tacno, poeni, osvojeno, ceka, nastavnik_poeni, nastavnik_komentar
    FROM odgovori WHERE pokusaj_id = $1 ORDER BY pitanje`;

export async function ucitajSnimak(baza, id) {
  const { rows: [s] } = await baza.query('SELECT pitanja FROM sadrzaji WHERE pokusaj_id = $1', [id]);
  return s ? s.pitanja : null;   // null: stari pokušaj ili učenik nije dozvolio čuvanje teksta odgovora
}
