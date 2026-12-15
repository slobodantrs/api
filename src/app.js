// 10.12.2026 – Express aplikacija (bez pokretanja servera), da bi automatski testovi mogli da je koriste direktno.
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import rateLimit from 'express-rate-limit';
import { zdravlje } from './routes/zdravlje.js';
import { v1 } from './routes/v1.js';

export function napraviAplikaciju({ podesavanja, baza = null, log = console }) {
  const app = express();

  // Render je ispred servisa (proxy) – prava adresa posetioca je u X-Forwarded-For
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use(helmet());
  app.use(express.json({ limit: '100kb' }));

  // CORS: samo tvoji sajtovi smeju da pozivaju servis iz pregledača
  const dozvoljeni = new Set(podesavanja.dozvoljeniDomeni);
  app.use(cors({
    origin(origin, gotovo) {
      // bez Origin zaglavlja (curl, Render provera zdravlja) – dozvoljeno, to nije pregledač sa tuđeg sajta
      if (!origin || dozvoljeni.has(origin)) return gotovo(null, true);
      return gotovo(null, false);
    },
    credentials: true,      // kolačić sesije (faza 2)
    maxAge: 600
  }));

  app.use(rateLimit({
    windowMs: 60 * 1000,
    limit: podesavanja.zahtevaUMinuti,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { greska: 'previse_zahteva', poruka: 'Previše zahteva. Pokušaj ponovo za minut.' }
  }));

  // dnevnik zahteva: metod, putanja, status, trajanje – bez ličnih podataka (bez IP adrese, tela zahteva, kolačića)
  app.use((req, res, dalje) => {
    const pocetak = process.hrtime.bigint();
    // putanja bez upita (?…): u upitu mogu biti podaci korisnika; originalUrl jer se req.path menja u podrutama (/v1)
    const putanja = req.originalUrl.split('?')[0];
    res.on('finish', () => {
      if (putanja === '/health') return;             // Render proverava često – ne zatrpavati dnevnik
      const ms = Number(process.hrtime.bigint() - pocetak) / 1e6;
      log.info(`${req.method} ${putanja} ${res.statusCode} ${ms.toFixed(0)}ms`);
    });
    dalje();
  });

  app.use(zdravlje({ baza, podesavanja }));
  app.use('/v1', v1({ baza, podesavanja }));

  app.use((req, res) => res.status(404).json({ greska: 'ne_postoji', poruka: 'Ova adresa ne postoji.' }));

  // greška u kodu: korisniku samo kratka poruka, detalji u dnevnik
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, dalje) => {
    if (err.type === 'entity.parse.failed') return res.status(400).json({ greska: 'los_json', poruka: 'Neispravan JSON.' });
    if (err.type === 'entity.too.large') return res.status(413).json({ greska: 'preveliko', poruka: 'Zahtev je prevelik.' });
    // 15.12.2026 – ranije: log.error(err); greška baze u poljima detail i where može da sadrži odgovore učenika,
    // pa se u dnevnik upisuju samo vrsta, kod i mesto greške u kodu (bez teksta poruke)
    log.error(`Greška: ${err.name || 'Error'}${err.code ? ' ' + err.code : ''}${err.constraint ? ' (' + err.constraint + ')' : ''}`,
      String(err.stack || '').split('\n').filter((red) => /^\s+at /.test(red)).slice(0, 8).join('\n'));
    res.status(500).json({ greska: 'greska_servera', poruka: 'Greška na serveru.' });
  });

  return app;
}
