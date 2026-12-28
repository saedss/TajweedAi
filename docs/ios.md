# SwiftUI integration plan

The web application is the first client. These are implementation targets for a future native client. No native app or physical iPhone tests are included.

## Shared contracts

The Mac-only API key form is outside the native client. Never ship server credentials in the iOS app. Ignore `localSettings` and omit `arabicCues` by default. If a future deployment explicitly offers one-way prompts, follow the [park and retry lifecycle](api.md), send only a silent input track for automatic tips, and validate spoken output before playing. Keep microphone access for learner questions a separate action.

Generate Codable models for [OpenAPI v1](../contracts/openapi.json) and implement the [socket protocol](api.md) over a dedicated URLSession and [URLSessionWebSocketTask](https://developer.apple.com/documentation/foundation/urlsessionwebsockettask). Send the exact service HTTPS origin on mutations and upgrades. Share a private cookie store across REST and WSS. Clear it after logout. Never place a cookie or provider key in a URL. Version the persisted guest metadata independently of the service.

A session actor should own the active IDs, attempt sequence, mode and expiry. Keep a separate observable view model for SwiftUI rendering. Reject stale events before updating views or VoiceOver announcements. Preserve unknown optional evidence as absent. Replay the [example traces](../contracts/examples/) with a virtual clock and keep simulated events out of history. During exams withhold coaching, hints, playback and error announcements until the report. Track intentional peeks separately.

Bundle the same authorized text and font with source notices, or fetch the passage endpoint. Preserve the exact Unicode scalar sequences and the separate unnumbered opening when present. Render RTL Quran text even in an English interface, anchor overlays to whole words and verify rejoining the source verbatim. Test Dynamic Type and VoiceOver in both languages.

## Native audio

1. Explain local recording and each remote service separately. Ask for microphone permission on an explicit action. Use [AVAudioEngine](https://developer.apple.com/documentation/avfaudio/avaudioengine) input taps with the actual hardware format. A bounded buffer can hand audio to a worker for level estimates, mono mixing and conversion to 16 kHz PCM16. Keep networking and allocation off the render callback.
2. Capture local replay in bounded memory. Purge buffers on expiry, discard, logout and exit. Enable a separate outbound route only after consent and a matching `ready` frame. Reassemble 3,200 samples per WAV and prefix the shared frame sequence in network byte order. Verify header and sample layout against [the validator](../shared/wav.ts) and the browser audio tests.
3. Pause, finish, backgrounding, a phone call, a disconnected headset or loss of connectivity must immediately stop capture and close the outbound path. Handle [audio interruptions](https://developer.apple.com/documentation/avfaudio/handling-audio-interruptions) and [route changes](https://developer.apple.com/documentation/avfaudio/responding-to-audio-route-changes) through AVAudioSession. Discard stale samples, rebuild conversion after rate changes and wait for a deliberate user action to resume.
4. A single audio owner chooses capture, replay, licensed reference playback or voice coaching. Close grading before starting the optional native WebRTC peer. Send the offer through the tutor API and attach the answer. Poll for approved actions and active state. On interruption, detach remote audio, close the peer, delete the tutor and drain playback before a fresh capture attempt. Never restore a muted backlog.
5. Before release, repeat device tests on built-in, Bluetooth and wired routes, including phone calls, screen lock, Safari comparison, denied access, packet loss, consent withdrawal and Arabic marks at large sizes. Validate real service behavior with consented material separately from the fixture suite.
