import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import WebSocket from 'ws'
import { buildApp } from '../server/app.ts'
import { type Report, reportSchema, serverFrameSchema } from '../server/schema.ts'
import { TestStore } from './server.fixture.ts'
import type { AssessmentFactory, Tutor } from '../server/stream.ts'
import { wav } from '../web/src/pcm.ts'
import { surahs, tanzilNotice } from '../shared/content.ts'
import type { AssessmentEvent } from '../shared/events.ts'

const selection = { surah: 1, from: 1, to: 7, mode: 'ayah', language: 'ar', consent: true }
const origin = 'http://localhost'
const headers = { origin, host: 'localhost' }
const packet = (seq: number) => {
  const b = Buffer.alloc(6448)
  b.writeUInt32BE(seq)
  Buffer.from(wav([new Int16Array(3200)])).copy(b, 4)
  return b
}
type Callbacks = Parameters<AssessmentFactory>[1]
async function startFixture(t: TestContext) {
  const store = new TestStore()
  const calls: Callbacks[] = []
  const audio: Uint8Array[] = []
  const boundaries: number[] = []
  let releases = 0
  const assessment: AssessmentFactory = (session, handlers) => {
    calls.push(handlers)
    return {
      start: async () => {},
      audio: (wav) => {
        audio.push(wav)
      },
      boundary: (ayah) => {
        boundaries.push(ayah)
      },
      finish: async () => {
        handlers.onEvent({
          v: 1,
          sessionId: session.id,
          attemptId: session.attemptId,
          seq: 90,
          timeMs: 380,
          location: { surah: 1, ayah: 7, word: 9 },
          provider: 'nabr',
          observation: 'finding',
          rule: 'madd',
          pause: 'unknown',
          evidence: { code: 'madd_02_12' },
          decision: 'report',
          reason: 'report-only',
        })
      },
      dispose: () => {
        releases++
      },
    }
  }
  const active = new Set<string>()
  const tutor: Tutor = {
    async open(session, sdp) {
      if (sdp === 'invalid') throw Error('redacted-provider-secret-123')
      active.add(session.id)
      return { sdp: 'answer' }
    },
    active: (id) => active.has(id),
    status: (id) => ({ active: active.has(id) }),
    close: (id) => {
      active.delete(id)
    },
  }
  const app = await buildApp({ store, assessment, tutor, privacyConfirmed: true, staticRoot: false })
  const addr = await app.listen({ port: 0, host: '127.0.0.1' })
  t.after(() => app.close())
  async function send(method: 'GET' | 'DELETE' | 'POST', path: string, cookie = '', payload?: object) {
    return app.inject({
      method,
      url: '/api/v1' + path,
      headers: { origin, cookie, host: 'localhost' },
      payload,
    })
  }
  async function start(cookie = '', mode = 'ayah') {
    const created = await send('POST', '/sessions', cookie, { ...selection, mode })
    assert.equal(created.statusCode, 200, created.body)
    if (!cookie) {
      assert.match(String(created.headers['set-cookie']), /HttpOnly; SameSite=Strict/)
      cookie = String(created.headers['set-cookie']).split(';')[0]
    }
    const session = reportSchema.parse(created.json())
    const base = '/sessions/' + session.id
    const path = addr.replace('http:', 'ws:') + '/api/v1' + base + '/stream/' + session.attemptId
    return { cookie, session, base, path, attempt: { attemptId: session.attemptId } }
  }
  function connect(path: string, cookie: string, source = addr) {
    return new WebSocket(path, { headers: { cookie, origin: source } })
  }
  async function join(path: string, cookie: string) {
    const socket = connect(path, cookie)
    const frames: ReturnType<typeof serverFrameSchema.parse>[] = []
    socket.on('message', (body) => {
      frames.push(serverFrameSchema.parse(JSON.parse(body.toString())))
    })
    await once(socket, 'message', { signal: AbortSignal.timeout(3000) })
    assert.equal(frames.at(0)?.type, 'ready')
    return { socket, frames }
  }
  return { store, calls, audio, boundaries, releases: () => releases, start, send, connect, join, app }
}
const event = (report: Report, seq: number, fields: Partial<AssessmentEvent> = {}): AssessmentEvent => ({
  v: 1,
  sessionId: report.id,
  attemptId: report.attemptId,
  seq,
  timeMs: 100,
  location: { surah: 1, ayah: 7, word: 9 },
  provider: 'nabr',
  observation: 'finding',
  rule: 'madd',
  pause: 'unknown',
  evidence: { code: 'madd_missed_02' },
  decision: 'review',
  reason: 'unvalidated',
  ...fields,
})

