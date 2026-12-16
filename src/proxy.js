import http from 'node:http';
import { URL } from 'node:url';

export class RateLimiter {
  constructor({ maxRequests = 60, windowMs = 60_000 } = {}) {
    this.maxRequests = maxRequests;
    this.windowMs = windowMs;
    this.buckets = new Map();
  }

  allow(ip, now = Date.now()) {
    const entry = this.buckets.get(ip);
    if (!entry || now - entry.windowStart >= this.windowMs) {
      this.buckets.set(ip, { windowStart: now, count: 1 });
      return true;
    }
    if (entry.count >= this.maxRequests) return false;
    entry.count += 1;
    return true;
  }
}

export function matchRoute(pathname, routes) {
  const sorted = [...routes].sort((a, b) => b.prefix.length - a.prefix.length);
  for (const r of sorted) {
    if (pathname === r.prefix || pathname.startsWith(r.prefix.endsWith('/') ? r.prefix : `${r.prefix}/`) || r.prefix === '/') {
      const stripped = r.stripPrefix && r.prefix !== '/' ? pathname.slice(r.prefix.length) || '/' : pathname;
      return { route: r, downstreamPath: stripped.startsWith('/') ? stripped : `/${stripped}` };
    }
  }
  return null;
}

const DASHBOARD_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Nano Tunnel — Reverse Proxy &amp; Traffic Inspector</title>
  <style>
    :root { --bg: #0f172a; --card: #1e293b; --border: #334155; --text: #f8fafc; --muted: #94a3b8; --green: #22c55e; --red: #ef4444; --blue: #38bdf8; }
    * { box-sizing: border-box; font-family: system-ui, -apple-system, sans-serif; }
    body { margin: 0; background: var(--bg); color: var(--text); padding: 24px; max-width: 1040px; margin-inline: auto; }
    header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 20px; }
    h1 { margin: 0; font-size: 1.4rem; }
    button { background: var(--blue); color: #0f172a; font-weight: 600; cursor: pointer; border: none; padding: 8px 12px; border-radius: 8px; }
    .stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 12px; margin-bottom: 18px; }
    .card { background: var(--card); border: 1px solid var(--border); border-radius: 12px; padding: 14px 16px; margin-bottom: 16px; }
    .label { color: var(--muted); font-size: 0.8rem; margin-bottom: 4px; }
    .val { font-size: 1.25rem; font-weight: 700; }
    table { width: 100%; border-collapse: collapse; font-size: 0.9rem; }
    th, td { text-align: left; padding: 9px 8px; border-bottom: 1px solid var(--border); }
    th { color: var(--muted); }
    code { font-family: ui-monospace, monospace; color: var(--blue); }
    .ok { color: var(--green); font-weight: 600; }
    .err { color: var(--red); font-weight: 600; }
  </style>
</head>
<body>
  <header>
    <h1>Nano Tunnel Gateway</h1>
    <button id="refreshBtn">Refresh</button>
  </header>
  <section class="stats" id="stats"></section>
  <section class="card">
    <h3 style="margin-top:0">Configured Routes</h3>
    <table><thead><tr><th>Prefix</th><th>Target</th><th>Strip Prefix</th></tr></thead><tbody id="routes"></tbody></table>
  </section>
  <section class="card">
    <h3 style="margin-top:0">Recent Traffic</h3>
    <table><thead><tr><th>Time</th><th>Method</th><th>Path</th><th>Target</th><th>Status</th><th>Latency</th></tr></thead><tbody id="logs"></tbody></table>
  </section>
  <script>
    async function refresh() {
      const res = await fetch('/_tunnel/api/stats');
      const d = await res.json();
      document.getElementById('stats').innerHTML = [
        ['Total Requests', d.totalRequests],
        ['Rate-Limited (429)', d.blockedRequests],
        ['Upstream Errors', d.upstreamErrors],
        ['Avg Latency', d.avgLatencyMs + ' ms']
      ].map(([l, v]) => '<div class="card"><div class="label">' + l + '</div><div class="val">' + v + '</div></div>').join('');

      document.getElementById('routes').innerHTML = d.routes.map((r) =>
        '<tr><td><code>' + r.prefix + '</code></td><td><code>' + r.target + '</code></td><td>' + (r.stripPrefix ? 'Yes' : 'No') + '</td></tr>'
      ).join('');

      document.getElementById('logs').innerHTML = d.recentLogs.length
        ? d.recentLogs.map((l) => '<tr><td>' + l.timestamp.slice(11, 19) + '</td><td>' + l.method + '</td><td><code>' + l.path +
            '</code></td><td><code>' + l.target + '</code></td><td class="' + (l.status < 400 ? 'ok' : 'err') + '">' + l.status +
            '</td><td>' + l.durationMs + ' ms</td></tr>').join('')
        : '<tr><td colspan="6" class="label">No proxied traffic yet.</td></tr>';
    }
    document.getElementById('refreshBtn').addEventListener('click', refresh);
    refresh();
  </script>
