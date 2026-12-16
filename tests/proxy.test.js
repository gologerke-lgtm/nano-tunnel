import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createProxyServer, matchRoute } from '../src/proxy.js';

test('matchRoute selects longest prefix and optionally strips prefix', () => {
  const routes = [
    { prefix: '/', target: 'http://localhost:3000', stripPrefix: false },
    { prefix: '/api', target: 'http://localhost:4000', stripPrefix: true }
  ];
  const m1 = matchRoute('/api/users', routes);
  assert.equal(m1.route.target, 'http://localhost:4000');
  assert.equal(m1.downstreamPath, '/users');

  const m2 = matchRoute('/about', routes);
  assert.equal(m2.route.target, 'http://localhost:3000');
  assert.equal(m2.downstreamPath, '/about');
});

test('createProxyServer forwards requests, enforces rate limits, and serves /_tunnel stats', async () => {
  const upstream = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, path: req.url, forwardedFor: req.headers['x-forwarded-for'] }));
  });
  await new Promise((r) => upstream.listen(0, r));
  const upstreamUrl = `http://127.0.0.1:${upstream.address().port}`;

  const gateway = createProxyServer({
    routes: [{ prefix: '/svc', target: upstreamUrl, stripPrefix: true }],
    maxRequestsPerMin: 2
  });
  await new Promise((r) => gateway.listen(0, r));
  const base = `http://127.0.0.1:${gateway.address().port}`;

  try {
    const r1 = await fetch(`${base}/svc/hello?x=1`);
    assert.equal(r1.status, 200);
    const d1 = await r1.json();
    assert.equal(d1.path, '/hello?x=1');
    assert.ok(d1.forwardedFor);

    const r2 = await fetch(`${base}/svc/second`);
    assert.equal(r2.status, 200);

    const r3 = await fetch(`${base}/svc/blocked`);
    assert.equal(r3.status, 429);

    const statsRes = await fetch(`${base}/_tunnel/api/stats`);
    const stats = await statsRes.json();
    assert.equal(stats.totalRequests, 3);
    assert.equal(stats.blockedRequests, 1);
  } finally {
    gateway.close();
    upstream.close();
  }
});
