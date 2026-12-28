// A deterministic media/RTC double tests the browser route without native
// microphone permission, a network request, or real credentials.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { api } from '../contracts/client.ts'
import { startTutor, type TutorStatus } from '../web/src/live.ts'

test('browser gates input until started, discards old audio and never opens an exam voice route', async (t) => {
  const statuses: TutorStatus[] = []
  let plays = 0,
    requests = 0,
    deletions = 0
  let allowed = false
  const track = {
    enabled: true,
    stopped: false,
    stop() {
      this.stopped = true
    },
  }
  const mic = { getTracks: () => [track], getAudioTracks: () => [track] }
  const channel = { readyState: 'open', close() {}, onmessage: (_event: { data: string }) => {} }
  const event = (type: string) => channel.onmessage({ data: JSON.stringify({ type }) })
  let connection: Peer
  class Peer {
    iceGatheringState = 'complete'
    localDescription = { sdp: 'example' }
    ontrack = (_event: { track: { kind: string; stop(): void } }) => {}
    addTrack() {}
    createDataChannel() {
      return channel
    }
    async createOffer() {}
    async setLocalDescription() {}
    async setRemoteDescription() {
      connection = this
    }
    close() {}
  }
  const globals: Record<string, unknown> = {
    navigator: {
      mediaDevices: Object.assign(new EventTarget(), {
        getUserMedia: async () => {
          requests++
          return mic
        },
      }),
    },
    window: new EventTarget(),
    document: Object.assign(new EventTarget(), { hidden: false }),
    RTCPeerConnection: Peer,
    MediaStream: class {},
    Audio: class {
      setAttribute() {}
      async play() {
        plays++
      }
      pause() {}
    },
  }
  for (const [name, value] of Object.entries(globals)) {
    const prior = Object.getOwnPropertyDescriptor(globalThis, name)
    Object.defineProperty(globalThis, name, { configurable: true, value })
    t.after(() => {
      if (prior) Object.defineProperty(globalThis, name, prior)
      else Reflect.deleteProperty(globalThis, name)
    })
  }
  t.mock.method(api, 'tutor', async () => ({ sdp: 'answer' }))
  t.mock.method(api, 'closeTutor', async () => {
    deletions++
  })
  const options = {
    sessionId: 's',
    attemptId: 'a',
    active: () => allowed,
    onStatus: (s: TutorStatus) => statuses.push(s),
    onAction: () => {},
  }
  startTutor(options)
  assert.equal(requests, 0)
  assert.equal(plays, 0)
  allowed = true
  const live = startTutor(options)
  t.after(() => live.close())
  await t.waitFor(() => assert.ok(connection))
  assert.equal(track.enabled, false)
  let discarded = 0
  const remote = {
    kind: 'audio',
    stop: () => {
      discarded++
    },
  }
  connection!.ontrack({ track: remote })
  assert.equal(plays, 0)
  event('session.started')
  assert.equal(track.enabled, true)
  assert.equal(plays, 1)
  allowed = false
  connection!.ontrack({ track: remote })
  event('session.started')
  event('session.closed')
  assert.equal(plays, 1)
  assert.equal(discarded, 2)
  assert.equal(track.stopped, true)
  assert.equal(deletions, 1)
  assert.deepEqual(statuses, ['closed', 'connecting', 'listening', 'closed'])
})

test('Arabic coach transcript permits spelling and numeral variation, rejects omissions or additions', async () => {
  const { matchesCue } = await import('../web/src/live.ts')
  assert.ok(matchesCue('أعد   ستةَ مراتٍ!', 'أعِد ٦ مرات.'))
  assert.ok(matchesCue('ملاحظة مبدئية من نبر! أعد ستّ حركات', 'مُلاحظةٌ مبدئية من نَبْر. أعِد 6 حركات.'))
  assert.ok(!matchesCue('أعِد حركتين', 'أعد ست حركات.'))
  assert.ok(!matchesCue('أعد ست حركات. أحسنت', 'أعد ست حركات.'))
  assert.ok(!matchesCue('', 'أعد ست حركات.'))
})
