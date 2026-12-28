import { test } from 'node:test'
import assert from 'node:assert/strict'
import { CoachTiming, receipt, RepeatDetector } from '../web/src/coach-turn.ts'

test('a new sustained onset interrupts coaching, a tap and continuous recitation do not', () => {
  const detector = new RepeatDetector()
  for (let i = 0; i < 50; i++) assert.equal(detector.observe(0.63, i >= 30), false)
  for (let i = 0; i < 10; i++) assert.equal(detector.observe(0.1, true), false)
  assert.equal(detector.observe(0.9, true), false)
  assert.equal(detector.observe(0.05, true), false)
  for (let i = 0; i < 4; i++) assert.equal(detector.observe(0.54, true), false)
  assert.equal(detector.observe(0.51, true), true)
})

test('timing includes local alert transit and output lead, records first playback exactly once', () => {
  const result = new CoachTiming(receipt(Date.now() - 10), 6, 2, true)
  result.mark('pause')
  result.mark('request')
  result.mark('audio')
  assert.equal(result.elapsed.playback, undefined)
  result.mark('playback', 42)
  const start = result.elapsed.playback!
  assert.ok(start - result.elapsed.audio! >= 41)
  result.mark('playback', 999)
  assert.equal(result.elapsed.playback, start)
})
