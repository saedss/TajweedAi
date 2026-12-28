import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import WebSocket, { WebSocketServer } from 'ws'
import { decode, encode } from '@msgpack/msgpack'
import { buildApp } from '../server/app.ts'
import { createNabr } from '../server/providers/nabr.ts'
import { reportSchema, serverFrameSchema, type Report } from '../server/schema.ts'
import type { AssessmentFactory, Tutor } from '../server/stream.ts'
import type { AssessmentEvent } from '../shared/events.ts'
import { arabicCue } from '../shared/arabic-cue.ts'
import { wav } from '../web/src/pcm.ts'
import { TestStore } from './server.fixture.ts'

const start = { surah: 1, from: 1, to: 7, mode: 'live', language: 'ar', consent: true, arabicCues: true }
const offer = { sdp: 'offer', consent: true, cueSeq: 2 }
type FinalSignal = 'dismiss' | 'restart' | 'unassessed' | 'provider-failure'
type NabrScenario = {
  issue: 'letters_mismatch' | 'omission' | 'substitution' | 'tadeef_missed'
  liveShaddah?: boolean
  sirat?: boolean
  final?: 'extra' | 'restart'
}

// Use the production adapter, including its MessagePack decoder and correction policy.
// No frame from the client or provider declares a pause or reaches the last word.
async function loopbackNabr(
  t: TestContext,
  scenarios: NabrScenario[],
  order: string[],
): Promise<AssessmentFactory> {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 })
  t.after(() => {
    for (const socket of server.clients) socket.terminate()
    server.close()
  })
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  let index = 0
  server.on('connection', (socket) => {
    const scenario = scenarios[index++]
    assert.ok(scenario, 'unexpected attempt')
    const id = 'attempt-' + index
    const target = { chapter: 1, verse: scenario.sirat ? 6 : 1, word: 2 }
    const first = { ...target, word: 1 }
    function result(request_id: string, changes: object) {
      socket.send(
        encode({
          event: 'TILAWA_RESULT',
          websocket_id: id,
          chapter_index: 1,
          exit_code: 6,
          searching: false,
          request_id,
          confirmed_words: [],
          pending_words: [],
          letter_mistakes: [],
          tajweed_mistakes: [],
          skipped_words: [],
          substituted_words: [],
          ...changes,
        }),
      )
    }
    socket.on('message', (data, binary) => {
      assert.ok(binary && Buffer.isBuffer(data))
      const packet = decode(data) as { method: string; audio?: Uint8Array }
      order.push(packet.method)
      if (packet.method === 'START_TILAWA_SESSION') {
        socket.send(encode({ event: 'TILAWA_SESSION_STARTED', session_id: id, exit_code: 6 }))
      } else if (packet.method === 'CHECK_TILAWA_AUDIO') {
        assert.equal(packet.audio?.byteLength, 6444)
        const { issue } = scenario
        result('alignment', { confirmed_words: [issue === 'omission' ? first : target] })
        const grade =
          issue === 'omission'
            ? { skipped_words: [target] }
            : issue === 'substitution'
              ? { substituted_words: [target] }
              : {
                  letter_mistakes: [
                    {
                      ...target,
                      letter: 1,
                      error_code: issue,
                      ...(scenario.sirat
                        ? {
                            message: 'لايمكن لفظ (حركة الكسر في حرف ص) في كلمة (الصِّرَاطَ) كـ (ضمة)',
                            speech_like: 'الصِّرَاطَ',
                          }
                        : { message: 'untrusted provider text' }),
                    },
                  ],
                }
        result('grade', grade)
        result('repeat', grade)
        if (scenario.liveShaddah)
          result('specific', {
            letter_mistakes: [{ ...target, letter: 1, error_code: 'tadeef_missed' }],
          })
      } else {
        assert.equal(packet.method, 'RESET_TILAWA_SESSION')
        if (scenario.final) {
          const restart = scenario.final === 'restart'
          result('final', {
            confirmed_words: restart ? [first] : [],
            letter_mistakes: [{ ...(restart ? first : target), letter: 1, error_code: 'tadeef_missed' }],
          })
        }
        socket.send(encode({ event: 'TILAWA_SESSION_ENDED', session_id: id }))
      }
    })
  })
  return (session, handlers) =>
    createNabr(
      session,
      { ...handlers, apiKey: 'fixture-only', privacyConfirmed: true },
      () => new WebSocket('ws://127.0.0.1:' + address.port),
    )
}

