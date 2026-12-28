# Recitation API v1

The [OpenAPI 3.1 document](../contracts/openapi.json) describes JSON over HTTPS under `/api/v1`. Run `npm run contracts` after changing [schemas](../server/schema.ts), [observations](../shared/events.ts) or the API surface in [the generator](../contracts/generate.ts). This regenerates the [web client types](../contracts/generated.ts), socket schemas and portable example traces. [The browser transport](../contracts/client.ts) consumes these types. A breaking protocol change needs a new major path.

## REST lifecycle

| Method and suffix | Meaning |
| --- | --- |
| `GET /capabilities` | Inspect connected eligibility, missing gates, tentative rule categories and the validated interruption list. The tutor flag reports separate configuration. It still needs an active, eligible session. |
| `GET /passages/{surah}` | Numbered ayahs, optional unnumbered basmalah and mandatory Tanzil notice. See [edition rules](content.md). |
| `POST /sessions` | Create a connected session and first attempt. Provide an inclusive range, coaching language, mode and explicit consent to assessment. The first success sets a 24-hour guest cookie. |
| `GET /sessions` | Guest history, newest first. Returns an empty list without an active guest. Use the individual report for a live snapshot. |
| `GET /sessions/{id}` | Retrieve one owned session, attempts, evidence and disputes. |
| `POST /sessions/{id}/retry` | Supply the current attempt ID and an ayah within the original range. This drains the old route and creates a linked attempt at that ayah. |
| `POST /sessions/{id}/park` | Send the current attempt ID for an opted-in automatic prompt. To ask about a finding, also send its positive report sequence as `findingSeq`. Finalize and close grading, preserve the session and return the updated report. |
| `POST /sessions/{id}/finish` | Supply the current attempt ID and optional exam peek count. Stop capture first. Calling Finish again for the same final attempt returns the same report. |
| `POST /sessions/{id}/dispute` | Save `dismiss` or `flag` against a finding's event sequence. One choice per finding. |
| `DELETE /sessions/{id}` | Close both audio routes and erase the report. |
| `DELETE /guest` | Stop this guest's streams, remove all owned reports and expire the cookie. |
| `POST /sessions/{id}/tutor` | With the grading socket closed and separate explicit consent, send `consent: true`, an audio and data channel SDP offer and the current attempt ID. Include the same `findingSeq` for a selected question. Apply the returned SDP answer to a fresh WebRTC peer. |
| `POST /sessions/{id}/tutor/prepare` | During a live, explicitly opted-in fast attempt, send `attemptId`, `sdp` and `consent: true`. Apply the returned SDP once. Use only a synthetic silent outbound track. |
| `POST /sessions/{id}/tutor/speak` | After `park` and `session.started`, send `attemptId` and `cueSeq` only. A 204 response accepts a request for one server-selected cue. Verify its audio independently. |
| `DELETE /sessions/{id}/tutor/prepared/{attemptId}` | Cancel only the matching prepared peer. An older attempt cannot close a newer peer. |
| `GET /sessions/{id}/tutor` | Poll every two seconds for active state and an optional retry or reference action. Honor the action once, close the tutor, then return control to the learner. |
| `DELETE /sessions/{id}/tutor` | Close the sideband and voice session. Also destroy the peer and release its microphone locally. |

Every mutation and WebSocket upgrade needs an exact matching `Origin`. Use same-origin credentials. Session IDs in paths identify records. Only the server-issued HttpOnly `riwaq_guest` cookie authorizes access. No query strings are accepted. API responses are marked `no-store`. All coordinates are 1-based. The passages endpoint never returns a leading unnumbered basmalah in ayah 1. Al-Fatihah 1:1 is numbered.

A connected request body can look like this.

```json
{"surah":1,"from":1,"to":7,"language":"ar-EG","mode":"ayah","consent":true}
```

The client must explicitly explain recipients and collect consent before setting any consent flag. Local practice and the guided demonstration never call these session endpoints.

For a question on an active Nabr review, show the selected word and identify any previous attempt. A learner can select another available finding before consent. Stop capture, send `attemptId` and `findingSeq` to `park`, then check the returned report for withdrawals or interruption before opening the question microphone. Send those same two identifiers to `tutor` with the offer and separate consent. The server checks ownership and resolves the sequence in its own report. Never send diagnosis text, coordinates or recitation audio in a tutor request. A stale selection returns 409. Do not silently retry without `findingSeq`. It is mutually exclusive with the automatic `cueSeq` and is unavailable on prepare or speak.

The selected issue must be eligible in the current attempt. In hands-free Live, an immediately preceding, ended attempt's `cueSeq` is also available if the current attempt explicitly links to it, starts at that ayah and has only alignment or no evidence so far. The retry action requires a user gesture and resumes from the selected ayah. No exam, finished session or disputed issue can supply question context. A separate question requires the tutor capability but no automatic speech opt-in.

The optional capability `arabicCues` advertises experimental one-way voice reminders in Standard Arabic. Voice selection and instructions stay on the server. The validated grading list is still `interruptible`. Only after separate consent, send `arabicCues: true` on a Live coach start. On the first eligible live review finding, coalesce related messages for up to 40 ms. For on-demand corrections, stop the mic immediately, even mid-ayah. Park the attempt, recheck the updated events and send `cueSeq` alongside `attemptId`, `consent: true` and the WebRTC offer to the tutor endpoint. The server rejects disputed, stale, invented and repeated prompts. A recorded attempt `cueSeq` means a one-shot request was reserved, not that speech played. Omit the field for a separately authorized question. Use Retry for any subsequent capture after parking.

