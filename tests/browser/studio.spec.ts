import { test, expect, type Page } from '@playwright/test'

// The browser still runs the production AudioContext, worklet, resampler and
// playback. Only the OS input device is replaced. No real mic permission.
async function setup(page: Page, denied = false) {
  await page.addInitScript((deny) => {
    const tracks: MediaStreamTrack[] = []
    const captures: AudioContext[] = []
    Object.assign(window, { tracks, captures })
    Object.defineProperty(MediaDevices.prototype, 'getUserMedia', {
      value: async () => {
        if (deny) throw new DOMException('denied', 'NotAllowedError')
        const context = new AudioContext()
        const oscillator = context.createOscillator()
        const dest = context.createMediaStreamDestination()
        oscillator.frequency.value = 250
        oscillator.connect(dest)
        oscillator.start()
        await context.resume()
        captures.push(context)
        tracks.push(...dest.stream.getTracks())
        return dest.stream
      },
    })
  }, denied)
  await page.goto('/')
  await page.locator('.language').click()
}
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const micOff = (page: Page) =>
  page.evaluate(() =>
    (window as unknown as { tracks: MediaStreamTrack[] }).tracks.every((t) => t.readyState === 'ended'),
  )
async function begin(page: Page, check = false) {
  await button(page, 'Start reciting').click()
  await expect(page.getByText(/Audio stays/)).toBeVisible()
  await button(page, check ? 'Check sound first' : 'Enable mic and start').click()
}
async function waitForAudio(page: Page) {
  await expect(page.locator('.meter strong')).toHaveText('Recording')
  await expect
    .poll(() => page.locator('.meter meter').evaluate((el) => (el as HTMLMeterElement).value))
    .toBeGreaterThan(0.2)
  await expect(page.locator('.meter bdi')).toHaveText(/00:0[1-9]/)
}

test('sound check, local recording, replay, retry, release and durable metadata only', async ({
  page,
}) => {
  const outbound: string[] = []
  page.on('request', (r) => {
    if (r.method() !== 'GET' || r.resourceType() === 'websocket') outbound.push(r.url())
  })
  page.on('websocket', (ws) => {
    if (ws.url().includes('/api/')) outbound.push(ws.url())
  })
  await setup(page)
  await begin(page, true)
  await expect(page.getByText('Sound check', { exact: true })).toBeVisible()
  await button(page, 'Start now').click()
  await waitForAudio(page)
  await page.screenshot({ path: test.info().outputPath('recording.png') })
  await button(page, 'End ayah').click()
  expect(await micOff(page)).toBeTruthy()
  await page.getByRole('button', { name: /Hear my attempt 1/ }).click()
  await expect(page.getByRole('button', { name: /Stop playback/ })).toBeVisible()
  await expect(page.getByRole('button', { name: /Hear my attempt 1/ })).toBeVisible()
  await expect(page.getByText(/Could not play/)).toHaveCount(0)
  await button(page, 'Repeat ayah').click()
  await waitForAudio(page)
  await page.waitForTimeout(350)
  await button(page, 'Finish').click()
  expect(await micOff(page)).toBeTruthy()
  await expect(page.getByRole('dialog')).toContainText('Attempts 2')
  await page.screenshot({ path: test.info().outputPath('finish.png') })
  await button(page, 'Done').click()
  await page.reload()
  await button(page, 'Practice history').click()
  await page.locator('.item button').first().click()
  await expect(page.getByRole('dialog')).toContainText('Attempts 2')
  await expect(page.getByRole('dialog')).toContainText('never stored')
  await page.locator('dialog').getByRole('button', { name: 'Practice history' }).click()
  await button(page, 'Delete session').click()
  await expect(page.getByText(/Your sessions/)).toBeVisible()
  expect(outbound).toEqual([])
})
test('denied microphone still allows local timed lesson and no practice history', async ({ page }) => {
  await setup(page, true)
  await begin(page)
  await expect(page.getByText(/Microphone unavailable/)).toBeVisible()
  await button(page, 'Try an example').click()
  await expect(page.getByRole('dialog')).toContainText('simulated assessment')
  await expect(page.locator('dialog .focus-word')).toHaveText('ٱلضَّآلِّينَ')
  await page.locator('dialog summary').first().click()
  await expect(page.getByText(/two, four or six/)).toBeVisible()
  await page.getByLabel('Example scenario').selectOption('ghunnah')
  await expect(page.locator('dialog .focus-word')).toHaveText('إِنَّآ')
  await button(page, 'Continue').click()
  await button(page, 'Practice history').click()
  await expect(page.getByText(/Your sessions/)).toBeVisible()
})
test('silent exam with peek, background loss, no automatic restart', async ({ page }) => {
  await setup(page)
  await page.getByTitle('Practice mode').click()
  await page.locator('dialog .choice').nth(2).click()
  await button(page, 'Start reciting').click()
  await page.getByRole('checkbox').check()
  await button(page, 'Enable mic and start').click()
  await waitForAudio(page)
  await expect(page.locator('.verses')).toHaveCount(0)
  await button(page, 'Peek').click()
  await expect(page.locator('.verses')).toBeVisible()
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: true, configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  expect(await micOff(page)).toEqual(true)
  await expect(page.locator('.feedback')).toHaveCount(0)
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: false })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await expect(button(page, 'Resume')).toBeVisible()
  await button(page, 'Finish').click()
  await expect(page.getByRole('dialog')).toContainText('Peeks 1')
})
test('manual bookmarks and a linked practice drill', async ({ page }) => {
  await setup(page)
  await button(page, 'Ayah 7').click()
  await button(page, 'Bookmark this ayah').click()
  await button(page, 'Review').click()
  await page.getByText('Practice this again').first().click()
  await expect(page.locator('.ayah')).toHaveCount(1)
  await expect(page.locator('#ayah-7')).toBeVisible()
})

