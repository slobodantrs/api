// 10.12.2026 – osnovni testovi servisa (faza 1): /health, /v1, CORS, 404, greške, ograničenje zahteva.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { napraviAplikaciju } from '../src/app.js';
import { testPodesavanja, tihLog } from './pomocno.js';

const app = napraviAplikaciju({ podesavanja: testPodesavanja(), log: tihLog });

test('/health odgovara ok', async () => {
  const r = await request(app).get('/health');
  assert.equal(r.status, 200);
  assert.equal(r.body.status, 'ok');
});

test('/health/db bez baze javlja 503', async () => {
  const r = await request(app).get('/health/db');
  assert.equal(r.status, 503);
  assert.equal(r.body.status, 'bez_baze');
});

test('/v1 opisuje servis', async () => {
  const r = await request(app).get('/v1');
  assert.equal(r.status, 200);
  assert.equal(r.body.verzija_api, 1);
  assert.ok(r.body.sajtovi.includes('tehnikavozila.com'));
});

test('nepostojeća adresa vraća 404 kao JSON', async () => {
  const r = await request(app).get('/nema-ovoga');
  assert.equal(r.status, 404);
  assert.equal(r.body.greska, 'ne_postoji');
});

for (const sajt of ['https://svetprogramiranja.com', 'https://simulacije.svetprogramiranja.com', 'https://tehnikavozila.com']) {
  test(`CORS dozvoljava ${sajt}`, async () => {
    const r = await request(app).get('/v1').set('Origin', sajt);
    assert.equal(r.headers['access-control-allow-origin'], sajt);
    assert.equal(r.headers['access-control-allow-credentials'], 'true');
  });
}

test('CORS ne dozvoljava tuđi sajt', async () => {
  const r = await request(app).get('/v1').set('Origin', 'https://tudji-sajt.com');
  assert.equal(r.headers['access-control-allow-origin'], undefined);
});

test('CORS u produkciji ne dozvoljava localhost', async () => {
  const r = await request(app).get('/v1').set('Origin', 'http://localhost:4321');
  assert.equal(r.headers['access-control-allow-origin'], undefined);
});

test('CORS lokalno (razvoj) dozvoljava localhost:4321', async () => {
  const lok = napraviAplikaciju({ podesavanja: testPodesavanja({ NODE_ENV: 'development' }), log: tihLog });
  const r = await request(lok).get('/v1').set('Origin', 'http://localhost:4321');
  assert.equal(r.headers['access-control-allow-origin'], 'http://localhost:4321');
});

test('neispravan JSON vraća 400', async () => {
  const r = await request(app).post('/v1').set('Content-Type', 'application/json').send('{"a":');
  assert.equal(r.status, 400);
  assert.equal(r.body.greska, 'los_json');
});

test('ne otkriva da je Express (x-powered-by)', async () => {
  const r = await request(app).get('/health');
  assert.equal(r.headers['x-powered-by'], undefined);
});

test('dnevnik beleži punu putanju bez upita i bez /health', async () => {
  const redovi = [];
  const lg = napraviAplikaciju({ podesavanja: testPodesavanja(), log: { ...tihLog, info: r => redovi.push(r) } });
  await request(lg).get('/v1?nadimak=tajna');
  await request(lg).get('/health');
  assert.equal(redovi.length, 1);
  assert.match(redovi[0], /^GET \/v1 200 \d+ms$/);
});

test('ograničenje zahteva: posle limita 429', async () => {
  const malo = napraviAplikaciju({ podesavanja: testPodesavanja({ RATE_LIMIT_PER_MINUTE: '3' }), log: tihLog });
  for (let i = 0; i < 3; i++) assert.equal((await request(malo).get('/v1')).status, 200);
  const r = await request(malo).get('/v1');
  assert.equal(r.status, 429);
  assert.equal(r.body.greska, 'previse_zahteva');
});
