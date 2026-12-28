# Provider operation

The core reading, recording and guided practice paths need no accounts. They have no provider fallback or simulated live grade. Switching into network practice requires learner permission. Cloud use can incur charges and requires a configured session store. See [backend setup](backend.md).

## Nabr

Read the [Qurani.ai v2 streaming specification](https://qurani.ai/en/docs/2-advanced-tools/qrc/streaming) before updating the adapter. Use a server key with Nabr access. In the Qurani.ai Dashboard settings inspect **Help improve Nabr** and turn it off for this pilot. Confirm the actual account setting, any applicable processing terms and intended privacy configuration before setting these server variables.

```dotenv
NABR_API_KEY=
NABR_PRIVACY_CONFIRMED=false
```

Set the flag to `true` only after confirmation. The operator must do this for each credential and after any account policy change. The streaming API cannot read or set this preference. This build has no access to a production dashboard. Opting out of improvement does not establish a retention period. Confirm retention separately before collecting audio.

The Riwaq server receives learner audio for grading, passes bounded WAV frames to Qurani.ai, and keeps only scoped progress metadata. The adapter never logs the authenticated URL. Disable request body, upstream URL, WS frame, SDP and authorization-header logging in proxy and monitoring tools as well. Stopping transmission cannot recall already delivered audio. Closing or deleting a local session does not guarantee upstream erasure.

### Evidence and alignment

- `server/providers/nabr.ts` uses a private socket per attempt, v2 MessagePack, explicit Arabic or English, WAV, the selected surah and first ayah, and full grading. Only exit 6 on the start acknowledgment opens the input route. Frames are complete 200 ms mono PCM16LE WAV files at 16 kHz. The adapter bounds audio skew, WS backlog, decoded sizes and startup, silence and finalization windows. Reset accepts matching final feedback for up to two seconds. Reconnect with a fresh attempt after loss. There is no audio replay buffer on the server.
- The upstream protocol provides a starting coordinate. We enforce the selected end locally, ignoring positions outside the range and resetting when another ayah is confirmed. An explicit stop is the most reliable way to mark a short selection because the provider can be several seconds behind. The user must not keep sending audio they do not intend to share.
- `shared/policy.ts` records the expected dimensions of the [provider's Hafs edition](https://github.com/misraj-ai/nabr-client#output). Each of the five public `https://api.qurani.ai/gw/qh/v1/surah/{n}/ar.wordbyword.hafs` responses was checked against the imported word counts at build time. 97 word positions across 25 ayahs are tested against the local text. The first four words of 1:1 are numbered. The four other introductory basmalahs are unnumbered. This cross-check uses coordinates only. The rendered text always comes from [Tanzil](content.md).
- Pending lists replace the previous estimate. An empty pending list clears that layer. Confirmed positions drive alignment. Empty mistake lists carry no assessment. A repeated pending location is ambiguous. A confirmed backward move cancels affected suggestions. When alignment stalls for 12 seconds of frames, the attempt receives an unassessed marker. A learner can restart with a new attempt. Nabr does not provide a dependable explicit signal for every self-correction.
- Skips, substitutions, letter or vowel changes, shaddah, madd, ghunnah, qalqalah, ikhfa, idgham, iqlab and heavy/light sounds are separately categorized as tentative reports. Unknown stable codes go to review. The adapter discards raw tips and transcripts. A generic letter code alone cannot reliably distinguish a vowel change from a consonant change. A provider letter is a phoneme index. The UI may emphasize a whole word only. No validated phoneme mapping exists for the pilot, so a generic madd report at 1:7 cannot identify which vowel changed. Provider defaults for verse ends cannot prove the reader stopped. Confidence, actual count and pause context stay unknown unless independently supplied by an appropriate source. There is no claim about precise tongue positions or complete rule coverage.

### Interruption gate

`shared/policy.ts` is the deterministic decision layer. Only the isolated `exampleTrace` function has access to the internal simulation token. It accepts scenario names alone and always emits example IDs. Live provider calls never receive the token. The guided trace runs pending, alignment, delayed evidence, rejected boundaries, an eligible pause and optional retry events with a virtual clock. Browser voice is restricted to local explanatory prose. An unavailable device voice leaves the caption on screen.

All live rules start in review-only mode. A high numeric confidence, a source-checked lesson, or a recognizable transcript is insufficient. Follow these steps before enabling a rule.

1. Verify the exact provider version, configuration, path, word and phoneme mapping and stop context. Unversioned model changes require revalidation. Pause points within an ayah require separate qualified review.
2. Obtain actual teacher approval for the corresponding lesson revision. Use the [evaluation procedure](evaluation.md) with independent held-out speakers, dual review, enough examples and recorded uncertainty. The initial per-rule interruption precision target is 95%. Document sample sufficiency, acceptable recall, false interruptions per ten minutes and response times. Fixtures do not establish any of these.
3. Review and commit the matching provider mapping, explicit reliable evidence and the exact `validated` policy entry with approval and evaluation records. Add deployment tests for route closure before any speech, source-only replay, interruption cancellation, exam silence and supervision on target devices. These gates still apply to validated grading. The separate Mac experiment below speaks tentative review prompts only.
4. To revoke a rule immediately remove its entry and restart the API. For an emergency stop across all grading routes, remove the key or set the privacy confirmation to false and restart the service. Restarting also disconnects outstanding attempts. Revalidate the rule before reinstating it.

## Opt-in Arabic feedback on a private Mac

This feature is specific to the [Mac launcher](keychain.md). The production validation list stays empty. The user must select Live coach, Nabr and Immediate Standard Arabic voice corrections before starting a session. The server rejects requests in exam, ayah and learn modes. Omit the experimental choice for ordinary review. Remove the saved keys to disconnect providers.

The [selector](../shared/arabic-cue.ts) maps live Nabr v2 Tajweed, shaddah, letter, vowel, omission and substitution findings to fixed, vowelled Standard Arabic suggestions. A genuine unrecognized finding can request a neutral retry. Alignment, silence, a missing match or a poor-quality interval cannot trigger speech. A letter mismatch alone cannot identify a particular sound reliably. The UI shows the complete word. At 1:7 the reminder distinguishes the two vowel sites without attributing the report to either one. Unspecified confidence remains unknown. No generated Quranic demonstration is permitted.

At Al-Fatihah 1:6:2, the [presentation adapter](../server/providers/nabr-detail.ts) recognizes a small set of explicit Arabic explanations in live feedback. The [v2 docs](https://qurani.ai/en/docs/2-advanced-tools/qrc/streaming) identify a phoneme index. It is never a character offset. The [documented example](https://qurani.ai/en/docs/2-advanced-tools/qrc/offline) distinguishes an expected vocalized word in a letter error from the heard text on a substituted word. The localized wording can change. Decisions still use the provider's [stable codes](https://nabrquran.ai/en/error-code-reference). Only a matching template, source word and compatible code can supply a sound contrast. The app stores bounded identifiers, omits the original text and never forwards it to GPT-Live. Older reports cannot be reconstructed from an index.

[Word-specific prompts](../shared/sirat-feedback.ts) distinguish possible substitutions from the reading target. With no specific evidence the card says that the sound is uncertain and describes connected reading. A missing shaddah can refer to only one consonant here. Guidance on the ending vowel and two-count alif applies on a join. See [the solar lām](https://quranpedia.app/books/b11301/s8.html), [articulation](https://quranpedia.app/books/b11301/s6.html), [letter weight](https://quranpedia.app/books/b11301/s7.html) and [natural elongation](https://quranpedia.app/books/b11301/s10.html). These are tentative teaching aids pending teacher review. The original reader and word coordinates remain unchanged.

The client gives simultaneous findings a 40 ms window to arrive. It takes the earliest affected word and prioritizes a specific rule at that word. This deliberately allows a pause during continuous recitation without waiting for an ayah ending. It is a practice interruption and conveys no judgment about appropriate stopping points. Detection can itself lag. The app stops the microphone, sounds a brief local tap, marks the location and displays the suggestion. A restart or withdrawal can cancel the pending prompt. The browser prepares the local silent WebRTC offer while the server finalizes the attempt. Only after both sides confirm the same active finding can an OpenAI call begin. No speech is generated in advance or saved for reuse. The local User Timing measurements named `riwaq:live-finding-to-pause`, `riwaq:live-finding-to-request` and `riwaq:live-finding-to-playback` start on the first eligible browser event. They exclude Nabr processing time and contain no learner data. Findings received only during finalization stay in the report.

The Mac server uses the [saved voice profile](keychain.md#optional-standard-arabic-voice) for corrections in all interface languages and for questions in Standard Arabic. It passes the [custom voice](https://developers.openai.com/api/docs/guides/custom-voices) ID in the session output and its original description in the delivery instructions. Without a profile the server requests [Nader](https://developers.openai.com/api/docs/guides/live-conversations#voice-options), a built-in male Arabic voice with Egyptian influence. In both cases it requests an older male teacher speaking formal Arabic, with explicit qāf and jīm articulation and no regional dialect. Age and accent can vary. Automatic correction calls send a short scripted suggestion, delivery instructions and a synthetic silent WebRTC input track. No learner audio, Quranic text, word coordinates or raw provider message is in this request. The browser buffers the muted reply in memory and checks the output transcript against the script before playback. This adds several seconds. A mismatch, playback restriction or service failure leaves written guidance. Neither the transcript check nor the selected voice guarantees correct pronunciation.

The learner can skip or finish. Tap Repeat ayah or Resume to start a fresh attempt. Each attempt can reserve one correction call, up to 30 per session with a 22-second cap per call. The session still expires after 15 minutes. The tutor endpoint also limits starts to 12 per minute. Manual questions have a separate budget. Billing and upstream retention depend on the provider.

## GPT-Live

Set `OPENAI_API_KEY` on the server with Live access. `OPENAI_LIVE_MODEL` defaults to `gpt-live-1.2`. The pilot also allows `gpt-live-1.1` where available. A key enables the optional tutor for an eligible connected study session. The tutor remains independent of Nabr grading. The learner consents separately to OpenAI before opening a question. The service is unavailable while the grader runs, in an exam, after Finish, or after a usage limit.

The implementation follows the current [WebRTC exchange](https://developers.openai.com/api/docs/guides/voice-webrtc?api=live), [server-side controls](https://developers.openai.com/api/docs/guides/voice-server-controls?api=live), [delegation protocol](https://developers.openai.com/api/docs/guides/live-delegation) and [session lifecycle](https://developers.openai.com/api/docs/guides/live-conversations).

- The browser creates an audio-only peer and an event channel. The server exchanges an SDP offer at `POST /v1/live/sessions` with `store: false` and client delegation. It attaches an authenticated sideband before returning the answer. The API key and upstream ID remain outside the application response. The web client waits for `session.started` before enabling the microphone and playback. The user can speak over the tutor or end it. Closing detaches tracks and cancels playback immediately.
- Voice flows over WebRTC to OpenAI. The sideband returns transcripts and reflected audio to the Riwaq server. Media is ignored there. A rolling maximum of 512 transcript characters supports delegation and is dropped on use or closure. No voice clip, raw tips, question or SDP is written to progress history. `store: false` disables optional session recording for later retrieval. It does not promise zero provider retention.
- `server/providers/tutor.ts` contains the versioned tutor instruction. A source-checked lesson can answer an educational question. No draft or unvalidated finding is passed as a learner verdict. Only a validated, narrowly matched finding associated with a teacher-approved lesson would qualify. A delegation event supplies an identifier. It omits the text of the request. The server selects an allowed action from the current transcript and active session. Ask “ليه هنا مد لازم؟” for an explanation, “شغل المثال” for an available reference or “try again” for a retry request. Unsupported or ambiguous requests use the visible controls. Tool text is returned through commentary or thinking appends. References and retries require the application to handle the action. Generative speech is never a substitute for a reciter. A generated answer cannot be guaranteed verbatim.
- A call closes after 25 seconds without incoming transcript activity or after 90 seconds overall. The server limits voluntary questions to three calls and 180 seconds total per study session. Limits are in memory for this single-process pilot and reset on restart. The sideband issues `session.close` and waits up to two seconds for the terminal event. Final provider usage is uncertain on transport loss. Browser playback and capture are torn down even when the upstream call cannot be confirmed.

## Checks

Default tests make no paid requests. They exercise localhost HTTP and WS peers, mock media tracks and deterministic events.

```sh
node --import tsx --test tests/nabr.test.ts tests/policy.test.ts tests/live*.test.ts
```

The following opt-in checks may cost money. Run one at a time after operator configuration and authorization. The Live check requires Playwright Chromium. It negotiates WebRTC and transmits connection metadata such as ICE candidates. Neither command requests microphone access. Nabr receives one second of digital silence. Live receives a negotiation offer and the tutor context. Both checks cover handshake and closure only.

```sh
node --env-file=.env --import tsx scripts/smoke.ts nabr --confirm
node --env-file=.env --import tsx scripts/smoke.ts live --confirm
```

No paid service check, production retention check, human voice evaluation or physical device validation is implied by the default tests.
