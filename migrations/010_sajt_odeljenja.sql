-- 17.12.2026 – sajt odeljenja: panel svakog sajta prikazuje samo svoja odeljenja (zahtev vlasnika).
-- Samo dodaje kolonu. Postojeća odeljenja dobijaju sajt svog prvog testiranja; odeljenje bez testiranja ostaje bez sajta i vidi se na svim sajtovima.
-- Napomena: komentar ne sme u isti red posle „;“ (src/migracije.js deli naredbe po „;“ na kraju reda).

ALTER TABLE grupe ADD COLUMN sajt text CHECK (sajt IN ('svetprogramiranja', 'tehnikavozila', 'simulacije'));

UPDATE grupe g SET sajt = (SELECT t.sajt FROM testiranja t WHERE t.grupa_id = g.id ORDER BY t.id LIMIT 1) WHERE g.godina IS NOT NULL;
