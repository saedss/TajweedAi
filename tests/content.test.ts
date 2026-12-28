import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { surahs, getWords, splitForTypesetting, tanzilNotice } from '../shared/content.ts'
import source from '../content/tanzil.json'
import { Reading } from '../web/src/Reading.tsx'
import { initial } from '../web/src/preferences.ts'

const hash = (data: Buffer | string) => createHash('sha256').update(data).digest('hex')

test('all 25 numbered verses, unnumbered prefaces and rendered tokens reconstruct the pinned excerpt byte-for-byte', async () => {
  assert.equal(source.sha256, '6933e133dd56db778c801bf738848454e43648105a151e8d84d86a7cae39ec5f')
  assert.equal(source.excerptSha256, '5f5d4cb92e1acb3aa893dfcdd999e81063ad55f02351458eada24cf9dc388a09')
  assert.equal(source.rows.length, 25)
  assert.equal(surahs[0].basmalah, undefined)
  const lines = surahs.flatMap((s) =>
    s.ayahs.map((text, index) => {
      const words = getWords(s.id, index + 1)
      assert.equal(words.join(' '), text)
      assert.ok(words.every((word) => word.length > 0))
      for (const lang of ['ar', 'en'] as const) {
        const n = index + 1
        const html = renderToStaticMarkup(
          createElement(Reading, {
            s: { ...initial, lang, surah: s.id, from: n, to: n },
            current: n,
            onAyah: () => {},
            hidden: false,
            exam: false,
            marked: false,
            t: (ar, en) => (lang === 'ar' ? ar : en),
            peek: () => {},
            focus: { surah: s.id, ayah: n, word: words.length },
          }),
        )
        const body = html.split('id="ayah-' + n + '"')[1]
        assert.ok(body && body.includes('id="focus-word"'))
        const rendered = body.slice(body.indexOf('>') + 1).split('<span class="rosette"')[0]
        assert.equal(rendered.replace(/<[^>]+>/g, ''), text)
        if (index === 0 && s.id !== 1) {
          assert.equal(s.basmalah, surahs[0].ayahs[0])
          assert.ok(html.includes('class="preface">' + s.basmalah + '</div>'))
        } else assert.ok(!html.includes('class="preface"'))
      }
      return [s.id, index + 1, (index === 0 && s.basmalah ? s.basmalah + ' ' : '') + text].join('|')
    }),
  )
  assert.deepEqual(lines, source.rows)
  assert.equal(hash(lines.join('\n') + '\n'), source.excerptSha256)
  assert.equal(
    await readFile(new URL('../web/public/tanzil.txt', import.meta.url), 'utf8'),
    tanzilNotice,
  )
  assert.equal(getWords(108, 1).length, 3)
  assert.equal(getWords(1, 1).length, 4)
  assert.deepEqual(getWords(1, 8), [])
  assert.deepEqual(getWords(2, 1), [])
})

test('licensed font is the exact Amiri Quran release checked against this edition', async () => {
  assert.equal(
    hash(await readFile(new URL('../web/public/fonts/AmiriQuran.ttf', import.meta.url))),
    '8fa95faaf7bd18b71789f6f57312003e30c5029218a035e5baf613a0222ab82d',
  )
  assert.equal(
    hash(await readFile(new URL('../web/public/fonts/Amiri-OFL.txt', import.meta.url))),
    '72de68e5954f4fdd24702292ef5a32f003ca960ec9330dc86e5eefb5dffb9b22',
  )
})

test('optical spacing preserves grapheme clusters and the one original word', () => {
  const target = getWords(1, 7)[8]
  const parts = splitForTypesetting(1, 7, 9, target)
  assert.equal(parts.join(''), target)
  assert.equal(parts.length, 2)
  assert.ok(parts[0].endsWith('\u0627\u0653') && parts[1]?.startsWith('\u0644\u0651'))
  const segmenter = new Intl.Segmenter('ar', { granularity: 'grapheme' })
  assert.ok([...segmenter.segment(target)].some(({ index }) => index === parts[0].length))
  assert.deepEqual(splitForTypesetting(1, 7, 8, target), [target])
})
