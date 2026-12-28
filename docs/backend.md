# Running the connected service

## Local and connected paths

`npm run dev` starts Vite on 127.0.0.1 port 5173 and Fastify on port 8787. Vite keeps `/api` HTTP and WebSocket requests on the page's origin. No PostgreSQL server or vendor key is needed for reading, local recording and the simulator. A migrated database and operator-confirmed assessment configuration are required for connected recording. The browser can use ordinary text feedback without an OpenAI key.

For local production-mode checks, run `npm run build` then `npm start` and open `http://127.0.0.1:8787`. Leave `PUBLIC_ORIGIN` unset for loopback development. Use one Fastify process. It owns active sockets, per-guest serialization and voice usage counters. Scaling out requires a shared coordination and admission layer first. An interrupted process can lose evidence received since the last saved transition. Treat that attempt as interrupted and start a fresh attempt.

1. Create a private PostgreSQL database and grant the migration role schema creation rights. Set `DATABASE_URL` in an ignored local `.env` or secret manager. Use authenticated TLS for remote database access.
2. Run `npm run migrate`. Numbered SQL files in [server/migrations](../server/migrations/) run in order inside a transaction with a migration lock. Keep earlier files immutable. The runtime role needs CRUD on the guest and session tables. Content ships in the verified import bundle and needs no database seeding.
3. Follow [provider setup](providers.md). Inspect the Nabr account's actual data-use setting and document the chosen setting, purpose, retention terms and who checked it. Set `NABR_PRIVACY_CONFIRMED=true` only after this review. Revoke this flag and restart if the setting changes. No upstream data-use or retention policy was verified by local tests.
4. Check `/api/v1/capabilities`. Configured capabilities indicate preconditions only. Vendor availability, quota and model support must be checked separately. Disabled gates never redirect a connected learner to example data.

## Audio and data boundaries

- The local path keeps clips on the device. Simulated examples use separate IDs and never create a guest. A capabilities request contains no audio.
- Explicitly opted-in grading sends complete 200 ms packets through Fastify to Nabr. Fastify validates framing, enforces the route state and drops the packet after handoff. The server stores minimal reports, including attempt metadata, consent, elapsed audio milliseconds, exam peek count, normalized evidence and disputes. It never stores raw audio, SDP, transcripts, provider URLs or provider tips in PostgreSQL.
- A separate on-demand voice call sends the question over WebRTC to OpenAI. The server creates the session and controls the sideband. It restricts context to the current eligible lesson and verified evidence. The service enforces one active grading or question route per guest across tabs. A separately consented silent correction peer can accompany a grading attempt. The server waits until grading ends before requesting speech. A voice call cannot open during an exam. The browser must independently enforce microphone release and silence on every route change. See [provider notes](providers.md) for usage limits and processing details.
- The 24-hour guest credential is random, HttpOnly, SameSite Strict and Secure on HTTPS. PostgreSQL stores only its digest. Every query includes ownership and expiration. Logout or individual deletion removes corresponding rows. A startup and five-minute sweep removes expired guests and sessions. A stopped service delays cleanup until restart. Operators remain responsible for database backups, access rules, vendor retention, erasure requests and upstream contracts. Browser-local history has separate deletion controls.
- The API limits payloads to 80,000 bytes, sessions to 15 minutes, attempts to 30, retained sessions to 100 per guest and grading connections to 100 per process. The opening socket times out after 12 seconds and a ready socket after 60 seconds without input. A short packet burst is tolerated, sustained fast uploads are refused. API routes have per-IP limits, with stricter limits on starting sessions and tutors. Use the [wire protocol](api.md) for backpressure and failure behavior.

## Operator boundary

This repository does not deploy a public service. For a non-loopback origin, set `PUBLIC_ORIGIN` to the exact HTTPS origin with no path. Terminate TLS on a trusted same-host proxy, preserve Host, replace all incoming forwarding headers including protocol and client IP, support WebSocket upgrades and keep the backend loopback-only. Disable query, cookie, body, SDP, audio and upstream URL logging at every layer. The API rejects requests whose origin or forwarded HTTPS protocol disagrees. Review [Fastify proxy trust](https://fastify.dev/docs/latest/Reference/Server/#trustproxy) before changing this topology. Confirm provider privacy controls and independent abuse and cost limits before external use.

## Verification

- `node --import tsx --test tests/api.test.ts` drives HTTP, actual loopback sockets and controlled providers. No network outside loopback is needed.
- `npm run build` followed by `node --import tsx --test tests/server.browser.ts` checks the generated client and built studio with Playwright Chromium and WebKit. Install both browsers first. These tests use a controlled microphone and simulated provider callbacks against a real Fastify service. They exercise consent, framing, retry, finish, flagging, dismissal, history, review drills and deletion.
- `PG_BIN=/usr/local/opt/postgresql@16/bin node --import tsx --test tests/server.pg.test.ts` exercises migration idempotence, durable updates, guest isolation, deletion and expiry in a disposable cluster. Change the path to your installation's binary directory. Requires a non-root Unix user. This test uses a private temporary socket and never connects to an existing database.
