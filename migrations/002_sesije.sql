-- 10.12.2026 – faza 2: sesije posle prijave i zapis o prihvatanju pravila.
-- U bazi se čuva samo heš tokena sesije (SHA-256), ne sam token: ako baza procuri, sesije se ne mogu preuzeti.

CREATE TABLE sesije (
  token_hes   text PRIMARY KEY,
  korisnik_id bigint NOT NULL REFERENCES korisnici (id) ON DELETE CASCADE,
  kreirana    timestamptz NOT NULL DEFAULT now(),
  istice      timestamptz NOT NULL
);
CREATE INDEX sesije_korisnik_idx ON sesije (korisnik_id);
CREATE INDEX sesije_istice_idx ON sesije (istice);

-- kada je korisnik pri registraciji potvrdio pravila (nadimak nije pravo ime, pročitana politika privatnosti)
ALTER TABLE korisnici ADD COLUMN prihvatio_pravila timestamptz;