With the additional `fastCues` capability, a user may opt in to **both** `arabicCues: true` and `fastCues: true`. Explain that keeping the connection ready incurs charges even in silence. Prepare once after the grading socket becomes ready. Keep the live microphone isolated from the voice peer. On a finding, halt grading and local recording, retaining only local input level detection. Park and recheck the report, then use the prepared speak endpoint. Match each segment against the ordered [Arabic script](../shared/arabic-cue.ts) before playback. Pause, finish, skip, backgrounding or an error must release the mic and cancel all buffered output. Only the still-running mic may continue automatically through a new retry after successful playback or local interruption. Never silently create an additional connection for the same attempt. Manual Q&A remains separate.

The optional `reportedAtMs` on an event envelope is the server wall clock in milliseconds at receipt of the Nabr finding. It never becomes a stored observation. Use it for alert-to-playback timing only when clocks are synchronized, as on the same Mac. Otherwise measure from client receipt. Exclude Nabr recognition and grading time from this metric.

The optional `localSettings` flag is specific to the [private Mac launcher](keychain.md). The local credential form and its loopback-only endpoint are outside the portable API.

An optional `evidence.articulation` contains a bounded `target` and optional `heard` for a tentative live review at 1:6:2. The [presentation mapping](providers.md#opt-in-arabic-feedback-on-a-private-mac) uses `ta` for ط and `taa` for ت. These fields carry no confidence or grading authority. An absent contrast does not imply a correct reading. Keep the word intact and never map a phoneme index to Arabic text directly.

## Socket protocol

Upgrade to `wss://<same host>/api/v1/sessions/{id}/stream/{attemptId}` once per attempt. No audio subprotocol headers, query secrets or provider credentials are needed. Plain HTTP and WS are limited to loopback development. Use [server frames](../contracts/server-frame.schema.json), [controls](../contracts/control.schema.json) and [observations](../contracts/observation.schema.json).

1. Wait for a JSON `ready` frame matching the attempt. The server waits for a successful upstream acknowledgment. Keep sound-check audio local, discard everything recorded before readiness and never send a backlog.
2. Count **all** client frames sequentially from 1 per socket. Binary frames are exactly 6,448 bytes. Bytes 0 through 3 hold an unsigned big-endian sequence. The following 6,444 bytes are a complete RIFF WAVE packet. Use the canonical 44-byte PCM header, little-endian, one channel, 16,000 Hz, signed 16-bit linear PCM, 3,200 samples. Send every 200 ms at capture speed. Drop a short tail when pausing or finishing.
3. UTF-8 control messages share this sequence. After binary frame 1, a manual boundary might be `{"type":"boundary","seq":2,"ayah":1}`, then `{"type":"pause","seq":3}`. Release the microphone and prevent further packets before playing any local audio. Use `{"type":"resume","seq":4}` only after an explicit gesture, after stopping and draining playback. The next binary frame uses sequence 5.
4. Each JSON `event` carries an independent, monotonically increasing server sequence per session. Check both IDs. A `heard` snapshot replaces pending words. `aligned` gives position only. Neither is persisted. Gaps in stored sequences are normal. Use `timeMs` relative to the attempt and an optional audio span, never a universal duration per count. A provider phoneme index cannot be used as a text offset. Unknown or absent confidence stays unknown.
5. Treat `finding` as tentative. Match rules to the separate lesson catalog. Suppress items with an `ignore` decision, a matching dismissal, or an explicit learner dismissal. A restart dismisses earlier observations at or after its location in the same attempt. No validated grade currently interrupts. The explicitly opted-in Mac experiment can speak a tentative prompt. Only `assessed` carries an explicit assessment. Silence, alignment, end-of-stream and empty results say nothing about correctness.
6. During exam the API withholds all assessment events, including reads and retry responses, until Finish. Every mode blocks additional playback on Finish. Before normal retry or Finish, stop capture and send the REST command without closing the socket prematurely. The server waits up to 2.5 seconds for matching final results, saves the report and closes with code 1000. A natural provider end emits `ended` with the attempt ID. Stop recording and request Finish unless the opted-in client is parking a pending cue at this boundary.
7. For consent withdrawal stop microphone capture, clear unsent audio, send `cancel` with the next sequence and close immediately. A lost socket, provider error or timeout interrupts the attempt. The server records an unassessed gap where possible and sends `lost` before closing when the transport allows. The gap location anchors the interrupted attempt and makes no claim about a particular word. Never infer a grade or start a microphone on recovery. Offer local practice or use Retry after the user requests a new attempt. Never replay old packets.

A stale or forbidden handshake fails before upgrade. A racing or busy join can close with code 1008. A disconnected upstream, invalid packet, overflow or unexpected sequence closes with code 1011 or a transport-level close. REST errors use a short `error` code. Handle 400 for invalid requests, 401 for expired guests, 403 for origin mismatch, 404 for absent or unowned data, 409 for a stale or conflicting attempt, 410 for timeout, 429 for a limit and 503 for an unavailable dependency.

[Deterministic examples](../contracts/examples/) are arrays of simulated observations for cross-platform tests and the demonstration. Their IDs are deliberately fictional. They cannot enter the connected service. No trace is evidence of model accuracy.