test('no config exposes exact passages and capabilities, never fake sessions', async (t) => {
  const app = await buildApp({ staticRoot: false })
  t.after(() => app.close())
  const caps = (await app.inject('/api/v1/capabilities')).json()
  assert.equal(caps.connected, false)
  assert.equal(caps.tutor, false)
  assert.deepEqual(caps.rules, [])
  assert.deepEqual((await app.inject('/api/v1/sessions')).json(), [])
  for (const surah of surahs) {
    const res = await app.inject('/api/v1/passages/' + surah.id)
    assert.deepEqual(res.json(), { ...surah, tanzilNotice })
  }
  assert.equal((await app.inject('/api/v1/passages/2')).statusCode, 404)
  assert.equal(
    (await app.inject({ method: 'POST', url: '/api/v1/sessions', payload: selection, headers }))
      .statusCode,
    503,
  )
})

test('origin, transport, body constraints, consent and operator gate are enforced', async (t) => {
  await assert.rejects(buildApp({ origin: 'http://invalid.example' }), /HTTPS/)
  const app = await buildApp({
    store: new TestStore(),
    assessment: () => {
      throw Error('never')
    },
    staticRoot: false,
  })
  t.after(() => app.close())
  const post = (payload: object, h: Record<string, string> = headers) =>
    app.inject({ method: 'POST', url: '/api/v1/sessions', headers: h, payload })
  assert.equal((await post(selection, {})).statusCode, 403)
  assert.equal((await post(selection, { origin: 'https://untrusted.example' })).statusCode, 403)
  assert.equal((await post({ ...selection, consent: false })).statusCode, 400)
  assert.equal((await post({ ...selection, from: 9 })).statusCode, 400)
  assert.equal((await post({ ...selection, testPolicy: true })).statusCode, 400)
  assert.equal((await post(selection)).statusCode, 503)
  assert.equal((await app.inject('/api/v1/capabilities?secret=no')).statusCode, 400)
  const secure = await buildApp({ origin: 'https://service.example', staticRoot: false })
  t.after(() => secure.close())
  const req = { url: '/api/v1/capabilities', headers: { host: 'service.example' } }
  assert.equal((await secure.inject(req)).statusCode, 403)
  assert.equal(
    (await secure.inject({ ...req, headers: { ...req.headers, 'x-forwarded-proto': 'https' } }))
      .statusCode,
    200,
  )
})

test('guest ownership, expiry, forbidden origins and logout cover HTTP and socket joins', async (t) => {
  const f = await startFixture(t)
  const a = await f.start()
  const b = await f.start()
  assert.equal((await f.send('GET', a.base)).statusCode, 401)
  assert.equal((await f.send('GET', a.base, b.cookie)).statusCode, 404)
  assert.equal((await f.send('DELETE', a.base, b.cookie)).statusCode, 404)
  assert.equal((await f.send('POST', a.base + '/finish', b.cookie, a.attempt)).statusCode, 404)
  assert.equal((await f.send('GET', a.base + '/tutor', b.cookie)).statusCode, 404)
  assert.deepEqual((await f.send('GET', '/sessions', a.cookie)).json(), [a.session])
  await assert.rejects(once(f.connect(a.path, b.cookie), 'open'), /404/)
  await assert.rejects(once(f.connect(a.path, a.cookie, 'https://untrusted.example'), 'open'), /403/)
  assert.equal(f.calls.length, 0)
  const { socket } = await f.join(a.path, a.cookie)
  const closed = once(socket, 'close')
  assert.equal((await f.send('DELETE', '/guest', a.cookie)).statusCode, 204)
  await closed
  assert.equal(f.releases(), 1)
  assert.equal((await f.send('GET', a.base, a.cookie)).statusCode, 401)
  for (const owner of f.store.guests.keys()) f.store.guests.set(owner, Date.now() - 1)
  assert.equal((await f.send('GET', b.base, b.cookie)).statusCode, 401)
})