function checkSpokenPrompt(text: string | undefined): asserts text is string {
  assert.ok(text && text.length <= 100)
  assert.match(text, /[ً-ْ]/u)
  const unmarked = text.replace(/\p{M}/gu, '')
  assert.doesNotMatch(
    unmarked,
    /[a-zA-Z]|\p{N}|نبر|شوية|تاني|مش |(?:الآية|الكلمة) (?:رقم|الأولى|التانية|الثانية|التاسعة|السابعة)/u,
  )
}

async function fixture(
  t: TestContext,
  options: {
    enabled?: boolean
    finalSignal?: FinalSignal
    naturalEnd?: boolean
    holdPrepare?: Promise<void>
    nabr?: NabrScenario[]
  } = {},
) {
  const store = new TestStore()
  const order: string[] = []
  const opened: Parameters<Tutor['open']>[] = []
  const spoken: Parameters<NonNullable<Tutor['speak']>>[] = []
  const active = new Set<string>()
  const sockets = new Set<WebSocket>()
  const tutor: Tutor = {
    async prepare(session, sdp) {
      order.push('prepare')
      active.add(session.id)
      if (options.holdPrepare) await options.holdPrepare
      if (sdp === 'unavailable') throw Error('private voice failure')
      return { sdp: 'prepared-answer' }
    },
    speak(...args) {
      order.push('speak')
      spoken.push(args)
    },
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
    assessment: options.nabr ? await loopbackNabr(t, options.nabr, order) : assessment,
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
      Buffer.from(wav([new Int16Array(3200).fill(256)])).copy(frame, 4)
      socket.send(frame)
      while (frames.length < 3) await once(socket, 'message', { signal })
      const cue = frames[2]
      assert.ok(cue.type === 'event' && cue.event.decision === 'review')
      assert.equal(cue.event.seq, current.lastSeq + 2)
      return { socket, frames, review: cue.event }
    }
    const prepare = (extra: object = {}) =>
      post('tutor/prepare', { ...attempt, sdp: 'offer', consent: true, ...extra })
    const prompt = (extra: object = {}) => post('tutor/speak', { ...attempt, cueSeq: 2, ...extra })
    const stop = (id = report.attemptId) =>
      request(path + '/tutor/prepared/' + id, undefined, cookie, 'DELETE')
    return { report, cookie, path, attempt, post, speak, stream, close, prepare, prompt, stop }
  }
  return { address, request, create, order, opened, active, spoken }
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
  assert.equal(cue, arabicCue(report, report.events)?.phrases.join(' '))
  checkSpokenPrompt(cue)
  assert.equal(cue, 'رَاجِعِ الْمَدَّيْنِ.')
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

