import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import WebSocket from 'ws'
import { buildApp } from '../server/app.ts'
import { reportSchema, serverFrameSchema, type Report } from '../server/schema.ts'
import type { AssessmentFactory, Tutor } from '../server/stream.ts'
import type { AssessmentEvent } from '../shared/events.ts'
import { arabicCue } from '../shared/arabic-cue.ts'
import { wav } from '../web/src/pcm.ts'
import { TestStore } from './server.fixture.ts'

const start = { surah: 1, from: 1, to: 7, mode: 'live', language: 'ar', consent: true, arabicCues: true }
const offer = { sdp: 'offer', consent: true, cueSeq: 2 }
type FinalSignal = 'dismiss' | 'restart' | 'unassessed' | 'provider-failure'

async function fixture(
  t: TestContext,
  options: { enabled?: boolean; finalSignal?: FinalSignal; naturalEnd?: boolean } = {},
) {
  const store = new TestStore()
  const order: string[] = []
  const opened: Parameters<Tutor['open']>[] = []
  const active = new Set<string>()
  const sockets = new Set<WebSocket>()
  const tutor: Tutor = {
    async open(...args) {
      opened.push(args)
      order.push('voice')
      if (args[1] === 'unavailable') throw Error('simulated voice outage')
      active.add(args[0].id)
      return { sdp: 'answer' }
    },
    active: (id) => active.has(id),
    status: (id) => ({ active: active.has(id) }),
    close: (id) => {
      active.delete(id)
    },
  }
  const assessment: AssessmentFactory = (session, handlers) => {
    const review: AssessmentEvent = {
      v: 1,
      sessionId: session.id,
      attemptId: session.attemptId,
      provider: 'nabr',
      version: 'v2',
      location: { surah: 1, ayah: 7, word: 9 },
      seq: 19,
      timeMs: 180,
      observation: 'finding',
      rule: 'madd',
      decision: 'review',
      reason: 'unvalidated',
      pause: 'unknown',
      phoneme: 3,
      evidence: { code: 'madd_02_12', quality: 'unknown' },
    }
    return {
      start: async () => {
        order.push('grader')
      },
      boundary() {},
      audio() {
        order.push('frame')
        // Server seq 1 is alignment-only and never stored. Only seq 2 can authorize a cue.
        handlers.onEvent({
          ...review,
          seq: 18,
          timeMs: 140,
          observation: 'aligned',
          decision: 'track',
          evidence: { code: 'confirmed' },
          reason: 'position-only',
        })
        handlers.onEvent(review)
        if (options.naturalEnd) handlers.onEnded()
      },
      async finish() {
        order.push('drain')
        const signal = options.finalSignal
        if (!signal) return
        if (signal === 'provider-failure') return handlers.onError('provider unavailable')
        const restart = signal === 'restart'
        const gap = signal === 'unassessed'
        handlers.onEvent({
          ...review,
          seq: 20,
          timeMs: 200,
          location: restart ? { ...review.location, word: 8 } : review.location,
          observation: gap ? 'unassessed' : 'dismissed',
          decision: gap ? 'defer' : 'report',
          reason: restart ? 'restart' : gap ? 'insufficient-evidence' : 'self-correction',
          evidence: { code: signal },
        })
      },
      dispose() {
        order.push('release')
      },
    }
  }
  const app = await buildApp({
    experimentalCues: options.enabled ?? true,
    store,
    assessment,
    tutor,
    privacyConfirmed: true,
    staticRoot: false,
  })
  const address = await app.listen({ port: 0, host: '127.0.0.1' })
  t.after(async () => {
    for (const socket of sockets) socket.terminate()
    await app.close()
  })
  function request(
    path: string,
    payload?: object,
    cookie = '',
    method: 'GET' | 'POST' | 'DELETE' = 'POST',
  ) {
    return app.inject({
      method,
      url: '/api/v1' + path,
      payload,
      headers: { origin: 'http://localhost', host: 'localhost', cookie },
    })
  }
  async function create(input: object = start) {
    const res = await request('/sessions', input)
    assert.equal(res.statusCode, 200, res.body)
    const report = reportSchema.parse(res.json())
    const path = '/sessions/' + report.id
    const cookie = String(res.headers['set-cookie']).split(';')[0]
    const attempt = { attemptId: report.attemptId }
    const post = (action: string, data: object = attempt) => request(path + '/' + action, data, cookie)
    const speak = (extra: object = {}) => post('tutor', { ...attempt, ...offer, ...extra })
    const close = () => request(path + '/tutor', undefined, cookie, 'DELETE')
    async function stream(current: Report = report) {
      const url = address.replace('http:', 'ws:') + '/api/v1' + path + '/stream/' + current.attemptId
      const socket = new WebSocket(url, { headers: { cookie, origin: address } })
      sockets.add(socket)
      const frames: ReturnType<typeof serverFrameSchema.parse>[] = []
      socket.on('message', (data) => frames.push(serverFrameSchema.parse(JSON.parse(data.toString()))))
      socket.on('close', () => sockets.delete(socket))
      const signal = AbortSignal.timeout(4000)
      await once(socket, 'message', { signal })
      assert.equal(frames[0]?.type, 'ready')
      const frame = Buffer.alloc(6448)
      frame.writeUInt32BE(1)
      Buffer.from(wav([new Int16Array(3200)])).copy(frame, 4)
      socket.send(frame)
      while (frames.length < 3) await once(socket, 'message', { signal })
      const cue = frames[2]
      assert.ok(cue.type === 'event' && cue.event.decision === 'review')
      assert.equal(cue.event.seq, current.lastSeq + 2)
      return { socket, frames }
    }
    return { report, cookie, path, attempt, post, speak, stream, close }
  }
  return { request, create, order, opened, active }
}