test('stream joins, finalization, stale retries, cancellation and disputes', async (t) => {
  const f = await startFixture(t)
  const a = await f.start()
  const { socket, frames } = await f.join(a.path, a.cookie)
  socket.send(packet(1))
  socket.send(JSON.stringify({ type: 'pause', seq: 2 }))
  socket.send(JSON.stringify({ type: 'boundary', seq: 3, ayah: 7 }))
  socket.send(JSON.stringify({ type: 'resume', seq: 4 }))
  const handler = f.calls[0]
  handler.onEvent(event(a.session, 1, { observation: 'aligned', decision: 'track' }))
  handler.onEvent(event(a.session, 2))
  handler.onEvent(event(a.session, 2))
  handler.onEvent(event(a.session, 3, { attemptId: 'wrong' }))
  handler.onEvent(event(a.session, 4, { provider: 'example' }))
  handler.onEvent(event(a.session, 5, { observation: 'dismissed', reason: 'self-correction' }))
  while (frames.length < 4) await once(socket, 'message', { signal: AbortSignal.timeout(3000) })
  const waitForPacket = AbortSignal.timeout(3000)
  while (!f.boundaries.length) {
    waitForPacket.throwIfAborted()
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  assert.equal(f.audio.length, 1)
  assert.equal(f.audio[0].length, 6444)
  assert.deepEqual(f.boundaries, [7])
  assert.deepEqual(
    frames.flatMap((f) => (f.type === 'event' ? [f.event.seq] : [])),
    [1, 2, 3],
  )
  const retry = await f.send('POST', a.base + '/retry', a.cookie, { ...a.attempt, ayah: 7 })
  const report = reportSchema.parse(retry.json())
  assert.equal(report.durationMs, 200)
  assert.equal(report.attempts[1].previousId, a.session.attemptId)
  assert.equal(report.attempts[1].from, 7)
  assert.equal(report.events[0].decision, 'ignore')
  assert.equal(report.events.at(-1)?.reason, 'report-only')
  assert.equal(f.releases(), 1)
  handler.onEvent(event(a.session, 95))
  await assert.rejects(once(f.connect(a.path, a.cookie), 'open'), /409/)
  assert.equal((await f.send('POST', a.base + '/finish', a.cookie, a.attempt)).statusCode, 409)
  const final = await f.send('POST', a.base + '/finish', a.cookie, { attemptId: report.attemptId })
  assert.ok(final.json().finishedAt)
  assert.equal(final.json().events.length, 3)
  const dispute = { seq: 4, action: 'flag' }
  const response = await f.send('POST', a.base + '/dispute', a.cookie, dispute)
  assert.deepEqual(response.json().disputes, [dispute])
  assert.equal((await f.send('DELETE', a.base, a.cookie)).statusCode, 204)
  assert.deepEqual((await f.send('GET', '/sessions', a.cookie)).json(), [])
})

test('exam suppresses findings on all surfaces until finish, including report and history reads', async (t) => {
  const f = await startFixture(t)
  const a = await f.start('', 'exam')
  const { frames } = await f.join(a.path, a.cookie)
  f.calls[0].onEvent(event(a.session, 1))
  assert.deepEqual((await f.send('GET', a.base, a.cookie)).json().events, [])
  assert.deepEqual((await f.send('GET', '/sessions', a.cookie)).json()[0].events, [])
  const retry = (await f.send('POST', a.base + '/retry', a.cookie, { ...a.attempt, ayah: 7 })).json()
  assert.deepEqual(retry.events, [])
  const tutor = await f.send('POST', a.base + '/tutor', a.cookie, {
    attemptId: retry.attemptId,
    sdp: 'offer',
    consent: true,
  })
  assert.equal(tutor.statusCode, 409)
  const result = await f.send('POST', a.base + '/finish', a.cookie, {
    attemptId: retry.attemptId,
    peeks: 2,
  })
  assert.equal(result.json().peeks, 2)
  assert.equal(result.json().events.length, 2)
  assert.equal(frames.length, 1)
})

test('invalid WAV or stale sequence stops the route, reports the gap and never forwards audio', async (t) => {
  const f = await startFixture(t)
  for (const invalid of [packet(3), Buffer.alloc(6448), packet(1).subarray(0, 500)]) {
    const a = await f.start()
    const { socket, frames } = await f.join(a.path, a.cookie)
    socket.send(invalid)
    await once(socket, 'close')
    assert.equal(frames.at(-1)?.type, 'lost')
    const report = (await f.send('GET', a.base, a.cookie)).json()
    assert.equal(report.attempts[0].status, 'interrupted')
    assert.equal(report.events[0].observation, 'unassessed')
  }
  assert.equal(f.audio.length, 0)
})

test('tutor consent, redaction and routing exclude grading across sessions for a guest', async (t) => {
  const f = await startFixture(t)
  const a = await f.start()
  const b = await f.start(a.cookie)
  const tutor = (sdp: string, consent = true) =>
    f.send('POST', a.base + '/tutor', a.cookie, { ...a.attempt, sdp, consent })
  assert.equal((await tutor('offer', false)).statusCode, 400)
  const bad = await tutor('invalid')
  assert.equal(bad.statusCode, 503)
  assert.doesNotMatch(bad.body, /secret/)
  assert.deepEqual((await tutor('offer')).json(), { sdp: 'answer' })
  assert.equal((await f.send('GET', a.base + '/tutor', a.cookie)).json().active, true)
  assert.equal((await once(f.connect(b.path, b.cookie), 'close'))[0], 1008)
  assert.equal(f.calls.length, 0)
  assert.equal((await f.send('DELETE', a.base + '/tutor', a.cookie)).statusCode, 204)
  const { socket } = await f.join(b.path, b.cookie)
  assert.equal((await tutor('offer')).statusCode, 409)
  socket.send(JSON.stringify({ type: 'cancel', seq: 1 }))
  await once(socket, 'close')
  assert.equal(f.releases(), 1)
})

test('natural end stops the route without marking a provider outage', async (t) => {
  const f = await startFixture(t)
  const a = await f.start()
  const { socket, frames } = await f.join(a.path, a.cookie)
  const closed = once(socket, 'close')
  f.calls[0].onEnded()
  await closed
  assert.deepEqual(frames.at(-1), { type: 'ended', attemptId: a.session.attemptId })
  const report = (await f.send('POST', a.base + '/finish', a.cookie, a.attempt)).json()
  assert.equal(report.attempts[0].status, 'ended')
  assert.deepEqual(report.events, [])
})

test('provider outage is redacted and cannot be replayed into a fresh attempt', async (t) => {
  const f = await startFixture(t)
  const a = await f.start()
  const { socket, frames } = await f.join(a.path, a.cookie)
  const closed = once(socket, 'close')
  f.calls[0].onError('credential-do-not-copy')
  await closed
  assert.deepEqual(frames.at(-1), { type: 'lost', reason: 'upstream' })
  const reply = await f.send('POST', a.base + '/retry', a.cookie, { ...a.attempt, ayah: 1 })
  assert.doesNotMatch(reply.body, /credential-do-not-copy/)
  const report = reportSchema.parse(reply.json())
  assert.equal(report.events[0].evidence.code, 'stream-gap')
  assert.equal(report.attempts[0].status, 'interrupted')
  assert.equal(report.attempts[1].status, 'new')
  f.calls[0].onEvent(event(a.session, 99))
  assert.deepEqual((await f.send('GET', a.base, a.cookie)).json().events, report.events)
})

test('new session starts are rate limited and history remains independently readable', async (t) => {
  const f = await startFixture(t)
  const { cookie } = await f.start()
  for (let i = 1; i < 12; i++) await f.start(cookie)
  const denied = await f.send('POST', '/sessions', cookie, selection)
  assert.equal(denied.statusCode, 429)
  assert.equal((await f.send('GET', '/sessions', cookie)).json().length, 12)
})
