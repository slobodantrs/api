// 10.12.2026 – podešavanja servisa; sve dolazi iz promenljivih okruženja (Render „Environment“, lokalno fajl .env).
// Tajne (DATABASE_URL) nikad ne idu u kod ni na GitHub.

const PODRAZUMEVANI_DOMENI = [
  'https://svetprogramiranja.com',
  'https://www.svetprogramiranja.com',
  'https://simulacije.svetprogramiranja.com',
  'https://tehnikavozila.com',
  'https://www.tehnikavozila.com'
];

// lokalni razvoj sajtova (astro dev, python http.server …)
// 11.12.2026 – i port 4322: drugi sajt (npr. tehnikavozila) lokalno u isto vreme kad i svetprogramiranja na 4321
const LOKALNI_DOMENI = ['http://localhost:4321', 'http://127.0.0.1:4321', 'http://localhost:4322', 'http://127.0.0.1:4322'];

function spisak(vrednost) {
  return (vrednost || '').split(',').map(s => s.trim()).filter(Boolean);
}

export function ucitajPodesavanja(env = process.env) {
  const razvoj = env.NODE_ENV !== 'production';
  const dodatni = spisak(env.ALLOWED_ORIGINS);
  return {
    port: Number(env.PORT) || 3000,
    razvoj,
    // ALLOWED_ORIGINS (zarezom razdvojeno) zamenjuje podrazumevani spisak, ako je zadat
    dozvoljeniDomeni: dodatni.length ? dodatni : [...PODRAZUMEVANI_DOMENI, ...(razvoj ? LOKALNI_DOMENI : [])],
    databaseUrl: env.DATABASE_URL || '',
    // koliko zahteva u minuti sme jedna adresa (zaštita od zatrpavanja)
    // 16.12.2026 – 400 (ranije 100): ceo razred izlazi preko iste adrese škole i na početku testiranja ulazi u istom minutu
    zahtevaUMinuti: Number(env.RATE_LIMIT_PER_MINUTE) || 400,
    // 10.12.2026 – faza 2: neuspešne prijave za isti nadimak (15 min) i novi nalozi sa iste adrese (sat)
    pokusajaPrijave: Number(env.LOGIN_ATTEMPTS_PER_15_MIN) || 10,
    registracijaNaSat: Number(env.REGISTRATIONS_PER_HOUR) || 60,
    // 16.12.2026 – ukupno pogrešnih šifara za jedno testiranje u 15 minuta
    pogresnihSifara: Number(env.TEST_PASSWORD_ATTEMPTS_PER_15_MIN) || 300,
    // 17.12.2026 – veličina besplatne baze u MB (zauzeće u admin panelu i zabrana novih odeljenja kod 85 %)
    bazaMb: Number(env.DATABASE_LIMIT_MB) || 512,
    verzija: env.RENDER_GIT_COMMIT ? env.RENDER_GIT_COMMIT.slice(0, 7) : 'lokalno'
  };
}