</body>
</html>`;

export function createProxyServer({ routes = [], maxRequestsPerMin = 120 } = {}) {
  const limiter = new RateLimiter({ maxRequests: maxRequestsPerMin, windowMs: 60_000 });
  const metrics = {
    totalRequests: 0,
    blockedRequests: 0,
    upstreamErrors: 0,
    totalLatencyMs: 0,
    recentLogs: []
  };

  function logRequest(entry) {
    metrics.recentLogs.unshift(entry);
    if (metrics.recentLogs.length > 50) metrics.recentLogs.length = 50;
  }

  return http.createServer((req, res) => {
    const start = performance.now();
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

    if (req.method === 'GET' && url.pathname === '/_tunnel') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(DASHBOARD_HTML);
    }
    if (req.method === 'GET' && url.pathname === '/_tunnel/api/stats') {
      const avgLatencyMs = metrics.totalRequests
        ? Math.round((metrics.totalLatencyMs / metrics.totalRequests) * 10) / 10
        : 0;
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ ...metrics, avgLatencyMs, routes }));
    }

    metrics.totalRequests += 1;
    const clientIp = req.socket.remoteAddress || 'unknown';
    if (!limiter.allow(clientIp)) {
      metrics.blockedRequests += 1;
      res.writeHead(429, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'Rate limit exceeded' }));
    }

    const matched = matchRoute(url.pathname, routes);
    if (!matched) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: `No route matched ${url.pathname}` }));
    }

    const targetBase = new URL(matched.route.target);
    const proxyHeaders = {
      ...req.headers,
      host: targetBase.host,
      'x-forwarded-for': clientIp,
      'x-forwarded-proto': 'http'
    };

    const proxyReq = http.request(
      {
        hostname: targetBase.hostname,
        port: targetBase.port || 80,
        method: req.method,
        path: `${matched.downstreamPath}${url.search}`,
        headers: proxyHeaders
      },
      (proxyRes) => {
        const durationMs = Math.round((performance.now() - start) * 10) / 10;
        metrics.totalLatencyMs += durationMs;
        logRequest({
          timestamp: new Date().toISOString(),
          method: req.method,
          path: url.pathname,
          target: matched.route.target,
          status: proxyRes.statusCode || 502,
          durationMs
        });
        res.writeHead(proxyRes.statusCode || 502, proxyRes.headers);
        proxyRes.pipe(res);
      }
    );

    proxyReq.on('error', (err) => {
      metrics.upstreamErrors += 1;
      const durationMs = Math.round((performance.now() - start) * 10) / 10;
      logRequest({
        timestamp: new Date().toISOString(),
        method: req.method,
        path: url.pathname,
        target: matched.route.target,
        status: 502,
        durationMs
      });
      if (!res.headersSent) {
        res.writeHead(502, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: `Upstream unreachable: ${err.message}` }));
      }
    });

    req.pipe(proxyReq);
  });
}
