import assert from 'node:assert/strict'
import test from 'node:test'
import { assessmentEventSchema, type Session } from '../shared/events.ts'
import {
  CorrectionPolicy,
  exampleTrace,
  interpretMadd,
  type Boundary,
  type Observation,
} from '../shared/policy.ts'

const session: Session = {
  id: 'student',
  attemptId: 'first',
  mode: 'live',
  language: 'en',
  surah: 1,
  from: 1,
  to: 7,
}
const location = { surah: 1, ayah: 7, word: 9 }
const boundary: Boundary = { location, kind: 'ayah', quiet: true, soundComplete: true, playback: false }
const short: Observation = {
  sessionId: session.id,
  attemptId: session.attemptId,
  provider: 'nabr',
  version: 'v2',
  location,
  observation: 'finding',
  rule: 'madd-lazim',
  pause: 'unknown',
  evidence: { code: 'short', site: 'first-alif', quality: 'clear', relativeCounts: 3 },
}

test('virtual clock: sustained vowel, breath, unapproved phrase, noise and playback cannot trigger a cue', () => {
  const trace = exampleTrace('madd')
  for (const e of trace) assessmentEventSchema.parse(e)
  assert.deepEqual(
    trace.map((e) => [e.timeMs, e.observation, e.decision]),
    [
      [200, 'heard', 'track'],
      [900, 'aligned', 'track'],
      [1750, 'finding', 'defer'],
      [2800, 'finding', 'interrupt'],
    ],
  )
  assert.equal(trace.at(-1)?.rule, 'madd-lazim')
  assert.equal(exampleTrace('ghunnah').at(-1)?.rule, 'ghunnah')
  assert.deepEqual(exampleTrace('ghunnah').at(-1)?.location, { surah: 108, ayah: 1, word: 1 })
  const retry = exampleTrace('retry')
  assert.equal(retry.filter((e) => e.decision === 'interrupt').length, 1)
  assert.deepEqual(
    retry.slice(-2).map((e) => [e.attemptId, e.observation]),
    [
      ['retry', 'heard'],
      ['retry', 'aligned'],
    ],
  )
})
test('exam, corrected and uncertain traces never interrupt', () => {
  for (const scenario of ['exam', 'corrected', 'uncertain'] as const)
    assert.ok(!exampleTrace(scenario).some((e) => e.decision === 'interrupt'))
  assert.equal(exampleTrace('exam').at(-1)?.decision, 'report')
  assert.equal(exampleTrace('corrected').at(-1)?.observation, 'dismissed')
  assert.equal(exampleTrace('uncertain').at(-1)?.observation, 'unassessed')
})
test('live review is gated even with clear evidence, high confidence or forged simulation token', () => {
  const policy = new CorrectionPolicy(session, Symbol('example-only'))
  assert.equal(policy.submit({ ...short, provider: 'example' }, 0), undefined)
  assert.equal(policy.submit({ ...short, sessionId: 'another' }, 1), undefined)
  assert.equal(policy.submit({ ...short, location: { ...location, word: 10 } }, 2), undefined)
  assert.equal(policy.submit({ ...short, confidence: 1 }, 3)?.decision, 'review')
  assert.equal(policy.pause(boundary, 4), undefined)
  assert.equal(policy.submit(short, 5), undefined)
  policy.retry('second')
  assert.equal(policy.submit(short, 6), undefined)
  assert.equal(policy.submit({ ...short, attemptId: 'second' }, 7)?.confidence, undefined)
  policy.finish(8, 500)
  assert.equal(policy.submit({ ...short, attemptId: 'second', phoneme: 1 }, 9), undefined)
  assert.equal(
    policy.submit({ ...short, attemptId: 'second', phoneme: 1 }, 10, true)?.decision,
    'report',
  )
  assert.equal(policy.submit({ ...short, attemptId: 'second', phoneme: 2 }, 510, true), undefined)
  assert.equal(policy.pause(boundary, 511), undefined)
})
test('stop-only ending choices are independent of the six-count first vowel', () => {
  for (const n of [2, 4, 6]) {
    assert.equal(interpretMadd('final-ya', n, 'stop'), 'allowed')
    const policy = new CorrectionPolicy(session)
    const ending: Observation = {
      ...short,
      rule: 'madd-arid',
      pause: 'stop',
      evidence: { code: 'ending', site: 'final-ya', relativeCounts: n },
    }
    assert.equal(policy.submit(ending, 1)?.reason, 'allowed-alternative')
    assert.equal(
      new CorrectionPolicy(session).submit(
        { ...ending, evidence: { ...ending.evidence, quality: 'poor' } },
        1,
      )?.observation,
      'unassessed',
    )
    assert.equal(policy.submit(short, 2)?.decision, 'review')
    assert.equal(interpretMadd('final-ya', n, 'joined'), 'uncertain')
    assert.equal(
      new CorrectionPolicy(session).submit({ ...ending, pause: 'joined' }, 1)?.observation,
      'unassessed',
    )
  }
  assert.equal(interpretMadd('first-alif', 2, 'joined'), 'short-first-alif')
  assert.equal(interpretMadd('first-alif', 6, 'stop'), 'allowed')
  assert.equal(interpretMadd(undefined, 2, 'stop'), 'uncertain')
})
