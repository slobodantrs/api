-- 11.12.2026 – oblast testa (npr. „Osnovni Python“, „Kočenje“) i nazivi tema za admin pregled po učenicima i temama.
-- Strana testa šalje oblast (data-oblast) i nazive tema (data-tema + data-naziv); test se i dalje sam upisuje
-- pri prvom sačuvanom rezultatu. Stari testovi bez oblasti u pregledu se grupišu po naslovu testa.
ALTER TABLE testovi ADD COLUMN oblast text;
-- teme: {"petlje": "Petlje", ...}
ALTER TABLE testovi ADD COLUMN teme jsonb;
CREATE INDEX odgovori_tema_idx ON odgovori (tema);
