-- 15.12.2026 – slanje testa nastavniku, snimak odgovora i ocenjivanje (docs/kako_je_napravljen.md, koraci 32–38).
-- Samo dodaje kolone i jednu tabelu: stari zahtevi i sajtovi koji ih ne šalju rade bez izmene.
-- Napomena: komentar ne sme u isti red posle „;“ (src/migracije.js deli naredbe po „;“ na kraju reda).

-- predmet i smer su osobine testa (kao sajt i oblast); smer je prazan za testove koji važe za sve smerove
ALTER TABLE testovi ADD COLUMN predmet text;
ALTER TABLE testovi ADD COLUMN smer text;

-- smer koji je učenik izabrao pri slanju testa koji nema svoj smer
ALTER TABLE pokusaji ADD COLUMN smer text;
-- oznaka izrade koju pravi pregledač: ponovljeno slanje istog rezultata ne pravi dupli zapis
ALTER TABLE pokusaji ADD COLUMN kljuc text;
CREATE UNIQUE INDEX pokusaji_kljuc_uq ON pokusaji (korisnik_id, kljuc) WHERE kljuc IS NOT NULL;

-- stanje: poslato je prazno = samo sačuvan; poslato bez ocenjeno = čeka ocenu; ocenjeno = ocenjen
-- automatska ocena (poeni, procenat, ocena) ostaje, a nastavnikova je u posebnim kolonama
ALTER TABLE pokusaji ADD COLUMN poslato timestamptz;
ALTER TABLE pokusaji ADD COLUMN ocenjeno timestamptz;
ALTER TABLE pokusaji ADD COLUMN ocenio_id bigint REFERENCES korisnici (id) ON DELETE SET NULL;
ALTER TABLE pokusaji ADD COLUMN nastavnik_poeni numeric(6, 2) CHECK (nastavnik_poeni >= 0);
ALTER TABLE pokusaji ADD COLUMN nastavnik_ocena smallint CHECK (nastavnik_ocena BETWEEN 1 AND 5);
ALTER TABLE pokusaji ADD COLUMN nastavnik_komentar text CHECK (char_length(nastavnik_komentar) <= 1000);
CREATE INDEX pokusaji_ceka_idx ON pokusaji (poslato) WHERE poslato IS NOT NULL AND ocenjeno IS NULL;

-- ceka: opisni odgovor koji učenik nije sam procenio (tacno je tada false, a u statistiku ulazi tek posle ocene nastavnika)
ALTER TABLE odgovori ADD COLUMN ceka boolean NOT NULL DEFAULT false;
ALTER TABLE odgovori ADD COLUMN nastavnik_poeni numeric(6, 2) CHECK (nastavnik_poeni >= 0);
ALTER TABLE odgovori ADD COLUMN nastavnik_komentar text CHECK (char_length(nastavnik_komentar) <= 500);

-- snimak onoga što je učenik video i odgovorio (pitanja se nasumično izvlače, pa se iz same strane ne može rekonstruisati).
-- Posebna tabela: spiskovi i statistika ne čitaju velike tekstove; briše se zajedno sa pokušajem i nalogom.
CREATE TABLE sadrzaji (
  pokusaj_id bigint PRIMARY KEY REFERENCES pokusaji (id) ON DELETE CASCADE,
  pitanja    jsonb NOT NULL,
  sacuvano   timestamptz NOT NULL DEFAULT now()
);

-- pristanak na čuvanje teksta odgovora (nova vrsta podataka, pa registracija od ranije nije dovoljna)
ALTER TABLE korisnici ADD COLUMN saglasan_odgovori timestamptz;