test('a mid-ayah letter mismatch, shaddah, omission and substitution each permit one formal Arabic cue on fresh attempts', async (t) => {
  const scenarios: NabrScenario[] = [
    { issue: 'letters_mismatch' },
    { issue: 'tadeef_missed' },
    { issue: 'omission' },
    { issue: 'substitution' },
  ]
  const f = await fixture(t, { nabr: scenarios })
  const a = await f.create({ ...start, language: 'ar-EG' })
  let current = a.report
  for (const [index, { issue }] of scenarios.entries()) {
    const { attemptId } = current
    const { review, frames } = await a.stream(current)
    assert.deepEqual(review.location, { surah: 1, ayah: 1, word: 2 })
    assert.equal(review.evidence.code, issue)
    assert.equal(review.pause, 'unknown')
    assert.equal(review.reason, 'unvalidated')
    assert.equal(review.attemptId, attemptId)
    const cue = arabicCue(current, [review])
    assert.ok(cue)
    assert.equal(cue.seq, review.seq)
    assert.deepEqual(cue.location, review.location)
    assert.equal(f.opened.length, index)
    assert.deepEqual(f.order.slice(-2), ['START_TILAWA_SESSION', 'CHECK_TILAWA_AUDIO'])
    // No manual boundary, silence packet, later word or end-of-ayah signal is required.
    const parked = reportSchema.parse((await a.post('park', { attemptId })).json())
    assert.equal(parked.attempts.at(-1)?.durationMs, 200)
    assert.equal(parked.events.filter((e) => e.attemptId === attemptId).length, 1)
    assert.equal(frames.length, 3)
    assert.equal(f.order.at(-1), 'RESET_TILAWA_SESSION')
    assert.equal(arabicCue(parked, parked.events)?.seq, cue.seq)
    if (index === 1) {
      assert.equal((await a.speak({ attemptId, cueSeq: current.lastSeq })).statusCode, 409)
    }
    assert.equal((await a.speak({ attemptId, cueSeq: cue.seq })).statusCode, 200)
    assert.equal(f.opened.length, index + 1)
    const [context, , evidence, text] = f.opened[index]
    assert.equal(context.attemptId, attemptId)
    assert.equal(context.language, 'ar-EG')
    assert.equal(evidence, undefined)
    checkSpokenPrompt(text)
    assert.equal(text, cue.phrases.join(' '))
    if (issue === 'letters_mismatch') assert.equal(text, 'رَاجِعِ الْحُرُوفَ وَالْحَرَكَاتِ.')
    assert.equal((await a.close()).statusCode, 204)
    if (index === 0) assert.equal((await a.speak({ attemptId, cueSeq: cue.seq })).statusCode, 409)
    if (index + 1 < scenarios.length) {
      current = reportSchema.parse((await a.post('retry', { attemptId, ayah: 1 })).json())
      assert.equal(current.attempts.at(-1)?.previousId, attemptId)
      assert.equal(arabicCue(current, current.events), undefined)
      if (index === 1) assert.equal((await a.speak({ attemptId, cueSeq: cue.seq })).statusCode, 409)
    }
  }
  const finished = reportSchema.parse((await a.post('finish', { attemptId: current.attemptId })).json())
  assert.deepEqual(
    finished.attempts.map((a) => a.cueSeq),
    [2, 4, 6, 8],
  )
})

test('more specific live evidence before parking supersedes the original offer without speaking twice', async (t) => {
  const f = await fixture(t, { nabr: [{ issue: 'letters_mismatch', liveShaddah: true }] })
  const a = await f.create()
  const { socket, frames, review } = await a.stream()
  if (frames.length < 4) await once(socket, 'message', { signal: AbortSignal.timeout(4000) })
  const initial = arabicCue(a.report, [review])
  assert.ok(initial)
  const parked = reportSchema.parse((await a.post('park')).json())
  const updated = arabicCue(parked, parked.events)
  assert.ok(updated)
  assert.equal(parked.events[1].rule, 'shaddah')
  assert.equal(updated.seq, parked.events[1].seq)
  assert.equal((await a.speak({ cueSeq: initial.seq })).statusCode, 409)
  assert.equal((await a.speak({ cueSeq: updated.seq })).statusCode, 200)
  assert.equal(f.opened.length, 1)
  assert.equal(f.opened[0][3], updated.phrases.join(' '))
  assert.notEqual(updated.text, initial.text)
})

test('final-only Nabr findings never replace live speech or revive a restarted opening', async (t) => {
  for (const final of ['extra', 'restart'] as const) {
    const f = await fixture(t, { nabr: [{ issue: 'letters_mismatch', final }] })
    const a = await f.create()
    const { review, frames } = await a.stream()
    const initial = arabicCue(a.report, [review])
    assert.ok(initial)
    const parked = reportSchema.parse((await a.post('park')).json())
    const late = parked.events.at(-1)!
    assert.equal(late.evidence.code, 'tadeef_missed')
    assert.equal(late.decision, 'report')
    assert.equal(late.reason, 'report-only')
    assert.equal(frames.length, 3)
    assert.equal((await a.speak({ cueSeq: late.seq })).statusCode, 409)
    if (final === 'restart') {
      assert.equal(parked.events[0].decision, 'ignore')
      assert.equal(arabicCue(parked, parked.events), undefined)
      assert.equal((await a.speak({ cueSeq: initial.seq })).statusCode, 409)
      assert.equal(f.opened.length, 0)
    } else {
      assert.deepEqual(arabicCue(parked, parked.events), initial)
      assert.equal((await a.speak({ cueSeq: initial.seq })).statusCode, 200)
      assert.equal(f.opened[0][3], initial.phrases.join(' '))
    }
  }
})

