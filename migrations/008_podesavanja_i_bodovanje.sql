-- 16.12.2026 – podešavanja sajta (ko vidi dugme „Prikaži odgovore“) i način bodovanja pitanja sa više tačnih odgovora.
-- Samo dodaje tabelu i kolone: postojeća testiranja ostaju na strogom bodovanju, a raniji rezultati se ne menjaju.
-- Napomena: komentar ne sme u isti red posle „;“ (src/migracije.js deli naredbe po „;“ na kraju reda).

-- jedan red = jedno podešavanje jednog sajta; kada reda nema, važi podrazumevana vrednost iz src/routes/podesavanja.js
CREATE TABLE podesavanja (
  sajt      text NOT NULL CHECK (sajt IN ('svetprogramiranja', 'tehnikavozila', 'simulacije')),
  kljuc     text NOT NULL,
  vrednost  text NOT NULL,
  izmenjeno timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (sajt, kljuc)
);

-- strogo: bod samo za sve tačne i nijedan netačan; delimicno: svaki tačan nosi deo boda, a za netačan se oduzima
ALTER TABLE testiranja ADD COLUMN vise_nacin text NOT NULL DEFAULT 'strogo' CHECK (vise_nacin IN ('strogo', 'delimicno'));
-- koliko se oduzima za jedan netačan označen odgovor, u procentima vrednosti jednog tačnog (100 = isto koliko nosi tačan)
ALTER TABLE testiranja ADD COLUMN vise_kazna smallint NOT NULL DEFAULT 100 CHECK (vise_kazna BETWEEN 0 AND 300);

-- osvojeni poeni pri delimičnom bodovanju; prazno = po staroj meri (tačno nosi sve poene, netačno 0)
ALTER TABLE odgovori ADD COLUMN osvojeno numeric(6, 2) CHECK (osvojeno >= 0);
