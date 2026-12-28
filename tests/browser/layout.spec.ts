import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
const source = JSON.parse(readFileSync('content/tanzil.json', 'utf8'))
  .rows.slice(0, 7)
  .map((row: string) => row.split('|')[2])
for (const [width, height] of [
  [375, 812],
  [768, 1024],
  [1440, 900],
]) {
  for (const language of ['ar', 'en']) {
    test(
      'studio ' + width + ' ' + language + ' · ink and paper, keyboard, reduced motion, large type',
      async ({ page }) => {
        await page.setViewportSize({ width, height })
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.goto('/')
        if (language === 'en') await page.locator('.language').click()
        await expect(page.locator('html')).toHaveAttribute('lang', language)
        const fits = () =>
          page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)
        for (const theme of ['ink', 'paper']) {
          if (theme === 'paper') await page.locator('.utils .icon').first().click()
          await page.evaluate(() => document.fonts.ready)
          expect(await page.evaluate(() => document.fonts.check('26px Quran'))).toBe(true)
          await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
          expect(await fits()).toBeTruthy()
          await expect(page.locator('.verses')).toHaveAttribute('dir', 'rtl')
          expect(
            await page.locator('.ayah').evaluateAll((nodes) =>
              nodes.map((node) => {
                const copy = node.cloneNode(true) as Element
                copy.querySelector('.rosette')!.remove()
                return copy.textContent
              }),
            ),
          ).toEqual(source)
          await page.screenshot({
            path: test.info().outputPath(language + '-' + width + '-' + theme + '.png'),
            fullPage: true,
          })
        }
        const settings = page.locator('.utils .icon').last()
        await settings.focus()
        await page.keyboard.press('Enter')
        const modal = page.getByRole('dialog')
        await expect(modal).toBeVisible()
        for (let i = 0; i < 5; i++) await modal.locator('.size button').first().click()
        await page.keyboard.press('Escape')
        await expect(modal).toHaveCount(0)
        await expect(page.locator('.reader')).toHaveAttribute('style', /--step: 5/)
        expect(await fits()).toBeTruthy()
        await page.screenshot({
          path: test.info().outputPath(language + '-' + width + '-large.png'),
          fullPage: true,
        })
      },
    )
  }
}
test('200% page zoom equivalent, landscape with a keyboard and theme preserved', async ({ page }) => {
  // Chromium and WebKit use a half-width layout viewport at 2x effective zoom.
  await page.setViewportSize({ width: 720, height: 450 })
  await page.goto('/')
  await page.locator('.language').click()
  await page.locator('.utils .icon').first().click()
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'paper')
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await page.locator('.begin').focus()
  await page.keyboard.press('Space')
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.keyboard.press('Escape')
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.evaluate(() => {
    document.documentElement.style.zoom = '200%'
  })
  await expect(page.locator('.verses')).toBeVisible()
  expect(await page.evaluate(() => document.body.scrollWidth <= document.body.clientWidth + 1)).toBe(
    true,
  )
  await page.screenshot({ path: test.info().outputPath('zoom.png'), fullPage: true })
})
