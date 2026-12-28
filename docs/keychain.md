# Saved provider keys on one Mac

Use a private macOS account with Xcode Command Line Tools, Node.js and Python 3. Run `npm ci` and `npm run build` in the checkout. On an existing private installation the launcher recognizes the preconfigured PostgreSQL 16 cluster under `~/.riwaq/pg16` with its private socket, port 55432 and `riwaq_app` role. On a fresh Mac, provide a local `DATABASE_URL` in the process environment and follow [database setup](backend.md) to migrate it first. The Mac launcher ignores provider environment variables and dotenv files.

Start with `python3 -I scripts/start-mac.py` and leave the process running. Open [API keys](http://127.0.0.1:8788/#keys) or use Settings → API keys. Enter credentials there. Leave a field blank to keep its saved value. The app can show whether a key is present, never its contents. Saving a key confirms local storage only. It does not verify account permissions, quota or service availability.

For a new or replacement Nabr key, first check the account's actual **Help improve Nabr** setting and the [provider privacy requirements](providers.md). Confirm the intended configuration in Settings when entering that key. Disabling confirmation stops connected assessment while retaining the saved key. Learners still need to consent to each remote audio service.

Saving or clearing keys updates the running service and closes existing provider routes, including those in another tab. Clearing removes both saved credentials and the privacy confirmation. It does not revoke vendor credentials or remove practice history. Rotate exposed keys with the vendor. To remove the item manually, quit the launcher and use Keychain Access to delete only the generic password named `com.saedss.TajweedAi.local.v1` for account `providers`.

## How this works

- [The Mac launcher](../scripts/start-mac.py) builds [a small Swift helper](../server/keychain.swift) with Apple's compiler into `~/.riwaq/bin/riwaq-keychain`. The launcher and API require private, user-owned permissions on the helper and its directory. Changing the executable may cause macOS to request Keychain access again. Only allow an expected prompt from the trusted helper. A locked or inaccessible keychain needs to be unlocked or authorized before the saved settings can be used.
- The helper uses Apple's [SecItem APIs](https://developer.apple.com/documentation/security/adding-a-password-to-the-keychain) to store one generic password in the current user's default keychain. The server and helper communicate through private pipes. The item contains both provider keys and the Nabr confirmation. The launcher does not opt into synchronization, read provider keys from an environment file, write a plaintext credential file, or place keys in command-line arguments. This command-line build uses the macOS default file-based keychain described in [Apple TN3137](https://developer.apple.com/documentation/technotes/tn3137-on-mac-keychains).
- The installed app, local user account, browser and extensions must be trusted. The server needs decrypted credentials in process memory for provider requests. Any software running as the same Mac user may be able to invoke the helper or inspect these processes. Use this on a private Mac account. Avoid recording browser developer tools, request payloads, network traces or memory dumps during key entry.
- The settings API is registered only by the opt-in Mac service bound to `127.0.0.1:8788`. Ordinary development and production servers omit it. Do not forward this port or put the app behind a proxy. The server checks both socket endpoints, the exact host, browser fetch metadata, a custom header and, for writes, the exact Origin. It rejects forwarded traffic, query strings, other content types and oversized inputs. The Mac UI prevents framing. No credential is returned to the browser by the settings API.
- The settings page is special to the local launcher. The public REST and iOS contracts exclude credential management.

## Optional Standard Arabic voice

When a project has a [designed voice](https://developers.openai.com/api/docs/guides/custom-voices), the launcher can use it for live corrections and Standard Arabic questions. Store one private UTF-8 JSON object with the project's voice ID in `id` and its original delivery description in `prompt` at `~/.riwaq/fusha-voice.json`. Keep API keys in Keychain. Use an owner-only directory (0700) and a regular owner-only file (0600). The [server loader](../server/coach-voice.ts) checks ownership and refuses links, invalid data and unsafe permissions. Restart the launcher after replacing the profile.

The app never creates voices on startup. A missing profile selects the built-in male voice. If a saved voice is rejected, the correction remains visible and the app does not issue a second call. When changing API projects, check voice access before reciting. Clearing API keys does not delete the local profile or the voice in the OpenAI project. Speech usage can incur charges.

## Verification

`node --import tsx --test tests/local-settings.test.ts` uses in-memory fixtures for request validation, error handling, redaction and concurrency. It does not access Keychain.

On a Mac with the Swift compiler installed, `node --import tsx --test tests/keychain.mac.ts` compiles an isolated helper and tests creating, rereading, updating and deleting one randomly named fixture item with dummy values. The test never addresses the real service item and never contacts a provider.