test('disputes block the omitted word before a pending tutor offer can use it', async (t) => {
  for (const action of ['flag', 'dismiss']) {
    const f = await fixture(t, { nabr: [{ issue: 'omission' }] })
    const a = await f.create()
    const { review } = await a.stream()
    assert.equal(review.rule, 'omission')
    assert.ok(arabicCue(a.report, [review]))
    const [disputed, parked] = await Promise.all([
      a.post('dispute', { seq: review.seq, action }),
      a.post('park'),
    ])
    assert.equal(disputed.statusCode, 200)
    assert.equal(parked.statusCode, 200)
    assert.equal((await a.speak({ cueSeq: review.seq })).statusCode, 409)
    assert.equal(f.opened.length, 0)
  }
})

test('Nabr detail survives parking and the server sends only the short targeted tip to the voice', async (t) => {
  const f = await fixture(t, { nabr: [{ issue: 'letters_mismatch', sirat: true }] })
  const a = await f.create({ ...start, language: 'en' })
  const { review } = await a.stream(a.report)
  assert.deepEqual(review.evidence.articulation, { target: 'sad-kasra', heard: 'damma' })
  const attemptId = a.report.attemptId
  const parked = reportSchema.parse((await a.post('park', { attemptId })).json())
  const cue = arabicCue(parked, parked.events)!
  assert.equal(cue.seq, review.seq)
  assert.match(cue.detail!, /ضمة بدلًا من كسرة الصاد/)
  assert.doesNotMatch(JSON.stringify(parked), /لايمكن|speech_like|الصِّرَاطَ/)
  assert.equal((await a.speak({ attemptId, cueSeq: cue.seq })).statusCode, 200)
  assert.equal(f.opened.length, 1)
  assert.equal(f.opened[0][3], 'اِكْسِرِ الصَّادَ.')
  assert.equal(f.opened[0][2], undefined)
})

const fast = { ...start, fastCues: true }

test('a prepared tutor needs a second opt-in and a live, listening route in the same guest', async (t) => {
  const f = await fixture(t)
  assert.equal((await f.request('/capabilities', undefined, '', 'GET')).json().fastCues, true)
  for (const patch of [{ mode: 'exam' }, { mode: 'ayah' }, { arabicCues: undefined }])
    assert.equal((await f.request('/sessions', { ...fast, ...patch })).statusCode, 409)
  const ordinary = await f.create()
  await ordinary.stream()
  assert.equal((await ordinary.prepare()).statusCode, 409)
  const a = await f.create(fast)
  assert.equal((await a.prepare()).statusCode, 409)
  const { frames } = await a.stream()
  assert.ok(frames[1].type === 'event' && !('reportedAtMs' in frames[1]))
  assert.ok(frames[2].type === 'event' && (frames[2].reportedAtMs ?? 0) > 0)
  assert.equal((await a.prepare({ consent: false })).statusCode, 400)
  assert.equal((await a.prepare({ cueSeq: 2 })).statusCode, 400)
  const other = await f.request(
    a.path + '/tutor/prepare',
    { ...a.attempt, sdp: 'offer', consent: true },
    ordinary.cookie,
  )
  assert.equal(other.statusCode, 404)
  assert.equal(f.active.size, 0)
  assert.deepEqual((await a.prepare()).json(), { sdp: 'prepared-answer' })
  assert.equal((await a.prepare()).statusCode, 409)
  assert.equal((await a.prompt()).statusCode, 409)
  assert.equal((await a.speak()).statusCode, 409)
  assert.equal(f.spoken.length, 0)
  const report = reportSchema.parse((await a.post('park')).json())
  assert.ok(!JSON.stringify(report).includes('reportedAtMs'))
  assert.equal((await a.prompt({ cueText: 'سَلَامٌ' })).statusCode, 400)
  assert.equal((await a.prompt({ cueSeq: 1 })).statusCode, 409)
  const simultaneous = await Promise.all([a.prompt(), a.prompt()])
  assert.deepEqual(simultaneous.map((r) => r.statusCode).sort(), [204, 409])
  assert.deepEqual(f.spoken, [[report.id, report.attemptId, 'رَاجِعِ الْمَدَّيْنِ.']])
  assert.deepEqual(f.order.slice(-4), ['prepare', 'drain', 'release', 'speak'])
  assert.equal((await a.stop()).statusCode, 204)
  assert.equal((await a.stop()).statusCode, 204)
  assert.equal((await a.speak()).statusCode, 409)
  assert.equal(f.active.size, 0)
})

