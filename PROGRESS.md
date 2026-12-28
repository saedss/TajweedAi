# Riwaq development record

This file is the session handoff. The owner's original Riwaq-Codex-Prompt.md stays outside this public repository. Use [README](README.md) for startup and [the architecture note](docs/architecture.md) for code boundaries.

## Milestones

| Milestone | Implemented and checked locally | Remaining evidence |
| --- | --- | --- |
| 1. Reading and recording | Arabic-first responsive studio, permission and sound check, measured input, capture, replay, retry, finish, history and deletion. | Physical phone, real microphones and headset route changes. |
| 2. Teaching loop | Ayah, live, exam and learn modes. MSA, Egyptian Arabic and English coaching. Six isolated guided traces, three source-checked lessons, local voice or caption, review filters and linked drills. | Qualified review and licensed teaching recitation. |
| 3. Connected services | Versioned API, scoped expiring guests, PostgreSQL, streaming Nabr v2, optional GPT-Live, disputes, usage limits, browser audio gates and five pilot surahs. The private Mac launcher supports Keychain storage and opt-in Arabic voice prompts. | Check provider permissions, dashboard privacy, real protocols, quotas and retention. Production interruption remains disabled for all rules. |
| 4. Verification | Clean install, reproducible contracts, build, deterministic policy tests, isolated PostgreSQL, controlled browser audio, screenshots and offline evaluation tooling. | Human-labeled recordings, per-rule validation and physical-device sign-off. |

## Verification record

Tested on macOS with Node 25.1.0, npm 11.6.2 and pinned Playwright 1.63.0. The source import reproduced the pinned Tanzil checksum and 25 numbered ayahs. Public Qurani.ai word coordinates were compared with the pilot edition. No authenticated assessment or voice call was made.

- A separate temporary checkout of tracked files passed `npm ci`, `npm run contracts`, the PostgreSQL-enabled test command and `npm run build`. The regenerated contracts matched the checked-in files.
- `PG_BIN=/usr/local/opt/postgresql@16/bin npm test` passed 42 tests, including a disposable PostgreSQL 16 cluster. Without PG_BIN the optional database test skips explicitly.
- `npm run test:browser` built the production assets, ran 34 Playwright checks and passed the separate browser-client and studio integrations in Chromium and WebKit. Local fake services and controlled audio replaced vendor accounts and the OS microphone. A scripted voice verified cue timing and suppression. These checks do not establish assessment accuracy.
- Inspected Arabic and English layouts at 375, 768 and 1440 CSS pixels, ink and paper themes, large text, reduced motion, keyboard navigation, landscape and simulated 200% zoom. Screenshots stay local under `test-results/` and selected captures under `artifacts/verified/`. There was no physical iPhone or VoiceOver test.
- Corrected mark crowding at the nonjoining alif boundary of 1:7 without changing the source. Adjusted the phone waveform and navigator, screen zoom and coaching controls. WebKit offline checks drove inline bundling of the worklet and direct PCM buffer replay.
- Verified local startup with no database or vendor configuration. Guest capture and replay work after losing connectivity on an already loaded page. The app does not install a service worker for offline first launch.

## Guided example audio follow-up

- The first English voice enumerated in Chromium on macOS can be a novelty voice. The example now plays two locally bundled English coaching clips with matching captions. [Source notes and checksums](docs/content.md) distinguish these instructions from reciter audio. Arabic uses only local Arabic voices, with a selector, vocalized standard Arabic guidance and a captions-only option. No synthetic Arabic voice is saved.
- The example identifies the local simulation and opens the selected ayah through **Practice this ayah**. Nabr remains opt-in. The start panel explains when GPT-Live becomes available and its separate consent step.
- The build passed, as did 42 backend and domain tests with PostgreSQL, 38 browser cases and the Chromium and WebKit client integrations. After isolating the bundled voice assets for caching, all eight targeted browser cases passed, including the new remote-only Arabic fallback. Checked both spoken English tips and the mobile layouts. Live provider connections and physical iPhone playback were outside this regression run.

## Private Mac live practice