test('Arabic cues require operator enablement, live mode and per-session opt-in', async (t) => {
  const off = await fixture(t, { enabled: false })
  assert.equal((await off.request('/capabilities', undefined, '', 'GET')).json().arabicCues, undefined)
  assert.equal((await off.request('/sessions', start)).statusCode, 409)
  const f = await fixture(t, { naturalEnd: true })
  const capabilities = (await f.request('/capabilities', undefined, '', 'GET')).json()
  assert.equal(capabilities.arabicCues, true)
  assert.deepEqual(capabilities.interruptible, [])
  assert.equal((await f.request('/sessions', { ...start, consent: false })).statusCode, 400)
  for (const mode of ['exam', 'ayah', 'learn'])
    assert.equal((await f.request('/sessions', { ...start, mode })).statusCode, 409)
  for (const mode of ['exam', 'live']) {
    const session = await f.create({ ...start, mode, arabicCues: undefined })
    if (mode === 'live') {
      const { socket } = await session.stream()
      if (socket.readyState !== WebSocket.CLOSED)
        await once(socket, 'close', { signal: AbortSignal.timeout(4000) })
      const saved = await f.request(session.path, undefined, session.cookie, 'GET')
      assert.equal(saved.json().attempts[0].status, 'ended')
      assert.equal(saved.json().events[0].seq, offer.cueSeq)
    }
    assert.equal((await session.post('park')).statusCode, 409)
    assert.equal((await session.speak()).statusCode, 409)
  }
  assert.equal(f.opened.length, 0)
})