test('a repeated confirmed contrast adds a second short sentence, with stale prompt/close isolation', async (t) => {
  const f = await fixture(t, { nabr: Array(2).fill({ issue: 'letters_mismatch', sirat: true }) })
  const a = await f.create(fast)
  let session = a.report
  for (let i = 0; i < 2; i++) {
    const { attemptId } = session
    const { review } = await a.stream(session)
    assert.equal((await a.prepare({ attemptId })).statusCode, 200)
    if (i) {
      assert.equal((await a.stop()).statusCode, 204)
      assert.equal((await a.close()).statusCode, 204)
      assert.ok(f.active.has(session.id))
      assert.equal((await a.prompt()).statusCode, 409)
    }
    const parked = reportSchema.parse((await a.post('park', { attemptId })).json())
    const phrases = arabicCue({ ...parked, from: parked.attempts.at(-1)!.from }, parked.events)!.phrases
    assert.equal(phrases.length, i + 1)
    assert.equal(phrases[0], 'اِكْسِرِ الصَّادَ.')
    assert.equal((await a.prompt({ attemptId, cueSeq: review.seq })).statusCode, 204)
    assert.deepEqual(f.spoken.at(-1), [session.id, attemptId, phrases.join(' ')])
    if (!i) session = reportSchema.parse((await a.post('retry', { attemptId, ayah: 6 })).json())
    else await a.post('finish', { attemptId })
    assert.equal(f.active.size, 0)
  }
})

test('unconfirmed, disputed and withdrawn findings cannot use the prepared voice', async (t) => {
  for (const finalSignal of [
    'provider-failure',
    'dismiss',
    'restart',
    'unassessed',
    undefined,
  ] as const) {
    const f = await fixture(t, { finalSignal })
    const a = await f.create(fast)
    await a.stream()
    assert.equal((await a.prepare()).statusCode, 200)
    await a.post('park')
    if (!finalSignal) await a.post('dispute', { action: 'flag', seq: 2 })
    assert.equal((await a.prompt()).statusCode, 409)
    assert.equal(f.spoken.length, 0)
    await a.post('finish')
    assert.equal(f.active.size, 0)
  }
})

test('negotiation failure, cancellation and a dropped grader cannot cause another paid call', async (t) => {
  const f = await fixture(t)
  for (const condition of ['close', 'failure', 'drop']) {
    const a = await f.create(fast)
    const { socket } = await a.stream()
    if (condition === 'close') await a.stop()
    if (condition === 'failure') {
      const failure = await a.prepare({ sdp: 'unavailable' })
      assert.equal(failure.statusCode, 503)
      assert.doesNotMatch(failure.body, /private voice failure/)
    }
    if (condition === 'drop') {
      assert.equal((await a.prepare()).statusCode, 200)
      socket.terminate()
      await t.waitFor(() => assert.equal(f.active.size, 0))
    }
    assert.equal((await a.prepare()).statusCode, 409)
    await a.post('park')
    assert.equal((await a.prompt()).statusCode, 409)
    assert.equal((await a.speak()).statusCode, 409)
    assert.equal(f.active.size, 0)
  }
  assert.equal(f.opened.length, 0)
  assert.equal(f.spoken.length, 0)
})

test('slow preparation never blocks finish or logout and a late SDP answer is discarded', async (t) => {
  for (const action of ['finish', 'logout']) {
    let release!: () => void
    const holdPrepare = new Promise<void>((resolve) => {
      release = resolve
    })
    const f = await fixture(t, { holdPrepare })
    const a = await f.create(fast)
    await a.stream()
    const pending = Promise.resolve(a.prepare())
    try {
      await t.waitFor(() => assert.equal(f.active.size, 1))
      const response =
        action === 'finish' ? a.post('finish') : f.request('/guest', undefined, a.cookie, 'DELETE')
      await Promise.race([
        Promise.resolve(response),
        new Promise((_, reject) => setTimeout(() => reject(Error('blocked')), 1500).unref()),
      ])
      assert.equal(f.active.size, 0)
    } finally {
      release()
    }
    assert.equal((await pending).statusCode, 503)
    assert.equal(f.spoken.length, 0)
  }
})

