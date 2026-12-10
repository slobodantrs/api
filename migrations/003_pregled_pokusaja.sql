-- 10.12.2026 – faza 3: admin pregled „Ko je radio testove“ – najnoviji pokušaji prvi, i skala ocena uz pokušaj.
CREATE INDEX pokusaji_zavrseno_idx ON pokusaji (zavrseno DESC);

-- naslov testa može da se promeni; uz pokušaj čuvamo skalu po kojoj je ocena izračunata (npr. '50,65,80,90')
ALTER TABLE pokusaji ADD COLUMN skala text;
