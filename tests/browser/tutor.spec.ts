import { randomUUID } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'
import type { Observation, Session } from '../../contracts/client.ts'
import { readFileSync } from 'node:fs'

const verses = JSON.parse(readFileSync('content/tanzil.json', 'utf8')).rows as string[]
const getWords = (surah: number, ayah: number) =>
  verses
    .find((r) => r.startsWith(surah + '|' + ayah + '|'))!
    .split('|')[2]
    .split(' ')

test('tutor needs separate consent, stops grading, then waits for an explicit retry gesture', async ({
  page,
}) => {
  await exerciseTutor(page, 7)
})

test('a live 1:6:2 vowel finding takes precedence over the ayah 7 madd lesson', async ({ page }) => {
  await exerciseTutor(page, 6)
})

test('a live 1:2:1 finding enables a question and retry without a catalog lesson', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await exerciseTutor(page, 2)
})

test('selecting another word changes the question, explanation and retry target together', async ({
  page,
}) => {
  await exerciseTutor(page, 6, 'select')
})

test('final withdrawal before consent completes prevents a microphone or tutor start', async ({
  page,
}) => {
  await exerciseTutor(page, 6, 'withdraw')
})

async function exerciseTutor(page: Page, ayah: 2 | 6 | 7, scenario?: 'select' | 'withdraw') {
  const retryAyah = scenario === 'select' ? 7 : ayah
  const selectedSeq = scenario === 'select' ? 4 : 3
  const startedAt = new Date().toISOString()
  const attemptId = randomUUID()
  const session: Session = {
    id: randomUUID(),
    attemptId,
    surah: 1,
    from: ayah,
    to: ayah === 2 ? 2 : 7,
    mode: ayah === 7 ? 'ayah' : 'live',
    language: 'en',
    consent: true,
    durationMs: 0,
    startedAt,
    finishedAt: null,
    lastSeq: 0,
    peeks: 0,
    events: [],
    disputes: [],
    attempts: [{ id: attemptId, previousId: null, from: ayah, startedAt, durationMs: 0, status: 'new' }],
  }
  const word = ayah === 6 ? 2 : 1
  const finding: Observation | undefined =
    ayah === 7
      ? undefined
      : {
          v: 1,
          seq: 3,
          sessionId: session.id,
          attemptId,
          timeMs: 200,
          provider: 'nabr',
          version: 'v2',
          observation: 'finding',
          decision: 'review',
          reason: 'unvalidated',
          rule: 'letter-or-vowel',
          location: { surah: 1, ayah, word },
          pause: 'unknown',
          evidence: {
            code: 'letters_mismatch',
            ...(ayah === 6 ? { articulation: { target: 'sad-kasra', heard: 'fatha' } } : {}),
          },
        }
  let calls = 0,
    parks = 0,
    closed = 0,
    retries = 0,
    packets = 0,
    cancelled = false
  await page.route('**/api/v1/**', (route) => {
    const req = route.request()
    const path = new URL(req.url()).pathname
    if (path.endsWith('/capabilities'))
      return route.fulfill({
        json: { connected: true, tutor: true, reasons: [], rules: [], interruptible: [] },
      })
    if (path.endsWith('/sessions') && req.method() === 'POST')
      expect(req.postDataJSON()).toMatchObject({ mode: session.mode, from: ayah, to: session.to })
    if (path.endsWith('/park')) {
      expect(finding).toBeDefined()
      expect(req.postDataJSON()).toEqual({ attemptId, findingSeq: selectedSeq })
      expect(calls).toBe(0)
      parks++
      session.attempts[0].status = 'ended'
      if (scenario === 'withdraw')
        session.events.push({
          ...finding!,
          seq: ++session.lastSeq,
          observation: 'dismissed',
          decision: 'report',
        })
    }
    if (path.endsWith('/tutor')) {
      if (req.method() === 'POST') {
        expect(parks).toBe(finding ? 1 : 0)
        expect(req.postDataJSON()).toEqual({
          consent: true,
          attemptId,
          sdp: 'fake-offer',
          ...(finding ? { findingSeq: selectedSeq } : {}),
        })
        calls++
        return route.fulfill({ json: { sdp: 'fake-answer' } })
      }
      if (req.method() === 'DELETE') {
        closed++
        return route.fulfill({ status: 204 })
      }
      return route.fulfill({ json: { active: true, action: 'retry' } })
    }
    if (path.endsWith('/retry')) {
      retries++
      expect(req.postDataJSON()).toEqual({ attemptId, ayah: retryAyah })
      session.attemptId = randomUUID()
      session.attempts.push({
        ...session.attempts[0],
        id: session.attemptId,
        previousId: attemptId,
        from: retryAyah,
        status: 'new',
      })
    }
    if (req.method() === 'POST') return route.fulfill({ json: session })
    return route.fulfill({ json: [] })
  })
  await page.routeWebSocket('**/api/v1/sessions/*/stream/*', (ws) => {
    const attempt = session.attempts.at(-1)!
    attempt.status = 'streaming'
    ws.onMessage((message) => {
      if (typeof message !== 'string') {
        packets++
        if (finding && attempt.id === attemptId && !session.events.length) {
          session.events.push(finding)
          session.lastSeq = finding.seq
          ws.send(JSON.stringify({ type: 'event', event: finding }))
          if (scenario === 'select') {
            const second: Observation = {
              ...finding,
              seq: ++session.lastSeq,
              rule: 'heavy-light',
              location: { surah: 1, ayah: 7, word: 5 },
              evidence: { code: 'tafkhem_missed' },
            }
            session.events.push(second)
            ws.send(JSON.stringify({ type: 'event', event: second }))
          }
        }
      } else if (JSON.parse(message).type === 'cancel') cancelled = true
    })
    ws.send(JSON.stringify({ type: 'ready', attemptId: session.attemptId }))
  })
  await page.addInitScript(() => {
    const tracks: MediaStreamTrack[] = []
    const contexts: AudioContext[] = []
    Object.assign(window, { tracks, contexts })
    Object.defineProperty(MediaDevices.prototype, 'getUserMedia', {
      value: async () => {
        const context = new AudioContext()
        const source = context.createOscillator()
        const sink = context.createMediaStreamDestination()
        source.connect(sink)
        source.start()
        await context.resume()
        contexts.push(context)
        tracks.push(...sink.stream.getTracks())
        return sink.stream
      },
    })
    // No native peer, microphone or internet access. The UI receives only
    // fake startup metadata. Scope is the consent and audio routing contract.
    class Peer {
      localDescription = { sdp: 'fake-offer' }
      iceGatheringState = 'complete'
      channel = { readyState: 'open', close() {}, onmessage: (_e: { data: string }) => {} }
      addTrack() {}
      createDataChannel() {
        return this.channel
      }
      async createOffer() {}
      async setLocalDescription() {}
      async setRemoteDescription() {
        this.channel.onmessage({ data: JSON.stringify({ type: 'session.started' }) })
      }
      close() {}
    }
    Object.defineProperty(window, 'RTCPeerConnection', { value: Peer })
  })
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const tracks = () =>
    page.evaluate(() =>
      (window as unknown as { tracks: MediaStreamTrack[] }).tracks.map((track) => track.readyState),
    )
  await page.goto(finding ? '/#live/1/' + ayah : '/')
  await page.locator('.language').click()
  if (ayah === 7) await button('Ayah 7').click()
  if (ayah === 2) {
    await page.getByTitle('Ayah range').click()
    await page.getByLabel('Through ayah').selectOption('2')
    await button('Done').click()
  }
  await button('Start reciting').click()
  await page.getByRole('checkbox', { name: /Nabr/ }).check()
  await button('Agree and start').click()
  await expect.poll(() => packets).toBeGreaterThan(0)
  await button('Pause').click()
  if (finding) await expect(page.locator('.finding .target')).toHaveText(getWords(1, ayah)[word - 1])
  await button('Ask voice tutor').click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('OpenAI and the app server')
  if (finding) {
    await expect(dialog).toContainText('Ayah ' + ayah + ' · Word ' + word)
    await expect(dialog.getByText(getWords(1, ayah)[word - 1], { exact: true })).toBeVisible()
    await expect(dialog).not.toContainText(/madd/i)
    if (ayah === 6) await expect(dialog).toContainText('كسرة الصاد')
    if (scenario === 'select') {
      await dialog.getByRole('combobox').selectOption(String(selectedSeq))
      await expect(dialog.getByText(getWords(1, 7)[4], { exact: true })).toBeVisible()
      await expect(dialog).not.toContainText('كسرة الصاد')
    }
    await page.screenshot({ path: test.info().outputPath('tutor-finding.png') })
    expect(parks).toBe(0)
    // Observe the order in the browser itself, independent of delivery order
    // on the HTTP and WebSocket mock channels.
    await page.evaluate(() => {
      let gradingClosed = false
      const close = WebSocket.prototype.close
      WebSocket.prototype.close = function (...args) {
        if (this.url.includes('/stream/')) gradingClosed = true
        return close.apply(this, args)
      }
      const request = window.fetch
      window.fetch = (url, init) => {
        if (init?.method === 'POST' && String(url).endsWith('/tutor') && !gradingClosed)
          throw Error('Tutor offer sent before closing the grading socket')
        return request(url, init)
      }
    })
  }
  expect(await tracks()).toEqual(['ended'])
  expect(calls).toBe(0)
  const before = packets
  await button('Agree and start voice call').click()
  if (scenario === 'withdraw') {
    await expect(dialog).toContainText('That finding is no longer available')
    expect(calls).toBe(0)
    expect(await tracks()).toEqual(['ended'])
    return
  }
  await expect(page.getByRole('dialog')).toContainText('OpenAI is listening')
  expect(calls).toBe(1)
  expect(await tracks()).toEqual(['ended', 'live'])
  await expect(button('Retry ayah ' + retryAyah)).toBeVisible()
  await expect.poll(() => closed).toBe(1)
  expect(cancelled).toBe(true)
  expect(packets).toBe(before)
  expect(retries).toBe(0)
  expect(await tracks()).toEqual(['ended', 'ended'])
  await button('Retry ayah ' + retryAyah).click()
  await expect.poll(() => packets).toBeGreaterThan(before)
  expect(retries).toBe(1)
  expect(await tracks()).toEqual(['ended', 'ended', 'live'])
  await button('Finish').click()
  await expect.poll(tracks).toEqual(['ended', 'ended', 'ended'])
}
