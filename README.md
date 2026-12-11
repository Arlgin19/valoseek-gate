# valoseek-gate

Human-check gate (tether puzzle) with **server-side** verification, mounted onto a landing with a single `<script>` line.

## What it does

- `g.js` — loader injected into the landing. No valid token -> full-screen overlay with the puzzle.
- `puzzle.html` — the puzzle. On release, sends the round to the server.
- `POST /api/verify` — recomputes the round server-side (target port, release radii, duration, trajectory, per-IP limits) and issues an HMAC token.
- `GET /check?token=` — re-validates a stored token.
- Token: HMAC-SHA256 over IP + User-Agent + issue time, TTL 12 h.

## Run

```
PORT=8899 GATE_SECRET=<long-random> node server.js
```

No dependencies.

## Mount on a landing

```html
<script src="https://<gate-host>/g.js" defer></script>
```

## Deploy (Render)

1. New -> Web Service -> Deploy from a public Git repository -> paste this repo URL.
2. Build command: `npm install` (or leave empty), Start command: `node server.js`.
3. Instance type: Free.
4. Environment: `GATE_SECRET` = long random string.
5. Keep the service awake with a cron ping to `/health` every 10 minutes (free instances sleep after 15 min idle).
