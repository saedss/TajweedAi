import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { build } from 'vite'
import { chromium, webkit } from '@playwright/test'
import { buildApp } from '../server/app.ts'
import { TestStore } from './server.fixture.ts'
import { wav } from '../web/src/pcm.ts'

test('browser client, Fastify, HttpOnly cookie, stream and history', async (t) => {
  const root = await mkdtemp(resolve(tmpdir(), 'riwaq-api-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await build({
    configFile: false,
    logLevel: 'silent',
    build: {
      outDir: root,
      lib: {
        entry: resolve('tests/server.browser.client.ts'),
        formats: ['es'],
        fileName: () => 'client.js',
      },
    },
  })
  await writeFile(resolve(root, 'index.html'), '<title>Client integration test</title>')
  const app = await buildApp({
    store: new TestStore(),
    privacyConfirmed: true,
    staticRoot: root,
    assessment: (session, handlers) => ({
      start: async () => {},
      finish: async () => {},
      dispose() {},
      boundary() {},
      audio() {
        handlers.onEvent({
          v: 1,
          sessionId: session.id,
          attemptId: session.attemptId,
          seq: 1,
          timeMs: 200,
          location: { surah: 1, ayah: 1, word: 1 },
          provider: 'nabr',
          observation: 'aligned',
          pause: 'unknown',
          evidence: { code: 'confirmed' },
          decision: 'track',
          reason: 'position-only',
        })
      },
    }),
  })
  const host = await app.listen({ port: 0, host: '127.0.0.1' })
  t.after(() => app.close())
  for (const browserType of [chromium, webkit])
    await t.test(browserType.name(), async () => {
      const browser = await browserType.launch()
      try {
        const page = await browser.newPage()
        await page.goto(host)
        const result = await page.evaluate(
          async (samples) => {
            const path = './client.js'
            const client: typeof import('./server.browser.client.ts') = await import(path)
            return client.run(samples)
          },
          [...new Uint8Array(wav([new Int16Array(3200)]))],
        )
        assert.equal(result.seen, 'aligned')
        assert.equal(result.finished.durationMs, 200)
        assert.equal(result.finished.attempts.length, 2)
        assert.equal(result.finished.events.length, 0)
        assert.deepEqual(result.history, [result.finished])
        assert.equal(result.count, 0)
        assert.equal(result.hidden, true)
      } finally {
        await browser.close()
      }
    })
})

test('built studio uses a real worklet and controlled connected provider loop', async (t) => {
  const store = new TestStore()
  const frames = new Map<string, number>()
  const disposed = new Set<string>()
  const app = await buildApp({
    store,
    privacyConfirmed: true,
    assessment: (session, handlers) => ({
      start: async () => {},
      finish: async () => {},
      boundary() {},
      dispose() {
        disposed.add(session.attemptId)
      },
      audio() {
        const seq = (frames.get(session.attemptId) ?? 0) + 1
        frames.set(session.attemptId, seq)
        if (seq > 2) return
        const aligned = seq === 1
        handlers.onEvent({
          v: 1,
          sessionId: session.id,
          attemptId: session.attemptId,
          seq,
          timeMs: seq * 200,
          location: { surah: 1, ayah: session.from, word: 1 },
          provider: 'nabr',
          observation: aligned ? 'aligned' : 'finding',
          rule: aligned ? undefined : 'madd',
          pause: 'unknown',
          evidence: { code: aligned ? 'confirmed' : 'madd_02_12' },
          decision: aligned ? 'track' : 'review',
          reason: aligned ? 'position-only' : 'unvalidated',
        })
      },
    }),
  })
  const host = await app.listen({ port: 0, host: '127.0.0.1' })
  t.after(() => app.close())
  for (const browserType of [chromium, webkit])
    await t.test(browserType.name(), async () => {
      const browser = await browserType.launch()
      try {
        const page = await browser.newPage()
        page.setDefaultTimeout(7000)
        // The only sample source is a generated test tone inside the browser context.
        await page.addInitScript({
          content: `
        window.tracks = []
        window.contexts = []
        Object.defineProperty(MediaDevices.prototype, 'getUserMedia', {value: async () => {
          const ctx = new AudioContext()
          const osc = ctx.createOscillator()
          const dest = ctx.createMediaStreamDestination()
          osc.connect(dest)
          osc.start()
          await ctx.resume()
          window.contexts.push(ctx)
          window.tracks.push(...dest.stream.getTracks())
          return dest.stream
        }})
      `,
        })
        const micOff = () =>
          page.evaluate(() =>
            (window as unknown as { tracks: MediaStreamTrack[] }).tracks.every(
              (track) => track.readyState === 'ended',
            ),
          )
        const button = (name: string) => page.getByRole('button', { name, exact: true })
        const currentAttempts = frames.size
        const waitForPackets = async (expected: number) => {
          const timeout = AbortSignal.timeout(7000)
          while (frames.size < expected || [...frames.values()].at(-1)! < 2) {
            timeout.throwIfAborted()
            await new Promise((resolve) => setTimeout(resolve, 50))
          }
        }
        await page.goto(host)
        await page.locator('.language').click()
        await button('Start reciting').click()
        await page.getByRole('checkbox', { name: /Nabr/ }).check()
        await button('Agree and start').click()
        await waitForPackets(currentAttempts + 1)
        await button('End ayah').click()
        assert.equal(await micOff(), true)
        await button('Repeat ayah').click()
        await waitForPackets(currentAttempts + 2)
        const finished = page.waitForResponse((response) => response.url().endsWith('/finish'))
        await button('Finish').click()
        const report = await (await finished).json()
        assert.equal(await micOff(), true)
        assert.equal(report.attempts.length, 2)
        assert.equal(report.events.length, 2)
        assert.ok(report.attempts.every((attempt: { id: string }) => disposed.has(attempt.id)))
        assert.equal(report.attempts[1].previousId, report.attempts[0].id)
        assert.equal(report.events[0].decision, 'review')
        const dialog = page.getByRole('dialog')
        await dialog.getByText(/Possible issues.*2/).waitFor()
        await dialog.getByRole('button', { name: 'Flag', exact: true }).first().click()
        await button('Flagged').waitFor()
        await dialog.getByRole('button', { name: 'Dismiss', exact: true }).last().click()
        await dialog.getByText(/Possible issues.*1/).waitFor()
        await button('Done').click()
        await page.reload()
        await button('Practice history').click()
        await dialog.getByRole('button', { name: /Nabr/ }).click()
        await dialog.getByText(/Possible issues.*1/).waitFor()
        assert.equal(await button('Flagged').isDisabled(), true)
        await page.keyboard.press('Escape')
        await button('Review').click()
        await dialog.locator('select option[value="madd"]').waitFor({ state: 'attached' })
        await dialog.locator('select').selectOption('madd')
        await dialog.getByRole('button', { name: 'Practice this again' }).click()
        await page.locator('#ayah-1').waitFor()
        assert.equal(await page.locator('.ayah').count(), 1)
        await button('Practice history').click()
        const deleted = page.waitForResponse((response) => response.request().method() === 'DELETE')
        await button('Delete session').click()
        assert.equal((await deleted).status(), 204)
        await dialog.getByText(/Connected sessions/).waitFor({ state: 'hidden' })
        assert.equal(store.sessions.size, 0)
      } finally {
        await browser.close()
      }
    })
})
