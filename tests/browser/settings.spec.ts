import { test, expect } from '@playwright/test'

// Never connect to the operator's real Mac service. Serve the built app from
// the test server, intercept the entire dedicated origin and use sentinel data.
test('Mac key form saves once, masks both keys, requires reconfirmation and supports removal', async ({
  page,
  request,
  baseURL,
}) => {
  const mac = 'http://127.0.0.1:8788'
  let saved = false
  let changes = 0
  const first = 'fixture-key-one'
  const second = 'fixture-key-two'
  await page.route('**/*', async (route) => {
    const req = route.request()
    const { origin, pathname } = new URL(req.url())
    if (origin !== mac) return route.abort()
    if (pathname === '/api/v1/capabilities') {
      return route.fulfill({
        json: {
          localSettings: true,
          connected: saved,
          tutor: saved,
          arabicCues: saved || undefined,
          reasons: [],
          rules: [],
          interruptible: [],
        },
      })
    }
    if (pathname === '/api/v1/local-settings') {
      expect(req.headers()['x-riwaq-settings']).toBe('1')
      if (req.method() === 'POST') {
        changes++
        const body = req.postDataJSON()
        if (body.clear) {
          expect(body).toEqual({ clear: true })
          saved = false
        } else {
          expect(body).toEqual({ nabr: first, openai: second, privacy: true })
          saved = true
        }
      }
      return route.fulfill({ json: { nabr: saved, tutor: saved, privacy: saved } })
    }
    if (req.method() !== 'GET' || pathname.startsWith('/api/')) return route.abort()
    return route.fulfill({ response: await request.get(baseURL + pathname) })
  })
  await page.goto(mac + '/#live')
  await page.locator('.language').click()
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await button('Settings').click()
  await button('API keys').click()
  const nabr = page.getByLabel('Nabr API key')
  const openai = page.getByLabel('OpenAI API key')
  const consent = page.getByRole('checkbox', { name: /Help improve Nabr/ })
  for (const input of [nabr, openai]) await expect(input).toHaveAttribute('type', 'password')
  await nabr.fill(first)
  await openai.fill(second)
  await expect(button('Save to Keychain')).toBeDisabled()
  await consent.check()
  await button('Save to Keychain').click()
  await expect(page.getByText(/Provider access is checked/)).toBeVisible()
  expect(changes).toBe(1)
  for (const input of [nabr, openai]) await expect(input).toHaveValue('')
  const browserData = await page.evaluate(() =>
    JSON.stringify([localStorage, sessionStorage, document.body.innerHTML, location.href]),
  )
  expect(browserData).not.toContain(first)
  expect(browserData).not.toContain(second)
  await button('Done').click()
  await button('Start reciting').click()
  await expect(page.getByLabel('Connected assessment via Nabr')).not.toBeChecked()
  await page.goto('about:blank')
  await page.goto(mac + '/#keys')
  await expect(consent).toBeChecked()
  await expect(nabr).toHaveValue('')
  await nabr.fill('replacement')
  await expect(consent).not.toBeChecked()
  await button('Remove saved keys').click()
  expect(changes).toBe(1)
  await button('Confirm removal of both keys').click()
  await expect(page.getByText('Both keys were removed from this Mac.')).toBeVisible()
  expect(changes).toBe(2)
})
