import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'
import type { Session } from '../../contracts/client.ts'

test('tutor needs separate consent, stops grading, then waits for an explicit retry gesture', async ({
  page,
}) => {
  const startedAt = new Date().toISOString()
  const attemptId = randomUUID()
  const session: Session = {
    id: randomUUID(),
    attemptId,
    surah: 1,
    from: 7,
    to: 7,
    mode: 'ayah',
    language: 'en',
    consent: true,
    durationMs: 0,
    startedAt,
    finishedAt: null,
    lastSeq: 0,
    peeks: 0,
    events: [],
    disputes: [],
    attempts: [{ id: attemptId, previousId: null, from: 7, startedAt, durationMs: 0, status: 'new' }],
  }
  let calls = 0,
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
    if (path.endsWith('/tutor')) {
      if (req.method() === 'POST') {
        expect(req.postDataJSON()).toEqual({ consent: true, attemptId, sdp: 'fake-offer' })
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
      expect(req.postDataJSON()).toEqual({ attemptId, ayah: 7 })
      session.attemptId = randomUUID()
      session.attempts.push({ ...session.attempts[0], id: session.attemptId, previousId: attemptId })
    }
    if (req.method() === 'POST') return route.fulfill({ json: session })
    return route.fulfill({ json: [] })
  })
  await page.routeWebSocket('**/api/v1/sessions/*/stream/*', (ws) => {
    ws.onMessage((message) => {
      if (typeof message !== 'string') packets++
      else if (JSON.parse(message).type === 'cancel') cancelled = true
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
  await page.goto('/')
  await page.locator('.language').click()
  await button('Ayah 7').click()
  await button('Start reciting').click()
  await page.getByRole('checkbox', { name: /Nabr/ }).check()
  await button('Agree and start').click()
  await expect.poll(() => packets).toBeGreaterThan(0)
  await button('Pause').click()
  await button('Ask voice tutor').click()
  await expect(page.getByRole('dialog')).toContainText('OpenAI and the app server')
  expect(await tracks()).toEqual(['ended'])
  expect(calls).toBe(0)
  const before = packets
  await button('Agree and start voice call').click()
  await expect(page.getByRole('dialog')).toContainText('OpenAI is listening')
  expect(calls).toBe(1)
  expect(await tracks()).toEqual(['ended', 'live'])
  await expect(button('Retry ayah 7')).toBeVisible()
  await expect.poll(() => closed).toBe(1)
  expect(cancelled).toBe(true)
  expect(packets).toBe(before)
  expect(retries).toBe(0)
  expect(await tracks()).toEqual(['ended', 'ended'])
  await button('Retry ayah 7').click()
  await expect.poll(() => packets).toBeGreaterThan(before)
  expect(retries).toBe(1)
  expect(await tracks()).toEqual(['ended', 'ended', 'live'])
  await button('Finish').click()
  await expect.poll(tracks).toEqual(['ended', 'ended', 'ended'])
})
