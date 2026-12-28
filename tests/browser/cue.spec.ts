import { installVoicePeer } from './voice-fixture.ts'
import { test, expect } from '@playwright/test'
import { build } from 'esbuild'
import type { startTutor } from '../../web/src/live.ts'

declare global {
  interface Window {
    cueClient: { startTutor: typeof startTutor }
  }
}

// Exercise each browser's real Web Audio, PCM capture and playback paths.
// Only the peer is replaced. The test signal is routed to zero gain.
for (const match of [true, false])
  test(
    'automatic cue ' + (match ? 'plays once' : 'rejects wrong text') + ' with synthetic silence only',
    async ({ page }) => {
      const { outputFiles } = await build({
        entryPoints: ['web/src/live.ts'],
        write: false,
        bundle: true,
        format: 'iife',
        globalName: 'cueClient',
      })
      await page.route('**/cue-fixture', (route) =>
        route.fulfill({ contentType: 'text/html', body: '<button>Test</button>' }),
      )
      let calls = 0,
        closed = 0
      await page.route('**/api/v1/**', (route) => {
        if (route.request().method() === 'DELETE') {
          closed++
          return route.fulfill({ status: 204 })
        }
        expect(route.request().postDataJSON()).toEqual({
          attemptId: 'a',
          sdp: 'fake-offer',
          consent: true,
          cueSeq: 12,
        })
        calls++
        return route.fulfill({ json: { sdp: 'fake-answer' } })
      })
      await page.goto('/cue-fixture')
      await page.addScriptTag({ content: outputFiles[0].text })
      await page.evaluate(installVoicePeer, match ? 'راجع موضع المد' : 'كلام مختلف')
      await page.evaluate(() => {
        const state = window.cueTest
        Object.defineProperty(MediaDevices.prototype, 'getUserMedia', {
          value: () => {
            state.requests++
            throw new Error('not permitted')
          },
        })
        document.querySelector('button')!.onclick = () =>
          window.cueClient.startTutor({
            sessionId: 's',
            attemptId: 'a',
            cueSeq: 12,
            cueText: 'راجع موضع المدّ.',
            active: () => true,
            onStatus: (s) => state.statuses.push(s),
            onAction: () => {
              throw Error('unexpected tool')
            },
          })
      })
      await page.getByRole('button').click()
      await expect
        .poll(() => page.evaluate(() => window.cueTest.statuses), { timeout: 9000 })
        .toEqual(match ? ['connecting', 'speaking', 'closed'] : ['connecting', 'error'])
      const result = await page.evaluate(() => window.cueTest)
      expect(calls).toBe(1)
      expect(closed).toBe(1)
      expect(result.played).toBe(match ? 1 : 0)
      expect(result.requests).toBe(0)
      expect(result.sentAudio).toBe(false)
    },
  )

test('local offer stays silent and private when the final check rejects the cue', async ({ page }) => {
  const { outputFiles } = await build({
    entryPoints: ['web/src/live.ts'],
    write: false,
    bundle: true,
    format: 'iife',
    globalName: 'cueClient',
  })
  let posts = 0
  await page.route('**/cue-hold', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<button>Test</button>' }),
  )
  await page.route('**/api/v1/**', (route) => {
    posts++
    return route.abort()
  })
  await page.goto('/cue-hold')
  await page.addScriptTag({ content: outputFiles[0].text })
  await page.evaluate(installVoicePeer, 'فَخِّمِ الصَّادَ')
  await page.evaluate(() => {
    document.querySelector('button')!.onclick = () => {
      window.cueClient.startTutor({
        sessionId: 's',
        attemptId: 'a',
        cueSeq: 2,
        cueText: 'فَخِّمِ الصَّادَ',
        cueConfirmed: Promise.resolve(false),
        active: () => true,
        onStatus: (s) => window.cueTest.statuses.push(s),
        onAction: () => {
          throw Error('unexpected action')
        },
      })
    }
  })
  await page.getByRole('button').click()
  await expect.poll(() => page.evaluate(() => window.cueTest.statuses)).toEqual(['closed'])
  expect(await page.evaluate(() => window.cueTest.inputs.map((t) => t.readyState))).toEqual(['ended'])
  expect(await page.evaluate(() => window.cueTest.played)).toBe(0)
  expect(posts).toBe(0)
})
