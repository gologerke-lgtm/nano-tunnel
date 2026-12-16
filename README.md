# Nano Tunnel

Zero-dependency Node.js HTTP reverse proxy, path-prefix router, per-IP rate limiter, and embedded `/_tunnel` live traffic inspector.

## Quick Start

~~~bash
# Start gateway on http://localhost:4170 (dashboard at http://localhost:4170/_tunnel)
npm start

# Custom routes (! strips the matched path prefix before forwarding)
node src/cli.js start --port 4170 --rate-limit 60 --route /api!=http://localhost:3000

# Run unit and proxy integration tests
npm test
~~~