test('example clock, one local spoken cue, suppression and no student data', async ({ page }) => {
  await page.addInitScript(() => {
    const cues: string[] = []
    Object.assign(window, { cues })
    Object.defineProperty(window, 'speechSynthesis', {
      value: Object.assign(new EventTarget(), {
        getVoices: () => [
          { localService: false, lang: 'en-US' },
          { localService: true, lang: 'en-GB' },
        ],
        speak: (u: { voice: { localService: boolean }; text: string; onend: () => void }) => {
          if (!u.voice.localService) throw Error('Remote voice')
          cues.push(u.text)
          u.onend()
        },
        cancel: () => {},
      }),
    })
    Object.defineProperty(window, 'SpeechSynthesisUtterance', {
      value: class {
        constructor(public text: string) {}
      },
    })
  })
  await setup(page)
  const requests: string[] = []
  page.on('request', (r) => {
    if (r.url().includes('/api/v1/sessions') || r.url().startsWith('https:')) requests.push(r.url())
  })
  const cues = () => page.evaluate(() => (window as unknown as { cues: string[] }).cues)
  await button(page, 'Try an example').click()
  await page.getByLabel('Event speed').selectOption('4')
  await expect(page.locator('dialog .focus-word')).toBeVisible()
  expect(await cues()).toHaveLength(1)
  expect((await cues())[0]).toContain('six counts')
  expect((await cues())[0]).not.toContain('ٱلضَّآلِّينَ')
  await page.getByLabel('Example scenario').selectOption('corrected')
  await expect(page.getByText(/reader self-corrected/)).toBeVisible()
  await page.getByLabel('Example scenario').selectOption('exam')
  await expect(page.getByText(/Exam ended/)).toBeVisible()
  await page.getByLabel('Example scenario').selectOption('uncertain')
  await expect(page.getByText(/could not hear/)).toBeVisible()
  expect(await cues()).toHaveLength(1)
  await button(page, 'Continue').click()
  expect(requests).toEqual([])
  expect(await page.evaluate(() => localStorage.getItem('riwaq.1.history'))).toBeNull()
})

test('learn a rule, switch coaching language and passage, reload, keyboard retry and page exit', async ({
  page,
}) => {
  await setup(page)
  await button(page, 'Settings').click()
  await page.locator('dialog select').selectOption('ar-EG')
  await button(page, 'Done').click()
  await page.getByTitle('Practice mode').click()
  await page.locator('dialog .choice').last().click()
  await page.locator('.lesson select').selectOption('ghunnah')
  await page.reload()
  await expect(page.locator('.lesson')).toContainText('النون المشدّدة')
  await expect(page.locator('.focus-word')).toHaveText('إِنَّآ')
  await begin(page)
  await waitForAudio(page)
  await page.keyboard.press('r')
  await page.waitForTimeout(400)
  await button(page, 'Pause').click()
  await expect(page.getByRole('button', { name: /Hear my attempt/ })).toHaveCount(2)
  await button(page, 'Resume').click()
  await waitForAudio(page)
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
  expect(await micOff(page)).toBeTruthy()
  await expect(button(page, 'Start reciting')).toBeVisible()
})

test('offline local capture and signal path work after losing a network connection', async ({
  page,
  context,
}) => {
  await setup(page)
  await context.setOffline(true)
  await expect(page.getByText(/Offline · local practice/)).toBeVisible()
  await begin(page)
  await waitForAudio(page)
  await button(page, 'Finish').click()
  await expect(page.getByRole('dialog')).toContainText('Self-practice')
  await page.getByRole('button', { name: /Hear my attempt/ }).click()
  await expect(page.getByRole('button', { name: /Stop playback/ })).toBeVisible()
  await expect(page.getByRole('button', { name: /Hear my attempt/ })).toBeVisible()
  await expect(page.getByText(/Could not play/)).toHaveCount(0)
  expect(await micOff(page)).toBeTruthy()
})

test('connected quota failure releases the microphone and a local retry needs no server', async ({
  page,
}) => {
  let starts = 0
  await page.route('**/api/v1/capabilities', (route) =>
    route.fulfill({
      json: { connected: true, tutor: false, reasons: [], rules: ['madd'], interruptible: [] },
    }),
  )
  await page.route('**/api/v1/sessions', (route) => {
    starts++
    return route.fulfill({ status: 429, json: { error: 'rate-limit' } })
  })
  await setup(page)
  await button(page, 'Start reciting').click()
  await page.getByLabel('Connected assessment via Nabr').check()
  await button(page, 'Agree and start').click()
  await expect(page.getByText(/Assessment unavailable/)).toBeVisible()
  expect(await micOff(page)).toBeTruthy()
  await begin(page)
  await waitForAudio(page)
  await button(page, 'Finish').click()
  await expect(page.getByRole('dialog')).toContainText('Self-practice')
  expect(starts).toBe(1)
})

test('mobile manual boundary and next ayah create distinct attempts without a retry label', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await setup(page)
  await begin(page)
  await waitForAudio(page)
  await expect(button(page, 'Finish')).toBeInViewport()
  await button(page, 'End ayah').click()
  await button(page, 'Next ayah').click()
  await expect(page.locator('.meter')).toContainText('Ayah 2')
  await page.waitForTimeout(450)
  await button(page, 'Finish').click()
  await expect(page.getByRole('dialog')).toContainText('Attempts 2')
  await expect(page.getByRole('dialog')).not.toContainText('· retry')
})