- The [Mac launcher and settings](docs/keychain.md) use macOS Keychain for both API keys and the Nabr privacy confirmation. Saving, replacing and clearing keys updates the running service. Ordinary development servers and the public iOS API have no key-management endpoint.
- [Experimental Arabic feedback](docs/providers.md#opt-in-arabic-feedback-on-a-private-mac) requires explicit opt-in each live session. The initial experiment paused practice at a quiet ayah boundary. Immediate cues now supersede this timing. The app closes the grading microphone, rechecks the finding and requests one scripted Arabic tip from GPT-Live. It checks the returned transcript before playback. Written feedback remains if speech fails. The learner restarts the microphone. Exam mode stays silent.
- The production build and typecheck passed. Local verification covered 60 tests with PostgreSQL, 48 Playwright cases across Chromium and WebKit, and eight browser integration checks including real WebRTC loopback. Isolated disposable Keychain items and simulated provider responses exercised the settings and voice paths. Checked the phone layouts in Arabic and English.
- A consented live session on the initial version verified the path from a real Nabr finding through GPT-Live transcript checking and browser playback. No personal findings, recordings or keys are part of this handoff.

## Immediate corrections

- The Mac experiment now takes the first active Nabr finding, including letter, vowel, shaddah and word issues. The browser groups related messages for 40 ms. It can pause during continuous recitation, before the end of an ayah. A brief tap follows microphone shutdown and the app shows the word and suggestion. After the final evidence check, GPT-Live gives a short spoken suggestion. Grade confidence remains unvalidated. The offline example and exam are unchanged.
- Confirm the per-session consent before reciting. Automatic prompts have one start per attempt and a maximum of 30 per session. Voluntary questions retain a three-call limit. See [provider details](docs/providers.md). The user starts each retry.
- Build, typecheck, contract generation, 69 tests with PostgreSQL, 50 Playwright cases and eight local integration checks passed. Continuous synthetic input and simulated provider reports verified mid-ayah feedback, withdrawal, retries, microphone shutdown before the tap and cancellation. Inspected both phone layouts and added a regression check that controls leave the tip visible.
- Retest the current teacher voice with consent. Measure provider latency separately from the time to stop capture and from speech generation. Check low microphone levels on physical-device retries. The automated tests do not establish audio quality, live accuracy or a particular perceived voice age.

## Standard Arabic teacher and Quran reader

- Automatic speech now uses short, vowelled Standard Arabic scripts and an older male delivery. The Mac launcher reads an optional [private voice profile](docs/keychain.md#optional-standard-arabic-voice) once at startup. It applies to automatic cues and Standard Arabic questions. Other question languages and the offline example keep their existing controls. A new profile was created in the authorized project. The voice ID and prompt remain outside the repository. Live timbre and pronunciation still need a consented listening check.
- Restored the original Riwaq reader, Amiri Quran font, headings, spacing and ayah signs. The experimental typesetting and inline rule annotations were withdrawn after visual accuracy concerns. Keep the existing presentation. Verify any future changes to Quranic marks and layout with a qualified reviewer before release. Automated checks of the underlying text cannot establish visual accuracy.
- Build and typecheck passed with 73 unit and database tests, 50 browser tests and eight local integration checks. Verified that the reader files match `66a4f9c`, compared all 25 displayed ayahs against the pinned source in Chromium and WebKit on the Mac server and visually inspected Al-Fatihah on desktop and mobile layouts. Confirmed both Standard Arabic routes select the saved profile locally. No paid speech call was made for this check.

## Faster live feedback for Al-Fatihah 1:6:2

- [Live practice from ayah 6](http://127.0.0.1:8788/#live/1/6) opens the final two ayahs and keeps recording and remote assessment opt-in. The live card separates Nabr’s tentative contrast from the pronunciation target. The [word-specific scripts](shared/sirat-feedback.ts) name the consonant or vowel for supported [Arabic explanations](server/providers/nabr-detail.ts). The reader stays unchanged. An index alone cannot recover the exact sound from earlier attempts.
- Only generate speech during live practice. No advance generation or saved audio. The client groups findings for 40 ms, stops the mic, presents the tip and prepares local WebRTC while the report is finalized. A current matching finding is required before sending the offer. Voice playback still requires a checked transcript. See [provider details and timing](docs/providers.md#opt-in-arabic-feedback-on-a-private-mac).
- Build, typecheck, generated contracts, 85 unit and database tests, 54 Chromium and WebKit cases and eight local integration checks passed. The 1:6:2 fixture measured 41–42 ms from receipt of an eligible event to the pause in the full run. Its voice track was simulated. No paid calls were made in verification. Verify real Arabic message variants, teacher accuracy and spoken delay on the next consented live attempt. Never treat simulated timing as end-to-end performance.

## Resume here

1. Start at `npm ci && npm run dev`. Inspect [the local studio](http://127.0.0.1:5173) and confirm `/api/v1/capabilities` matches the intended configuration. Review [API contracts](docs/api.md) and [the iOS integration plan](docs/ios.md) before changing the protocol.
2. Use [the content workflow](docs/content.md) with a qualified teacher. Check all three lessons, both madd sites and their stop contexts, retry boundaries, translations and the spoken instructions. Import authorized whole-ayah human recordings. The bundled reference manifest and trusted reviewer registry are empty.
3. Follow [backend](docs/backend.md) and [provider](docs/providers.md) setup. Configure the intended database and migrations. Review the actual Nabr data-use setting, retention and consent before enabling streaming. Use only explicitly authorized paid smoke checks. Verify packet shapes, passage endings, model support, quota handling and sideband closure against actual accounts.
4. Collect consented, teacher-labeled examples with held-out speakers. Run [evaluation](docs/evaluation.md), document sufficiency, recall, false interruptions and latency. The initial precision target is 95% per rule. Require teacher sign-off, proven site mapping and validation of the exact provider configuration before enabling production interruptions. Revalidate after changes.
5. Check built-in and Bluetooth routes, denial, lock, backgrounding, interruptions, echo and accessibility on physical Safari/iPhone hardware. Keep the native build, child accounts, sharing and school administration outside this release.
