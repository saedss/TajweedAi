import { randomUUID } from 'node:crypto'
import { test, expect } from '@playwright/test'
import type { Observation, Session } from '../../contracts/client.ts'
import { installVoicePeer } from './voice-fixture.ts'

declare global {
  interface Window {
    fakeInput: { tracks: MediaStreamTrack[]; taps: number; tappedWithLiveMic: boolean }
  }
}

for (const kind of ['letter', 'tajweed', 'sirat'] as const)
  test(
    'immediate formal Arabic correction during continuous recitation, then cancel on retry (' +
      kind +
      ')',
    async ({ page }, testInfo) => {
      const arabic = kind !== 'letter'
      const specific = kind === 'sirat'
      const ayah = specific ? 6 : 1
      const word = specific ? 'ٱلصِّرَٰطَ' : 'ٱللَّهِ'
      if (arabic) await page.setViewportSize({ width: 390, height: 844 })
      const lang = (ar: string, en: string) => (arabic ? ar : en)

      const startedAt = new Date().toISOString()
      const attemptId = randomUUID()
      const session: Session = {
        id: randomUUID(),
        attemptId,
        surah: 1,
        from: ayah,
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
        attempts: [
          { id: attemptId, previousId: null, from: ayah, startedAt, durationMs: 0, status: 'new' },
        ],
      }
      const caption = specific
        ? 'اِكْسِرِ الصَّادَ الْمُشَدَّدَةَ، وَلَا تَفْتَحْهَا.'
        : kind === 'letter'
          ? 'رَاجِعْ حُرُوفَ الْكَلِمَةِ وَحَرَكَاتِهَا، ثُمَّ أَعِدْهَا بِتَأَنٍّ.'
          : 'لَعَلَّ التَّفْخِيمَ زَادَ هُنَا. جَرِّبْ أَنْ تُرَقِّقَ الْحَرْفَ قَلِيلًا.'
      const button = (name: string) => page.getByRole('button', { name, exact: true })
      const tracks = () => page.evaluate(() => window.fakeInput.tracks.map((track) => track.readyState))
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
            from: ayah,
          })
        }
        if (path.endsWith('/park')) {
          expect(req.postDataJSON()).toEqual({ attemptId: attempt.id })
          expect(await tracks()).toEqual(session.attempts.map(() => 'ended'))
          if (specific) {
            // Hold finalization until the immediate caption and local silent offer
            // exist. No tutor request or audio can escape during this hold.
            await expect(page.locator('.voice-feedback p')).toHaveText(caption)
            await expect(page.locator('.cue-detail')).toContainText('فتحة بدلًا من كسرة الصاد')
            await expect.poll(() => page.evaluate(() => window.cueTest.inputs.length)).toBe(parked + 1)
            expect(calls).toBe(parked)
            expect(await played()).toBe(parked)
          }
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
          expect(req.postDataJSON()).toEqual({ attemptId, ayah })
          retried++
          session.attemptId = randomUUID()
          session.attempts.push({
            id: session.attemptId,
            previousId: attemptId,
            from: ayah,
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
          if (count !== 2 && count !== 3 && count !== 6) return
          const aligned = count === 2
          const event: Observation = {
            v: 1,
            sessionId: session.id,
            attemptId: attempt.id,
            seq: ++session.lastSeq,
            timeMs: attempt.durationMs,
            provider: 'nabr',
            version: 'v2',
            location: { surah: 1, ayah, word: count === 3 ? 1 : 2 },
            pause: 'unknown',
            observation: aligned ? 'aligned' : 'finding',
            decision: aligned ? 'track' : 'review',
            reason: aligned ? 'position-only' : 'unvalidated',
            evidence: {
              code: aligned ? 'confirmed' : 'letters_mismatch',
              ...(specific && count === 6
                ? { articulation: { target: 'sad-kasra', heard: 'fatha' } }
                : {}),
            },
            ...(aligned ? {} : { rule: 'letter-or-vowel' }),
          }
          if (!aligned) session.events.push(event)
          ws.send(JSON.stringify({ type: 'event', event }))
          if (count === 3) {
            // A finding withdrawn in the same result must not interrupt.
            const dismissed: Observation = {
              ...event,
              seq: ++session.lastSeq,
              observation: 'dismissed',
              decision: 'report',
              reason: 'self-correction',
            }
            session.events.push(dismissed)
            ws.send(JSON.stringify({ type: 'event', event: dismissed }))
          } else if (count === 6 && kind === 'tajweed') {
            // More specific than a letter flag on the same word.
            const specific: Observation = {
              ...event,
              seq: ++session.lastSeq,
              rule: 'heavy-light',
              evidence: { code: 'tafkhem_extra' },
            }
            session.events.push(specific)
            ws.send(JSON.stringify({ type: 'event', event: specific }))
          }
        })
        ws.send(JSON.stringify({ type: 'ready', attemptId: attempt.id }))
      })
      await page.addInitScript(
        installVoicePeer,
        specific ? 'اِكْسِرِ الصَّادَ.' : kind === 'letter' ? 'رَاجِعِ الْحُرُوفَ وَالْحَرَكَاتِ.' : 'رَقِّقِ الْحَرْفَ.',
      )
      await page.addInitScript(() => {
        window.fakeInput = { tracks: [], taps: 0, tappedWithLiveMic: false }
        const start = OscillatorNode.prototype.start
        OscillatorNode.prototype.start = function (when?: number) {
          if (this.onended !== null) {
            window.fakeInput.taps++
            window.fakeInput.tappedWithLiveMic ||= window.fakeInput.tracks.some(
              (t) => t.readyState === 'live',
            )
            this.disconnect()
          }
          return start.call(this, when)
        }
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
            return dest.stream
          },
        })
      })
      await page.goto(specific ? '/#live/1/6' : '/#live')
      if (specific) {
        await expect(page.locator('.ayah')).toHaveCount(2)
        await expect(page.locator('#ayah-6')).toBeVisible()
      }
      if (!arabic) await page.locator('.language').click()
      await button(lang('ابدأ التلاوة', 'Start reciting')).click()
      await page.getByRole('checkbox', { name: /Nabr/ }).check()
      const optIn = page.getByRole('checkbox', {
        name: /تصحيح فوري بالفصحى|Standard Arabic voice corrections/i,
      })
      await expect(optIn).not.toBeChecked()
      await optIn.check()
      await expect(page.getByRole('dialog')).toContainText(lang('٣٠', '30'))
      await page.screenshot({ path: testInfo.outputPath('consent.png') })
      await button(lang('أوافق وأبدأ', 'Agree and start')).click()

      // Input stays above the voice threshold on a non-final word. The first
      // flag was withdrawn. The second must interrupt without waiting for a pause.
      const skip = button(lang('تخطّ الإرشاد', 'Skip cue'))
      await expect(skip).toBeVisible()
      await expect(page.locator('.voice-feedback p')).toHaveText(caption)
      await expect(page.locator('.voice-feedback .target')).toHaveText(word)
      await expect(page.locator('#focus-word')).toHaveText(word)
      expect(frames).toBeGreaterThanOrEqual(6)
      expect(frames).toBeLessThan(10)
      const cardReadable = () =>
        page.evaluate(() => {
          const tip = document.querySelector('.voice-feedback')!.getBoundingClientRect()
          const controls = document.querySelector('.transport')!.getBoundingClientRect()
          return tip.top >= 0 && tip.bottom <= Math.min(controls.top, innerHeight)
        })
      await expect.poll(cardReadable).toBe(true)
      await page.screenshot({ path: testInfo.outputPath('correction.png') })
      await expect.poll(() => played(), { timeout: 9000 }).toBe(1)
      await expect(page.locator('.meter strong')).toHaveText(lang('متوقّف مؤقتًا', 'Paused'))
      if (specific) {
        const timing = await page.evaluate(() =>
          ['pause', 'request', 'playback'].map(
            (stage) =>
              performance.getEntriesByName('riwaq:live-finding-to-' + stage).at(-1)?.duration ?? -1,
          ),
        )
        expect(timing[0]).toBeGreaterThanOrEqual(0)
        expect(timing[0]).toBeLessThan(450)
        expect(timing[1]).toBeGreaterThanOrEqual(timing[0])
        expect(timing[2]).toBeGreaterThan(timing[1])
        console.log('Simulated finding to pause, request, playback (ms)', timing.map(Math.round))
      }
      expect(calls).toBe(1)
      expect(parked).toBe(1)
      await expect.poll(() => closed).toBe(1)
      expect(await tracks()).toEqual(['ended'])
      expect(await page.evaluate(() => window.cueTest.sentAudio)).toBe(false)
      const firstFrames = frames
      await expect.poll(() => page.evaluate(() => window.fakeInput.taps)).toBe(1)
      expect(await page.evaluate(() => window.fakeInput.tappedWithLiveMic)).toBe(false)
      await expect.poll(cardReadable).toBe(true)
      await page.screenshot({ path: testInfo.outputPath('paused.png') })
      await button(lang('أعد الآية', 'Repeat ayah')).click()
      await expect.poll(() => frames - firstFrames).toBeGreaterThanOrEqual(6)
      expect(retried).toBe(1)
      await expect.poll(() => calls).toBe(2)
      await skip.click()
      await expect(page.locator('.meter strong')).toHaveText(lang('متوقّف مؤقتًا', 'Paused'))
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
      await button(lang('إنهاء', 'Finish')).click()
      expect(await tracks()).toEqual(['ended', 'ended'])
    },
  )
