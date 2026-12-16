-- 16.12.2026 – odeljenja, testiranja sa zajedničkom šifrom i ulasci učenika (strategija, odeljak 10; docs/kako_je_napravljen.md, koraci 39–46).
-- Samo dodaje kolone i tabele: postojeći nalozi, sesije i rezultati se ne menjaju.
-- Napomena: komentar ne sme u isti red posle „;“ (src/migracije.js deli naredbe po „;“ na kraju reda).

-- nalog koji je napravio i vodi nastavnik (M46_2026_ucenik7): nema lozinku, ne može na običnu prijavu,
-- a učenik ne može da ga obriše niti da mu postavi lozinku
ALTER TABLE korisnici ADD COLUMN dodeljen boolean NOT NULL DEFAULT false;

-- odeljenje je red u tabeli grupe (iz migracije 001): naziv = M46, kod = M46_2026 (početak nadimka svih naloga odeljenja)
ALTER TABLE grupe ADD COLUMN godina smallint CHECK (godina BETWEEN 2020 AND 2100);
-- smer odeljenja se upisuje uz rezultat testa koji nema svoj smer
ALTER TABLE grupe ADD COLUMN smer text;
-- broj učenika u odeljenju; spisak ko je koji broj postoji samo na papiru kod nastavnika
ALTER TABLE clanstva ADD COLUMN broj smallint CHECK (broj BETWEEN 1 AND 60);
CREATE UNIQUE INDEX clanstva_broj_uq ON clanstva (grupa_id, broj) WHERE broj IS NOT NULL;

-- jedno testiranje: odeljenje radi jedan test; otvoreno je dok je otvoreno_do u budućnosti
CREATE TABLE testiranja (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  grupa_id    bigint NOT NULL REFERENCES grupe (id) ON DELETE CASCADE,
  sajt        text NOT NULL CHECK (sajt IN ('svetprogramiranja', 'tehnikavozila', 'simulacije')),
  test        text NOT NULL,
  naslov      text NOT NULL,
  redni_broj  smallint NOT NULL,
  naziv       text NOT NULL,
  sifra_hes   text NOT NULL,
  napravljeno timestamptz NOT NULL DEFAULT now(),
  otvoreno_od timestamptz,
  otvoreno_do timestamptz,
  UNIQUE (grupa_id, sajt, test, redni_broj)
);
CREATE INDEX testiranja_otvorena_idx ON testiranja (otvoreno_do) WHERE otvoreno_do IS NOT NULL;

-- zauzet broj u testiranju; primarni ključ ne dozvoljava da dva učenika uđu pod istim brojem.
-- „Oslobodi“ briše ovaj red, a već predat test ostaje u tabeli pokusaji
CREATE TABLE ulasci (
  testiranje_id     bigint NOT NULL REFERENCES testiranja (id) ON DELETE CASCADE,
  korisnik_id       bigint NOT NULL REFERENCES korisnici (id) ON DELETE CASCADE,
  usao              timestamptz NOT NULL DEFAULT now(),
  saglasan_odgovori boolean NOT NULL DEFAULT false,
  pokusaj_id        bigint REFERENCES pokusaji (id) ON DELETE SET NULL,
  PRIMARY KEY (testiranje_id, korisnik_id)
);

ALTER TABLE pokusaji ADD COLUMN testiranje_id bigint REFERENCES testiranja (id) ON DELETE SET NULL;
CREATE INDEX pokusaji_testiranje_idx ON pokusaji (testiranje_id) WHERE testiranje_id IS NOT NULL;

-- sesija testiranja sme samo da preda taj test; prazno = obična prijava
ALTER TABLE sesije ADD COLUMN testiranje_id bigint REFERENCES testiranja (id) ON DELETE CASCADE;
