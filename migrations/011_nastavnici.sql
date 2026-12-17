-- 17.12.2026 – nalozi nastavnika (plan: svetprogramiranja docs/nalozi_nastavnika_plan.md, odluke vlasnika 17.12.2026).
-- Samo dodaje tabele i kolone; postojeći nalozi (učenici, admin) ostaju isti, nove kolone su im prazne.
-- Napomena: komentar ne sme u isti red posle „;“ (src/migracije.js deli naredbe po „;“ na kraju reda).

-- škola nastavnika (upisuje admin, da ne bude duplikata)
CREATE TABLE skole (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  naziv       text NOT NULL,
  mesto       text NOT NULL,
  vrsta       text NOT NULL DEFAULT 'osnovna' CHECK (vrsta IN ('osnovna', 'srednja')),
  napravljena timestamptz NOT NULL DEFAULT now(),
  UNIQUE (naziv, mesto)
);

-- podaci nastavnika (samo za ulogu nastavnik); sajt: nalog važi samo na jednom sajtu (odluka 5)
ALTER TABLE korisnici ADD COLUMN ime text;
ALTER TABLE korisnici ADD COLUMN eposta text;
ALTER TABLE korisnici ADD COLUMN predmet text;
ALTER TABLE korisnici ADD COLUMN skola_id bigint REFERENCES skole (id) ON DELETE SET NULL;
ALTER TABLE korisnici ADD COLUMN sajt text CHECK (sajt IN ('svetprogramiranja', 'tehnikavozila', 'simulacije'));
ALTER TABLE korisnici ADD COLUMN stanje text CHECK (stanje IN ('ceka_aktivaciju', 'aktivan', 'pauziran'));
ALTER TABLE korisnici ADD COLUMN vazi_do date;

-- ograničenja po nastavniku; prazno = podrazumevana vrednost iz src/nastavnici.js
ALTER TABLE korisnici ADD COLUMN limit_odeljenja smallint CHECK (limit_odeljenja BETWEEN 0 AND 50);
ALTER TABLE korisnici ADD COLUMN limit_po_odeljenju smallint CHECK (limit_po_odeljenju BETWEEN 1 AND 60);
ALTER TABLE korisnici ADD COLUMN limit_ucenika smallint CHECK (limit_ucenika BETWEEN 0 AND 2000);
ALTER TABLE korisnici ADD COLUMN limit_testiranja smallint CHECK (limit_testiranja BETWEEN 0 AND 500);

-- jednokratni kod za ulaz (aktivacija i zaboravljena lozinka); čuva se samo heš, važi 7 dana
CREATE TABLE kodovi_za_ulaz (
  korisnik_id bigint PRIMARY KEY REFERENCES korisnici (id) ON DELETE CASCADE,
  kod_hes     text NOT NULL,
  istice      timestamptz NOT NULL,
  napravljen  timestamptz NOT NULL DEFAULT now()
);

-- dnevnik admin radnji (bez podataka učenika); nalog na koji se odnosi ostaje zapisan i posle brisanja
CREATE TABLE dnevnik_admina (
  id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  vreme     timestamptz NOT NULL DEFAULT now(),
  admin_id  bigint REFERENCES korisnici (id) ON DELETE SET NULL,
  radnja    text NOT NULL,
  nadimak   text,
  opis      text
);
CREATE INDEX dnevnik_admina_vreme_idx ON dnevnik_admina (vreme DESC);
