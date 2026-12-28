import { test, expect } from '@playwright/test'
import type { Observation, Session } from '../../contracts/client.ts'
import { installVoicePeer } from './voice-fixture.ts'
import { randomUUID } from 'node:crypto'

declare global {
  interface Window {
    learner: { mic: MediaStreamTrack[]; gain?: GainNode }
  }
}

for (const mode of ['automatic', 'interrupt', 'withdrawn', 'denied'] as const)
  test('hands-free Al-Fatihah • ' + mode, async ({ page }, info) => {
    const attemptId = randomUUID(),
      startedAt = new Date().toISOString()
    const session: Session = {
      id: randomUUID(),
      attemptId,
      surah: 1,
      from: 6,
      to: 7,
      language: 'ar',
      mode: 'live',
      consent: true,
      arabicCues: true,
      fastCues: true,
      durationMs: 0,
      startedAt,
      finishedAt: null,
      peeks: 0,
      lastSeq: 0,
      events: [],
      disputes: [],
      attempts: [{ id: attemptId, previousId: null, from: 6, startedAt, durationMs: 0, status: 'new' }],
    }
    let preparations = 0,
      speaks = 0,
      parks = 0,
      retried = 0,
      closed = 0,
      leaked = 0,
      frames = 0
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    const mobile = mode === 'interrupt'
    if (mobile) await page.setViewportSize({ width: 390, height: 844 })
    await page.addInitScript(installVoicePeer, null)
    await page.addInitScript(() => {
      window.learner = { mic: [] }
      const start = OscillatorNode.prototype.start
      OscillatorNode.prototype.start = function (when?: number) {
        if (this.onended) this.disconnect()
        return start.call(this, when)
      }
      Object.defineProperty(MediaDevices.prototype, 'getUserMedia', {
        value: async () => {
          const ctx = new AudioContext()
          const gain = ctx.createGain(),
            dest = ctx.createMediaStreamDestination(),
            tone = ctx.createOscillator()
          tone.connect(gain).connect(dest)
          tone.start()
          gain.gain.value = 0.14
          window.learner.gain = gain
          await ctx.resume()
          window.learner.mic.push(...dest.stream.getTracks())
          return dest.stream
        },
      })
    })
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
            fastCues: true,
            rules: [],
            reasons: [],
            interruptible: [],
          },
        })
      if (path.endsWith('/sessions'))
        expect(req.postDataJSON()).toMatchObject({
          arabicCues: true,
          fastCues: true,
          mode: 'live',
          from: 6,
        })
      if (path.endsWith('/tutor/prepare')) {
        expect(attempt.status).toBe('streaming')
        expect(req.postDataJSON()).toEqual({ attemptId: attempt.id, sdp: 'fake-offer', consent: true })
        preparations++
        return route.fulfill({ json: { sdp: 'answer' } })
      }
      if (path.endsWith('/park')) {
        expect(await page.evaluate(() => window.learner.mic.map((t) => t.readyState))).toEqual(['live'])
        await page.evaluate(() => (window.learner.gain!.gain.value = 0))
        parks++
        attempt.status = 'ended'
        if (mode === 'withdrawn')
          session.events.push({ ...session.events[0], seq: ++session.lastSeq, observation: 'dismissed' })
      }
      if (path.endsWith('/tutor/speak')) {
        expect(attempt.status).toBe('ended')
        expect(req.postDataJSON()).toEqual({ attemptId, cueSeq: 1 })
        speaks++
        if (mode === 'denied') return route.fulfill({ status: 409, json: { error: 'stale-cue' } })
        await route.fulfill({ status: 204 })
        await page.evaluate(
          (duration) => window.cueTest.speak!(duration, 'اِكْسِرِ الصَّادَ.'),
          mode === 'interrupt' ? 1.12 : 0.52,
        )
        return
      }
      if (path.includes('/tutor/prepared/')) {
        expect(req.method()).toBe('DELETE')
        closed++
        return route.fulfill({ status: 204 })
      }
      if (path.endsWith('/retry')) {
        expect(req.postDataJSON()).toEqual({ attemptId, ayah: 6 })
        attempt.cueSeq = 1
        retried++
        session.attemptId = randomUUID()
        session.attempts.push({
          id: session.attemptId,
          previousId: attemptId,
          from: 6,
          status: 'new',
          startedAt,
          durationMs: 0,
        })
      }
      if (path.endsWith('/finish')) session.finishedAt = new Date().toISOString()
      if (path.endsWith('/tutor')) throw Error('Unexpected cold voice call')
      return route.fulfill({ json: session })
    })
    let signal = () => {}
    await page.routeWebSocket('**/api/v1/sessions/*/stream/*', (ws) => {
      const attempt = session.attempts.at(-1)!
      attempt.status = 'streaming'
      ws.onMessage((data) => {
        if (typeof data === 'string') return
        if (attempt.status !== 'streaming') leaked++
        frames++
      })
      signal = () => {
        const event: Observation = {
          v: 1,
          seq: ++session.lastSeq,
          timeMs: 700,
          sessionId: session.id,
          attemptId: attempt.id,
          provider: 'nabr',
          version: 'v2',
          location: { surah: 1, ayah: 6, word: 2 },
          pause: 'unknown',
          decision: 'review',
          observation: 'finding',
          rule: 'letter-or-vowel',
          evidence: { code: 'letters_mismatch', articulation: { target: 'sad-kasra', heard: 'fatha' } },
          reason: 'unvalidated',
        }
        session.events.push(event)
        ws.send(JSON.stringify({ type: 'event', event, reportedAtMs: Date.now() - 15 }))
      }
      ws.send(JSON.stringify({ type: 'ready', attemptId: attempt.id }))
    })
    await page.goto('/#live/1/6')
    await button('ابدأ التلاوة').click()
    await page.getByRole('checkbox', { name: /Nabr/ }).check()
    await page.getByRole('checkbox', { name: /تصحيح فوري/ }).check()
    const optIn = page.getByRole('checkbox', { name: /تصحيح سريع/ })
    await expect(optIn).not.toBeChecked()
    await optIn.check()
    await expect(page.getByRole('dialog')).toContainText('مدفوع حتى في الصمت')
    await page.screenshot({ path: info.outputPath('opt-in.png') })
    await button('أوافق وأبدأ').click()
    await expect(page.locator('.transport')).toContainText('المرشد جاهز')
    await expect.poll(() => frames).toBeGreaterThan(1)
    expect(speaks).toBe(0)
    expect(preparations).toBe(1)
    signal()
    await expect.poll(() => parks).toBe(1)
    const noSpeech = mode === 'withdrawn' || mode === 'denied'
    if (noSpeech) {
      await expect(button('متابعة')).toBeVisible()
      expect(await page.evaluate(() => window.cueTest.played)).toBe(0)
      expect(retried).toBe(0)
      await expect.poll(() => closed).toBe(1)
    } else {
      await expect(page.locator('.voice-feedback .response-time')).toBeVisible()
      expect(await page.evaluate(() => window.cueTest.played)).toBe(1)
      if (mode === 'interrupt') {
        await page.screenshot({ path: info.outputPath('coaching.png') })
        await page.evaluate(() => (window.learner.gain!.gain.value = 0.17))
      }
      await expect.poll(() => retried).toBe(1)
      await expect(page.locator('.transport')).toContainText('المرشد جاهز')
      expect(preparations).toBe(2)
      expect(await page.evaluate(() => window.cueTest.stopped)).toBe(mode === 'interrupt' ? 1 : 0)
      const times = await page.evaluate(() =>
        ['pause', 'request', 'audio', 'playback'].map(
          (s) => performance.getEntriesByName('riwaq:live-finding-to-' + s).at(-1)!.duration,
        ),
      )
      console.log(
        'Simulated alert to pause, request, first PCM and checked playback (ms)',
        times.map(Math.round),
      )
      expect(times[0]).toBeGreaterThanOrEqual(40)
      expect(times[0]).toBeLessThan(300)
      expect(times[1]).toBeLessThan(times[2])
      expect(times[2]).toBeLessThan(times[3])
      if (mode === 'automatic') expect(times[3]).toBeLessThan(2000)
      await page.screenshot({ path: info.outputPath('retry.png') })
      await button('إيقاف مؤقت').click()
      await expect(page.locator('.finding')).toContainText('المحاولة السابقة')
      await button('اسأل المرشد الصوتي').click()
      await expect(page.getByRole('dialog')).toContainText('المحاولة السابقة · آية ٦ · كلمة ٢')
      await expect(page.getByRole('dialog')).toContainText('كسرة الصاد')
      await page.screenshot({ path: info.outputPath('previous-finding.png') })
      await button('العودة للتدريب').click()
    }
    expect(leaked).toBe(0)
    expect(speaks).toBe(mode === 'withdrawn' ? 0 : 1)
    expect(await page.evaluate(() => window.cueTest.sentAudio)).toBe(false)
    await button('إنهاء').click()
    await expect(page.locator('.response-times')).toBeVisible()
    await page.locator('.response-times summary').click()
    await page.screenshot({ path: info.outputPath('timing.png') })
    await expect.poll(() => closed).toBe(preparations)
    expect(await page.evaluate(() => window.learner.mic.map((t) => t.readyState))).toEqual(['ended'])
    expect(await page.evaluate(() => window.cueTest.inputs.every((t) => t.readyState === 'ended'))).toBe(
      true,
    )
  })
