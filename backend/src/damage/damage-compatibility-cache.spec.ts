import express from 'express';
import request from 'supertest';
import { damageCompatibilityCache } from './damage-compatibility-cache';

describe('capability response cache isolation', () => {
  const makeApp = () => {
    const app = express();
    app.use((_req, res, next) => { res.setHeader('Vary', 'Accept-Encoding, origin'); next(); });
    app.use(damageCompatibilityCache);
    app.use((_req, res) => { res.json({ ok: true }); });
    return app;
  };

  it('merges CORS and existing cache dimensions without duplicate Origin', async () => {
    const result = await request(makeApp()).get('/listings?limit=1');
    expect(result.headers.vary.toLowerCase().split(/,\s*/).sort())
      .toEqual(['accept-encoding', 'origin', 'x-carmazium-damage-schema']);
  });

  it.each(['/listings/my', '/listings/my-purchase-sales', '/auctions/active', '/watchlist',
    '/dealers/purchases/sale', '/damage/listing'])('never publicly caches authenticated route %s', async path => {
    expect((await request(makeApp()).get(path)).headers['cache-control']).toBe('private, no-store');
  });

  it.each(['Authorization', 'Cookie'])('marks an optional-auth response private before %s is verified by guards', async name => {
    const result = await request(makeApp()).get('/listings/saved-car').set(name, name === 'Cookie' ? 'sid=synthetic' : 'Bearer synthetic');
    expect(result.headers['cache-control']).toBe('private, no-store');
  });

  it('isolates mutation acknowledgements and leaves unrelated public responses unchanged', async () => {
    expect((await request(makeApp()).patch('/listings/saved-car')).headers['cache-control']).toBe('private, no-store');
    const other = await request(makeApp()).get('/blog');
    expect(other.headers.vary).toBe('Accept-Encoding, origin');
    expect(other.headers['cache-control']).toBeUndefined();
  });

  it('does not cache activation capabilities, including when a session cookie is present', async () => {
    expect((await request(makeApp()).get('/damage/capabilities')).headers['cache-control']).toBe('no-store');
    expect((await request(makeApp()).get('/damage/capabilities').set('Cookie', 'sid=synthetic')).headers['cache-control'])
      .toBe('private, no-store');
  });
});
