import { randomUUID } from 'node:crypto'
import { test, expect } from '@playwright/test'
import type { Observation, Session } from '../../contracts/client.ts'
import { installVoicePeer } from './voice-fixture.ts'

declare global {
  interface Window {
    fakeInput: { tracks: MediaStreamTrack[]; levels: GainNode[] }
  }
}

test('live Arabic review waits for quiet, closes Nabr, speaks once, and cancels on retry', async ({
  page,
}) => {
  const startedAt = new Date().toISOString()
  const attemptId = randomUUID()
  const session: Session = {
    id: randomUUID(),
    attemptId,
    surah: 1,
    from: 1,
    to: 7,
    mode: 'live',
    consent: true,
    language: 'en',
    arabicCues: true,
    durationMs: 0,
    startedAt,
    finishedAt: null,
    lastSeq: 0,
    peeks: 0,
    events: [],
    disputes: [],
    attempts: [{ id: attemptId, previousId: null, from: 1, startedAt, durationMs: 0, status: 'new' }],
  }
  const caption =
    'ملاحظة مبدئية من نَبْر في الكلمة الرابعة من الآية الأولى. راجع المدّ. جرّب إتمام صوت المدّ بما يناسب سرعة تلاوتك.'
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const tracks = () => page.evaluate(() => window.fakeInput.tracks.map((track) => track.readyState))
  const quiet = () =>
    page.evaluate(() => {
      window.fakeInput.levels.at(-1)!.gain.value = 0
    })
  const played = () => page.evaluate(() => window.cueTest.played)
  let calls = 0,
    closed = 0,
    parked = 0,
    retried = 0,
    frames = 0,
    unexpected = 0
  await page.route('**/api/v1/**', async (route) => {
    const req = route.request()
    const path = new URL(req.url()).pathname
    const attempt = session.attempts.at(-1)!
    if (path.endsWith('/capabilities'))
      return route.fulfill({
        json: {
          connected: true,
          tutor: true,
          arabicCues: true,
          rules: ['madd'],
          reasons: [],
          interruptible: [],
        },
      })
    if (path.endsWith('/sessions') && req.method() === 'POST') {
      expect(req.postDataJSON()).toMatchObject({
        consent: true,
        arabicCues: true,
        mode: 'live',
        surah: 1,
        from: 1,
      })
    }
    if (path.endsWith('/park')) {
      expect(req.postDataJSON()).toEqual({ attemptId: attempt.id })
      expect(await tracks()).toEqual(session.attempts.map(() => 'ended'))
      parked++
      attempt.status = 'ended'
    }
    if (path.endsWith('/tutor')) {
      if (req.method() === 'POST') {
        expect(attempt.status).toBe('ended')
        expect(req.postDataJSON()).toEqual({
          consent: true,
          attemptId: attempt.id,
          cueSeq: session.events.at(-1)!.seq,
          sdp: 'fake-offer',
        })
        expect(await tracks()).toEqual(session.attempts.map(() => 'ended'))
        calls++
        return route.fulfill({ json: { sdp: 'fake-answer' } })
      }
      if (req.method() === 'DELETE') {
        closed++
        return route.fulfill({ status: 204 })
      }
      return route.fulfill({ json: { active: true } })
    }
    if (path.endsWith('/retry')) {
      expect(req.postDataJSON()).toEqual({ attemptId, ayah: 1 })
      retried++
      session.attemptId = randomUUID()
      session.attempts.push({
        id: session.attemptId,
        previousId: attemptId,
        from: 1,
        startedAt,
        durationMs: 0,
        status: 'new',
      })
    }
    if (path.endsWith('/finish')) session.finishedAt = new Date().toISOString()
    if (req.method() === 'POST') return route.fulfill({ json: session })
    return route.fulfill({ json: [] })
  })
  await page.routeWebSocket('**/api/v1/sessions/*/stream/*', (ws) => {
    const attempt = session.attempts.at(-1)!
    attempt.status = 'streaming'
    let count = 0
    ws.onMessage((message) => {
      if (typeof message === 'string') return
      if (attempt.status !== 'streaming') unexpected++
      frames++
      count++
      attempt.durationMs += 200
      session.durationMs += 200
      if (count !== 2 && count !== 3) return
      const aligned = count === 2
      const event: Observation = {
        v: 1,
        sessionId: session.id,
        attemptId: attempt.id,
        seq: ++session.lastSeq,
        timeMs: attempt.durationMs,
        provider: 'nabr',
        version: 'v2',
        location: { surah: 1, ayah: 1, word: 4 },
        pause: 'unknown',
        observation: aligned ? 'aligned' : 'finding',
        decision: aligned ? 'track' : 'review',
        reason: aligned ? 'position-only' : 'unvalidated',
        evidence: { code: aligned ? 'confirmed' : 'madd_missed_02' },
        ...(aligned ? {} : { rule: 'madd' }),
      }
      if (!aligned) session.events.push(event)
      ws.send(JSON.stringify({ type: 'event', event }))
    })
    ws.send(JSON.stringify({ type: 'ready', attemptId: attempt.id }))
  })
  await page.addInitScript(installVoicePeer, caption)
  await page.addInitScript(() => {
    window.fakeInput = { tracks: [], levels: [] }
    Object.defineProperty(MediaDevices.prototype, 'getUserMedia', {
      value: async () => {
        const ctx = new AudioContext()
        const source = ctx.createOscillator()
        const level = ctx.createGain()
        const dest = ctx.createMediaStreamDestination()
        source.connect(level).connect(dest)
        level.gain.value = 0.15
        source.start()
        await ctx.resume()
        window.fakeInput.tracks.push(...dest.stream.getTracks())
        window.fakeInput.levels.push(level)
        return dest.stream
      },
    })
  })
  await page.goto('/#live')
  await page.locator('.language').click()
  await button('Start reciting').click()
  await page.getByRole('checkbox', { name: /Nabr/ }).check()
  const optIn = page.getByRole('checkbox', { name: /Arabic voice corrections/i })
  await expect(optIn).not.toBeChecked()
  await optIn.check()
  await button('Agree and start').click()

  // The aligned end and delayed grade are present for >500 ms of continuous
  // input. Neither an alignment nor the grade alone can stop the learner.
  await expect.poll(() => frames).toBeGreaterThanOrEqual(7)
  expect(parked).toBe(0)
  expect(calls).toBe(0)
  expect(await tracks()).toEqual(['live'])
  await quiet()
  await expect(button('Skip cue')).toBeVisible()
  await expect.poll(() => played(), { timeout: 9000 }).toBe(1)
  await expect(page.locator('.meter strong')).toHaveText('Paused')
  expect(calls).toBe(1)
  expect(parked).toBe(1)
  expect(closed).toBe(1)
  expect(await tracks()).toEqual(['ended'])
  expect(await page.evaluate(() => window.cueTest.sentAudio)).toBe(false)
  const firstFrames = frames
  await button('Repeat ayah').click()
  await expect.poll(() => frames - firstFrames).toBeGreaterThanOrEqual(6)
  expect(retried).toBe(1)
  expect(calls).toBe(1)
  expect(await tracks()).toEqual(['ended', 'live'])
  await quiet()
  await expect.poll(() => calls).toBe(2)
  await button('Skip cue').click()
  await expect(page.locator('.meter strong')).toHaveText('Paused')
  await expect.poll(() => closed).toBe(2)
  // Delayed transcript and audio events from the cancelled peer must do nothing.
  await page.waitForTimeout(1600)
  expect(await played()).toBe(1)
  expect(parked).toBe(2)
  expect(unexpected).toBe(0)
  expect(await tracks()).toEqual(['ended', 'ended'])
  expect(await page.evaluate(() => window.cueTest.inputs.map((track) => track.readyState))).toEqual([
    'ended',
    'ended',
  ])
  await button('Finish').click()
  expect(await tracks()).toEqual(['ended', 'ended'])
})
