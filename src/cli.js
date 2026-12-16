#!/usr/bin/env node
import { createProxyServer } from './proxy.js';

const [, , cmd, ...args] = process.argv;

function parseArgs(argv) {
  const routes = [];
  let port = Number(process.env.PORT || 4170);
  let rateLimit = 120;

  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--port' && argv[i + 1]) {
      port = Number(argv[++i]);
    } else if (argv[i] === '--rate-limit' && argv[i + 1]) {
      rateLimit = Number(argv[++i]);
    } else if (argv[i] === '--route' && argv[i + 1]) {
      // format: /prefix=http://localhost:4173 or /prefix!=http://localhost:4173 (strip prefix)
      const spec = argv[++i];
      const eqIdx = spec.indexOf('=');
      if (eqIdx === -1) throw new Error(`Invalid --route "${spec}". Expected /prefix=http://host:port`);
      let prefix = spec.slice(0, eqIdx);
      const target = spec.slice(eqIdx + 1);
      const stripPrefix = prefix.endsWith('!');
      if (stripPrefix) prefix = prefix.slice(0, -1);
      routes.push({ prefix, target, stripPrefix });
    }
  }

  if (!routes.length) {
    routes.push(
      { prefix: '/budget', target: 'http://127.0.0.1:4173', stripPrefix: true },
      { prefix: '/uptime', target: 'http://127.0.0.1:4174', stripPrefix: true },
      { prefix: '/cron', target: 'http://127.0.0.1:4175', stripPrefix: true },
      { prefix: '/webhook', target: 'http://127.0.0.1:4176', stripPrefix: true }
    );
  }
  return { port, rateLimit, routes };
}

if (cmd === 'start' || !cmd) {
  const { port, rateLimit, routes } = parseArgs(args);
  const server = createProxyServer({ routes, maxRequestsPerMin: rateLimit });
  server.listen(port, () => {
    console.log(`Nano Tunnel gateway listening on http://localhost:${port}`);
    console.log(`Traffic dashboard: http://localhost:${port}/_tunnel`);
    for (const r of routes) {
      console.log(`  ${r.prefix}${r.stripPrefix ? ' (strip)' : ''} -> ${r.target}`);
    }
  });
} else {
  console.log(`Usage:
  node src/cli.js start [--port 4170] [--rate-limit 120] [--route /api!=http://localhost:3000]`);
}
