# Application architecture

This repository uses one npm package and TypeScript configuration for the web app, shared modules, API, contracts and tooling. The default browser path does not depend on a database connection.

## Studio

[The React client](../web/src/main.tsx) manages passage, range, mode, language, theme, review and consent. [Reading](../web/src/Reading.tsx) renders tokens from the pinned edition. Whole-word overlays and inline verse signs remain separate from canonical text. [Lessons](../shared/lessons.ts) holds the applicable rule, retry range, context, valid alternatives, review status and reference selection. The browser never constructs Quranic content from speech.

[The practice controller](../web/src/practice.ts) owns one recording route. A click starts the device after disclosure. A sound check discards its samples. [Capture](../web/src/audio.ts) connects a mono microphone to an [AudioWorklet](../web/src/mic.worker.ts). The [resampler](../web/src/pcm.ts) maintains a fractional clock across buffers and filters before downsampling. Twenty-millisecond PCM blocks support local capture and the meter. Ten complete blocks make a connected WAV frame. Local replay uses a temporary mono AudioBuffer and closes its output context after playback or cancellation. The compiled worklet is embedded in the client bundle so both capture and replay work after loss of connectivity.

Each new attempt has an ID and a parent link. Pause releases tracks and drops the partial outgoing packet. Resume requires a gesture. A connected grading loss closes the route. A new attempt can reconnect. An on-demand tutor uses a separate WebRTC peer after closing the grading route. The additional [hands-free option](providers.md#hands-free-practice) can prepare one silent peer while grading. The server authorizes a voice instruction only after the route ends. [PCM gating](../web/src/cue-audio.ts) releases verified phrases locally. A local onset detector can stop the teacher and start a fresh attempt with the same active microphone. A stopped microphone always needs a new gesture. Exam mode blocks hints, output and automatic corrections. Closing the app or expiring a session cancels pending work. Local history stores metadata only.

## Assessment and coaching

The [generated types](../contracts/generated.ts) describe the application boundary. [Fastify](../server/app.ts) verifies origin and guest identity, and the [service](../server/service.ts) serializes session changes. A [route](../server/stream.ts) owns the grading socket for one attempt. It checks packet shape, time, ordering, route state, deadlines and backpressure. The [PostgreSQL repository](../server/store.ts) scopes reports by owner and expiry. No raw audio is stored in the database.

The [Nabr adapter](../server/providers/nabr.ts) maps upstream words and findings into [assessment observations](../shared/events.ts). The [policy](../shared/policy.ts) decides whether to track, defer, retain for review, report, ignore or interrupt. A word match is position evidence only. The live allowlist is empty. The separate example controller can exercise timed interventions with fictional IDs. Server reports never include simulated data.

[Voice routing](../web/src/live.ts) and [server sideband](../server/providers/live.ts) are separate from the assessor. [The versioned tutor instructions and tools](../server/providers/tutor.ts) limit lesson context and permitted actions. The [guided example](../web/src/guidance.ts) plays bundled English coaching clips or uses an on-device Arabic voice for ordinary guidance. It never opens a provider connection. Leaving for practice stops the cue and still requires separate consent. Real recitation playback uses an authorized recording only.

## Change boundaries

Recheck the source pins and complete content tests before modifying text, tokenization or typography. Rebuild schemas and rerun the browser suite after changing a wire contract. A provider update needs fresh contract checks and teacher-labeled evaluation before any newly validated rule can interrupt. Child accounts, public sharing, classroom roles, billing and native application code are outside this pilot.
