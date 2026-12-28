import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'

const download = new URL('https://tanzil.net/pub/download/index.php')
download.search = new URLSearchParams({
  marks: 'true',
  sajdah: 'true',
  tatweel: 'true',
  quranType: 'uthmani',
  outType: 'txt-2',
  agree: 'true',
}).toString()

// Re-review the source, edition, terms and affected lesson coordinates before changing this pin.
const sha256 = '6933e133dd56db778c801bf738848454e43648105a151e8d84d86a7cae39ec5f'
const source = process.argv[2]
if (!source)
  throw Error(
    'Pass a Tanzil numbered text file or --download after reading https://tanzil.net/docs/Text_License',
  )
const bytes =
  source === '--download'
    ? Buffer.from(await (await fetch(download, { signal: AbortSignal.timeout(30000) })).arrayBuffer())
    : await readFile(source)
if (createHash('sha256').update(bytes).digest('hex') !== sha256)
  throw Error('Tanzil archive has changed. Review the edition, terms and checksums before re-importing.')
const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
const startNotice = text.indexOf('# PLEASE DO NOT REMOVE')
const notice = text.slice(startNotice)
const rows = text.slice(0, startNotice).split('\n').filter(Boolean)
const selected = rows.filter((row) => /^(1|108|112|113|114)\|/.test(row))
if (rows.length !== 6236 || selected.length !== 25 || !notice.includes('Uthmani, Version 1.1'))
  throw Error('Unexpected Tanzil text layout')
const excerpt = {
  source: 'https://tanzil.net/',
  edition: 'Uthmani 1.1',
  download: download.href,
  sha256,
  excerptSha256: createHash('sha256')
    .update(selected.join('\n') + '\n')
    .digest('hex'),
  notice,
  rows: selected,
}
await writeFile(
  new URL('../content/tanzil.json', import.meta.url),
  JSON.stringify(excerpt, null, 2) + '\n',
)
await writeFile(new URL('../web/public/tanzil.txt', import.meta.url), notice)
console.log('Imported 25 numbered ayahs from Tanzil Uthmani 1.1:', excerpt.excerptSha256)
