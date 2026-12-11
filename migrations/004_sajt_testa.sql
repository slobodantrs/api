-- 11.12.2026 – polje sajt: sa kog sajta je test (svetprogramiranja, tehnikavozila, simulacije), da se statistika ne meša.
-- Izbor tabele: sajt je osobina TESTA, pa ostaje u tabeli testovi (polje postoji od 001, ali se upisivalo
-- iz tela zahteva kao domen, npr. 'svetprogramiranja.com'). Pokušaj nasleđuje sajt preko test_id, pa nema
-- ponavljanja podatka u svakom pokušaju, a statistika po pitanju je uvek za test jednog sajta.
-- Od sada servis sajt izvodi iz zaglavlja Origin (src/routes/rezultati.js), a ne veruje telu zahteva.

-- kratke oznake umesto domena; svi dosadašnji zapisi su sa svetprogramiranja.com
UPDATE testovi SET sajt = CASE
    WHEN sajt IN ('tehnikavozila.com', 'www.tehnikavozila.com', 'tehnikavozila') THEN 'tehnikavozila'
    WHEN sajt IN ('simulacije.svetprogramiranja.com', 'simulacije') THEN 'simulacije'
    ELSE 'svetprogramiranja'
  END;
ALTER TABLE testovi ALTER COLUMN sajt SET DEFAULT 'svetprogramiranja';
ALTER TABLE testovi ADD CONSTRAINT testovi_sajt_ck CHECK (sajt IN ('svetprogramiranja', 'tehnikavozila', 'simulacije'));

-- ista oznaka testa na dva sajta su dva različita testa (ranije: UNIQUE (oznaka, verzija))
ALTER TABLE testovi DROP CONSTRAINT testovi_oznaka_verzija_key;
ALTER TABLE testovi ADD CONSTRAINT testovi_sajt_oznaka_verzija_key UNIQUE (sajt, oznaka, verzija);
CREATE INDEX testovi_sajt_idx ON testovi (sajt);
