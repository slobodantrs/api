-- 16.12.2026 – ograničeno vreme rada u testiranju odeljenja i početak rada uz predat test.
-- Samo dodaje kolone: postojeća testiranja ostaju bez ograničenja.
-- Napomena: komentar ne sme u isti red posle „;“ (src/migracije.js deli naredbe po „;“ na kraju reda).

-- koliko minuta učenik ima od svog ulaska (ulasci.usao); prazno = bez ograničenja
ALTER TABLE testiranja ADD COLUMN vreme_min smallint CHECK (vreme_min BETWEEN 1 AND 240);

-- kada je učenik ušao u testiranje; ostaje uz predat test i kada nastavnik oslobodi broj (red u tabeli ulasci se tada briše)
ALTER TABLE pokusaji ADD COLUMN zapoceto timestamptz;