test('the grader releases before Arabic voice, and only the exact server finding can be spoken once', async (t) => {
  const f = await fixture(t)
  const a = await f.create()
  const other = await f.create()
  assert.equal((await a.post('park')).statusCode, 409)
  const { socket } = await a.stream()
  const closed = once(socket, 'close', { signal: AbortSignal.timeout(4000) })
  assert.equal((await a.speak()).statusCode, 409)
  assert.equal((await f.request(a.path + '/park', a.attempt, other.cookie)).statusCode, 404)
  const parked = await a.post('park')
  assert.equal(parked.statusCode, 200, parked.body)
  await closed
  const report = reportSchema.parse(parked.json())
  assert.equal(report.finishedAt, null)
  assert.equal(report.attempts[0].status, 'ended')
  assert.equal(report.durationMs, 200)
  assert.deepEqual(
    report.events.map((e) => e.seq),
    [2],
  )
  assert.deepEqual(f.order, ['grader', 'frame', 'drain', 'release'])
  assert.equal(
    (await f.request(a.path + '/tutor', { ...a.attempt, ...offer }, other.cookie)).statusCode,
    404,
  )
  assert.equal((await a.speak({ consent: false })).statusCode, 400)
  assert.equal((await a.speak({ cueText: 'client injection' })).statusCode, 400)
  assert.equal((await a.speak({ cueSeq: 1 })).statusCode, 409)
  assert.equal((await a.speak({ cueSeq: 19 })).statusCode, 409)
  assert.equal(f.opened.length, 0)
  const concurrent = await Promise.all([a.speak(), a.speak()])
  assert.deepEqual(concurrent.map((r) => r.statusCode).sort(), [200, 409])
  assert.deepEqual(f.order, ['grader', 'frame', 'drain', 'release', 'voice'])
  const [context, sdp, finding, cue] = f.opened[0]
  assert.equal(context.attemptId, report.attemptId)
  assert.equal(sdp, 'offer')
  assert.equal(finding, undefined)
  assert.equal(cue, arabicCue(report, report.events)?.text)
  assert.match(cue!, /الألف بعد الضاد/)
  assert.equal((await a.close()).statusCode, 204)
  assert.equal((await a.speak()).statusCode, 409)
  const finished = reportSchema.parse((await a.post('finish')).json())
  assert.equal(finished.attempts[0].cueSeq, 2)
  assert.ok(finished.finishedAt)
  assert.equal((await a.speak()).statusCode, 409)
  assert.equal(f.opened.length, 1)
})

test('disputed, dismissed and stale candidates are silent, and a retry needs new evidence', async (t) => {
  const f = await fixture(t)
  const a = await f.create()
  await a.stream()
  await a.post('park')
  for (const action of ['flag', 'dismiss']) {
    assert.equal((await a.post('dispute', { seq: 2, action })).statusCode, 200)
    assert.equal((await a.speak()).statusCode, 409)
  }
  const retry = reportSchema.parse((await a.post('retry', { ...a.attempt, ayah: 7 })).json())
  assert.notEqual(retry.attemptId, a.attempt.attemptId)
  assert.equal((await a.speak()).statusCode, 409)
  assert.equal((await a.post('park')).statusCode, 409)
  await a.stream(retry)
  assert.equal((await a.post('park', { attemptId: retry.attemptId })).statusCode, 200)
  assert.equal((await a.speak({ attemptId: retry.attemptId })).statusCode, 409)
  assert.equal(f.opened.length, 0)
  assert.equal((await a.speak({ attemptId: retry.attemptId, cueSeq: 4 })).statusCode, 200)
  assert.equal(f.opened[0][0].from, 7)
  assert.equal(f.active.has(retry.id), true)
  await a.post('finish', { attemptId: retry.attemptId })
  assert.equal(f.active.size, 0)
})

test('final corrections, restarts and upstream loss cancel pending Arabic speech while parking', async (t) => {
  for (const finalSignal of ['dismiss', 'restart', 'unassessed', 'provider-failure'] as const) {
    const f = await fixture(t, { finalSignal })
    const a = await f.create()
    const { socket, frames } = await a.stream()
    const closed = once(socket, 'close', { signal: AbortSignal.timeout(4000) })
    const response = await a.post('park')
    await closed
    assert.equal(response.statusCode, finalSignal === 'provider-failure' ? 409 : 200)
    if (response.statusCode === 200) {
      const parked = reportSchema.parse(response.json())
      assert.equal(parked.events.length, 2)
      assert.equal(frames.length, 3)
      assert.equal(arabicCue(parked, parked.events), undefined)
    }
    assert.equal((await a.speak()).statusCode, 409)
    assert.equal(f.opened.length, 0)
  }
})

test('a failed tutor negotiation uses its one-shot reservation and still allows finishing', async (t) => {
  const f = await fixture(t)
  const a = await f.create()
  await a.stream()
  await a.post('park')
  const failed = await a.speak({ sdp: 'unavailable' })
  assert.equal(failed.statusCode, 503)
  assert.doesNotMatch(failed.body, /simulated/)
  assert.equal((await a.speak()).statusCode, 409)
  assert.equal(f.opened.length, 1)
  assert.equal(f.active.size, 0)
  assert.equal((await a.post('finish')).statusCode, 200)
})
