-- 10.12.2026 – početne tabele (docs/strategija_web_servis_api.md u projektu svetprogramiranja, odeljak 3).
-- Učenici nemaju e-adresu (odluka 10.12.2026); polje email postoji, ali nije obavezno (nastavnici, stariji korisnici).

-- korisnici: nadimak je jedinstven bez obzira na velika i mala slova
CREATE TABLE korisnici (
  id                bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  nadimak           text NOT NULL CHECK (char_length(nadimak) BETWEEN 3 AND 30),
  lozinka_hes       text NOT NULL,
  uloga             text NOT NULL DEFAULT 'ucenik' CHECK (uloga IN ('ucenik', 'nastavnik', 'admin')),
  nastavnik_odobren boolean NOT NULL DEFAULT false,
  email             text,
  kreiran           timestamptz NOT NULL DEFAULT now(),
  poslednja_prijava timestamptz
);
CREATE UNIQUE INDEX korisnici_nadimak_uq ON korisnici (lower(nadimak));
CREATE UNIQUE INDEX korisnici_email_uq ON korisnici (lower(email)) WHERE email IS NOT NULL;

-- katalog testova: ista oznaka može imati više verzija (kad se pitanja promene, verzija raste)
CREATE TABLE testovi (
  id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  oznaka    text NOT NULL,                         -- npr. 'python_osnove_test'
  verzija   int  NOT NULL DEFAULT 1,
  sajt      text NOT NULL,                         -- npr. 'svetprogramiranja.com'
  jezik     text NOT NULL CHECK (jezik IN ('sr', 'en')),
  naslov    text NOT NULL,
  broj_pitanja int NOT NULL CHECK (broj_pitanja > 0),
  kreiran   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (oznaka, verzija)
);

-- jedan urađen test; korisnik_id je prazan za anonimne rezultate (bez ličnih podataka)
CREATE TABLE pokusaji (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  korisnik_id bigint REFERENCES korisnici (id) ON DELETE CASCADE,
  test_id     bigint NOT NULL REFERENCES testovi (id),
  zavrseno    timestamptz NOT NULL DEFAULT now(),
  trajanje_s  int CHECK (trajanje_s >= 0),
  poeni       numeric(6, 2) NOT NULL CHECK (poeni >= 0),
  max_poeni   numeric(6, 2) NOT NULL CHECK (max_poeni > 0),
  procenat    numeric(5, 2) NOT NULL CHECK (procenat BETWEEN 0 AND 100),
  ocena       smallint NOT NULL CHECK (ocena BETWEEN 1 AND 5)
);
CREATE INDEX pokusaji_korisnik_idx ON pokusaji (korisnik_id, zavrseno DESC);
CREATE INDEX pokusaji_test_idx ON pokusaji (test_id, zavrseno DESC);

-- odgovor na svako pitanje: da li je tačan i iz koje teme (za „najteža pitanja“ i „šta da ponoviš“)
CREATE TABLE odgovori (
  pokusaj_id bigint NOT NULL REFERENCES pokusaji (id) ON DELETE CASCADE,
  pitanje    smallint NOT NULL CHECK (pitanje > 0),
  tema       text,
  tacno      boolean NOT NULL,
  poeni      numeric(6, 2) NOT NULL DEFAULT 0,
  PRIMARY KEY (pokusaj_id, pitanje)
);

-- grupe nastavnika (faza 4) i članstvo učenika
CREATE TABLE grupe (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  nastavnik_id bigint NOT NULL REFERENCES korisnici (id) ON DELETE CASCADE,
  naziv        text NOT NULL,
  kod          text NOT NULL UNIQUE,
  kreirana     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE clanstva (
  grupa_id    bigint NOT NULL REFERENCES grupe (id) ON DELETE CASCADE,
  korisnik_id bigint NOT NULL REFERENCES korisnici (id) ON DELETE CASCADE,
  pridruzen   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (grupa_id, korisnik_id)
);
