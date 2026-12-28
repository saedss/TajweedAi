# Riwaq · رِوَاق

An Arabic-first Quran recitation studio for Ḥafṣ ʿan ʿĀṣim through al-Shāṭibiyyah. The pilot includes Al-Fatihah, Al-Kawthar, Al-Ikhlas, Al-Falaq and An-Nas. It opens in Arabic. Choose the globe for English and the sliders for coaching in Modern Standard Arabic, Egyptian Arabic or English. The provisional name lives in [one brand setting](web/src/preferences.ts).

## Run locally

Use a current Node.js release compatible with Node 22.14+ and npm. From the repository root, run

```sh
npm ci
npm run dev
```

Open [the studio](http://127.0.0.1:5173). The Vite server proxies the API and WebSocket to port 8787. Leave both ports free. No account, database, Docker, paid API or environment file is needed. For a standalone production-mode build, stop the development servers and run `npm run build && npm start`. Open [port 8787](http://127.0.0.1:8787).

Use loopback on this computer for mic access. A phone's loopback address points to the phone. An external origin requires HTTPS/WSS and a properly configured proxy. No public deployment is included.

## One-minute tour

1. Start with Al-Fatihah and the default ayah mode. Choose **ابدأ التلاوة / Start reciting**, read the audio notice and start or check the mic. Recite one ayah. The arc and meter reflect actual input.
2. Choose **نهاية الآية / End ayah**. Play your attempt, then repeat with **أعد الآية / Repeat ayah** or the R key. Finish to compare recordings. Done clears them. Reopen History for the practice details.
3. Choose **جرّب مثالًا / Try an example**. Watch the delayed finding at 1:7, open **لماذا؟ / Why?** and compare self-correction, a silent exam or the ghunnah example at 108:1. The event-speed selector only changes the simulation clock. English tips play from two bundled AI voice clips. Arabic tips use a local device voice. Use **Example voice** to choose an Arabic voice or captions only. Select **Practice this ayah** to leave the simulation and open the microphone consent screen. On a configured server, select **Connected assessment via Nabr** and give consent. Pause and choose **اسأل المرشد الصوتي / Ask voice tutor** for a separate GPT-Live conversation about the highlighted Nabr finding or a supported lesson.
4. For a real self-practice drill choose **تعلّم / Learn**, select one rule and record your own readings. Bookmark an ayah to find it later in Review. A link such as [1:7](http://127.0.0.1:5173/#practice/1/7) opens a specific practice range. The browser history state can retain the originating bookmark or attempt ID on this device.

## Private Arabic voice pilot on macOS

For the saved-key launcher, install dependencies, build with `npm run build`, and use `python3 -I scripts/start-mac.py`. See [Mac setup](docs/keychain.md) for the local database and Swift requirements. The standard development server uses environment credentials and does not expose the Keychain form.

1. Open [API keys](http://127.0.0.1:8788/#keys) or select Settings → API keys. Check **Help improve Nabr** is off, confirm this in the form and save your Nabr and OpenAI keys to Keychain. You can replace or remove them later.
2. Open [Live coach](http://127.0.0.1:8788/#live) for Al-Fatihah or [start at ayah 6](http://127.0.0.1:8788/#live/1/6) to check the new letter and vowel feedback on its second word. Choose Start reciting → Connected assessment via Nabr → Immediate Standard Arabic voice corrections → Agree and start. Both choices are opt-in for each session. The [private voice profile](docs/keychain.md#optional-standard-arabic-voice) also applies to questions in Standard Arabic. The offline example still uses device speech.
3. For the fastest response, also select **تصحيح سريع ومتابعة تلقائية / Fast, hands-free corrections** before agreeing to start. Use headphones and wait for **المرشد جاهز / Coach ready**. This opens a billable silent GPT-Live connection for up to a minute per attempt, even if you recite perfectly. Only Nabr receives recitation. Leave this extra option off to request voice on demand and restart the microphone yourself.
4. A tap and a highlighted word signal a tentative finding. Riwaq stops streaming to Nabr and checks the final evidence. The first spoken instruction is short. A repeat of the same issue can add one more explanation. In hands-free mode the mic stays on locally so you can interrupt by speaking. A fresh attempt starts from the beginning of the affected ayah. Select **تخطّ وتوقّف** to pause or **إنهاء** to finish. See **سرعة التصحيح / Correction speed** in the session summary to check the two-second target. [How it works and what it costs](docs/providers.md#hands-free-practice).

To ask about a correction, choose **إيقاف مؤقت** before finishing, or **تخطّ وتوقّف** while the hands-free coach is speaking. Open **اسأل المرشد الصوتي**. Check the ayah, word and possible issue. If there are several, select one. The written reminder is available before consenting to voice. Choose **أوافق وأبدأ المحادثة** to have GPT-Live explain that finding first. The question mic opens separately. The saved attempt stays out of the conversation. With an automatic retry, **المحاولة السابقة** identifies a finding carried over from the preceding attempt.

This private experiment can incur charges. Live coach allows one correction call per attempt, up to 30 per session. The separate question feature allows three calls. Read [limits and data flow](docs/providers.md) before using it. No teacher-validated automatic grading is enabled.

## What is assessed

| Path | Behavior |
| --- | --- |
| Self-practice | An AudioWorklet captures and resamples audio locally. An offline-only fallback handles WebKit devices that block worklet loading. No grade or inferred progress. Mark ayah boundaries yourself. Live coach allows continuous reading. Exam suppresses hints and logs intentional peeks at hidden text. |
| Guided example | Timed, fictional events demonstrate a correction. There is no mic request, session submission or history entry. The simulated policy cannot authorize a real interruption. |
| Connected practice | After configuration and separate consent, the backend routes audio to Nabr for alignment and tentative review. OpenAI voice requires separate consent. All coaching playback occurs with grading stopped. The initial validated interruption list is empty. |
| Reference recitation | Only recordings imported with documented permission and verified reciter metadata can play. None are bundled. Quranic text is never sent to device speech synthesis. |

Local history and bookmarks use browser storage. Remove them in History and Review. Audio stays in bounded session memory, including during local playback. The session limit is 15 minutes or 30 attempts. Leaving the session or closing the page clears clips. After Finish the replay window lasts at most five minutes. A background interruption releases the mic and requires another gesture. Local practice can continue after network loss with the app open. There is no offline install or cached cold-start guarantee.

## Verification

```sh
npm test
npm run build
npx playwright install chromium webkit
npm run test:browser
```

The browser command rebuilds, runs a credential-free test server on port 5194, captures local screenshots under `test-results/` and exercises Fastify sockets with controlled test services. Built-in tests never contact paid providers. To include PostgreSQL migration and isolation tests, supply `PG_BIN` pointing to a local PostgreSQL 16 binary directory and run as a non-root user, e.g. `PG_BIN=/usr/local/opt/postgresql@16/bin npm test`. This creates a disposable cluster on a private socket.

## Engineering and handoff

- [Progress and remaining work](PROGRESS.md) summarizes verified behavior, current limitations and resumption steps.
- [Application architecture](docs/architecture.md) maps the React, audio, policy, backend and storage boundaries.
- [Content and recording rights](docs/content.md) documents the pinned import, numbering, font, signed review workflow and whole-ayah importer. [Tanzil Project](https://tanzil.net/) provides the Uthmani 1.1 text. Preserve the [verbatim notice](web/public/tanzil.txt) and [terms](https://tanzil.net/docs/Text_License).
- [Backend operations](docs/backend.md) covers PostgreSQL, guest ownership, retention and HTTPS. Use [.env.example](.env.example) for server-only configuration. Run `npm run migrate` on the intended database.
- [Provider setup](docs/providers.md) covers the required Nabr dashboard privacy check, delegation, limits and live checks. Only after authorization, configuration and review, `npm run smoke:nabr` or `npm run smoke:live` performs an individual **potentially billable** connectivity check. Neither requests microphone access.
- [OpenAPI](contracts/openapi.json), [wire format](docs/api.md), [event traces](contracts/examples/) and [SwiftUI plan](docs/ios.md) cover future clients. Regenerate with `npm run contracts`.
- [Evaluation](docs/evaluation.md) describes consent, paired readings, speaker separation, reviewer disagreement and per-rule metrics. Run `npm run evaluate -- /path/to/study.json evaluation` with a verified private study. The 95% interruption precision goal is a target. Fixture coverage cannot establish model accuracy.