test('question uses the exact parked Nabr finding without automatic cue consent, then stops on dispute', async (t) => {
  const f = await fixture(t, { enabled: false, nabr: [{ issue: 'letters_mismatch', sirat: true }] })
  const a = await f.create({ ...start, from: 6, arabicCues: undefined })
  const { review } = await a.stream()
  const selection = { ...a.attempt, findingSeq: review.seq }
  const body = { ...selection, consent: true, sdp: 'offer' }
  assert.equal((await a.post('park', { ...selection, findingSeq: 1 })).statusCode, 409)
  assert.equal((await a.post('tutor', body)).statusCode, 409)
  assert.equal((await a.post('park', selection)).statusCode, 200)
  assert.equal((await a.post('tutor', { ...body, cueSeq: review.seq })).statusCode, 400)
  assert.equal((await a.post('tutor', { ...body, guidance: 'user supplied' })).statusCode, 400)
  assert.equal((await a.post('tutor', { ...body, findingSeq: 1 })).statusCode, 409)
  assert.equal(f.opened.length, 0)
  assert.equal((await a.post('tutor', body)).statusCode, 200)
  const [, , validated, cue, note] = f.opened[0]
  assert.equal(validated, undefined)
  assert.equal(cue, undefined)
  assert.deepEqual(note?.location, { surah: 1, ayah: 6, word: 2 })
  assert.equal(note?.previous, false)
  assert.match(note!.detail!, /كسرة الصاد/)
  assert.match(note!.guidance, /الصَّادَ/)
  assert.doesNotMatch(
    JSON.stringify(note),
    /لايمكن|الصِّرَاطَ|message|speech_like|sessionId|letters_mismatch/,
  )
  assert.deepEqual(f.order.slice(-2), ['RESET_TILAWA_SESSION', 'voice'])
  assert.ok(f.active.has(a.report.id))
  assert.equal((await a.post('dispute', { seq: review.seq, action: 'flag' })).statusCode, 200)
  assert.equal(f.active.size, 0)
  assert.equal((await a.post('tutor', body)).statusCode, 409)
  assert.equal(f.opened.length, 1)
})

test('late withdrawal at park invalidates the question instead of substituting a lesson', async (t) => {
  for (const finalSignal of ['dismiss', 'restart', 'unassessed', 'provider-failure'] as const) {
    const f = await fixture(t, { finalSignal })
    const a = await f.create()
    const { review } = await a.stream()
    const selection = { ...a.attempt, findingSeq: review.seq }
    const parked = await a.post('park', selection)
    assert.ok([200, 409].includes(parked.statusCode))
    assert.equal((await a.post('tutor', { ...selection, consent: true, sdp: 'offer' })).statusCode, 409)
    assert.equal(f.opened.length, 0)
  }
})

test('a parked hands-free retry can discuss its previous cue until a new review arrives', async (t) => {
  const f = await fixture(t)
  const a = await f.create(fast)
  const { review } = await a.stream()
  assert.equal((await a.prepare()).statusCode, 200)
  assert.equal((await a.post('park')).statusCode, 200)
  assert.equal((await a.prompt()).statusCode, 204)
  const retry = reportSchema.parse((await a.post('retry', { ...a.attempt, ayah: 7 })).json())
  const url = a.path + '/stream/' + retry.attemptId
  const socket = new WebSocket(f.address.replace('http:', 'ws:') + '/api/v1' + url, {
    headers: { cookie: a.cookie, origin: f.address },
  })
  t.after(() => socket.terminate())
  await once(socket, 'message', { signal: AbortSignal.timeout(4000) })
  const selection = { attemptId: retry.attemptId, findingSeq: review.seq }
  assert.equal((await a.prepare({ attemptId: retry.attemptId })).statusCode, 200)
  assert.equal((await a.post('park', selection)).statusCode, 200)
  assert.equal(f.active.size, 0)
  assert.equal((await a.post('tutor', { ...selection, sdp: 'offer', consent: true })).statusCode, 200)
  assert.equal(f.opened[0][4]?.previous, true)
  assert.deepEqual(f.opened[0][4]?.location, review.location)
  const later = reportSchema.parse(
    (await a.post('retry', { attemptId: retry.attemptId, ayah: 7 })).json(),
  )
  const next = await a.stream(later)
  assert.equal((await a.post('park', { ...selection, attemptId: later.attemptId })).statusCode, 409)
  assert.equal(
    (await a.post('park', { findingSeq: next.review.seq, attemptId: later.attemptId })).statusCode,
    200,
  )
})
