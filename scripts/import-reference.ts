import { createHash } from 'node:crypto'
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { z } from 'zod'
import { getWords } from '../shared/content.ts'
import catalog from '../content/lessons.json'

const clean = z
  .string()
  .trim()
  .min(2)
  .max(240)
  .regex(/^[^\u0000-\u001F<>]+$/u)
const attribution = {
  surah: z.int().positive(),
  ayah: z.int().positive(),
  reciter: clean,
  reading: z.literal(catalog.reading),
  path: z.literal(catalog.path),
  source: z.url({ protocol: /^https$/ }).refine((value) => {
    const url = new URL(value)
    return !(url.username || url.password || url.search || url.hash)
  }),
  rights: clean,
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
}
const declaration = z.strictObject({
  ...attribution,
  authorizedForPlayback: z.literal(true),
  qualifiedReciterVerified: z.literal(true),
  wholeAyahVerified: z.literal(true),
  humanRecordingVerified: z.literal(true),
})
const published = z.strictObject({
  ...attribution,
  id: z.string(),
  url: z.string(),
  startMs: z.literal(0),
  endMs: z.int().positive(),
})

const maxBytes = 32 * 1024 * 1024
export async function readClip(file: string | URL) {
  const info = await stat(file)
  if (!info.isFile() || info.size > maxBytes) throw Error('Use a local WAV of at most 32 MiB')
  return readFile(file)
}

/** Require canonical PCM16, with no ancillary chunks that might leak private metadata. */
export function wavInfo(bytes: Buffer) {
  const ascii = (offset: number) => bytes.toString('ascii', offset, offset + 4)
  if (
    bytes.length < 46 ||
    bytes.length > maxBytes ||
    ascii(0) !== 'RIFF' ||
    bytes.readUInt32LE(4) !== bytes.length - 8 ||
    ascii(8) !== 'WAVE' ||
    ascii(12) !== 'fmt ' ||
    bytes.readUInt32LE(16) !== 16 ||
    bytes.readUInt16LE(20) !== 1 ||
    bytes.readUInt16LE(34) !== 16 ||
    ascii(36) !== 'data' ||
    bytes.readUInt32LE(40) !== bytes.length - 44
  )
    throw Error('Expected a metadata-free PCM16 WAV')
  const channels = bytes.readUInt16LE(22)
  const rate = bytes.readUInt32LE(24)
  const bytesPerFrame = 2 * channels
  if (
    ![1, 2].includes(channels) ||
    rate < 8000 ||
    rate > 96000 ||
    bytes.readUInt16LE(32) !== bytesPerFrame ||
    bytes.readUInt32LE(28) !== rate * bytesPerFrame ||
    (bytes.length - 44) % bytesPerFrame
  )
    throw Error('Invalid channel, rate or frame data')
  const durationMs = Math.round(((bytes.length - 44) * 1000) / (rate * bytesPerFrame))
  if (durationMs < 250 || durationMs > 180000 || !bytes.subarray(44).some(Boolean))
    throw Error('Expected a nonempty recording between 250 ms and three minutes')
  return { durationMs, sha256: createHash('sha256').update(bytes).digest('hex') }
}

function entry(input: z.infer<typeof published> | z.infer<typeof declaration>, bytes: Buffer) {
  if (!getWords(input.surah, input.ayah).length) throw Error('Outside pilot')
  const { durationMs, sha256 } = wavInfo(bytes)
  if (sha256 !== input.sha256) throw Error('Recording differs from the reviewed file')
  const metadata = z.object(attribution).parse(input)
  return published.parse({
    ...metadata,
    id: [input.surah, input.ayah, sha256].join('-'),
    url: '/references/' + sha256 + '.wav',
    startMs: 0,
    endMs: durationMs,
  })
}

export function prepareReference(value: unknown, bytes: Buffer) {
  return entry(declaration.parse(value), bytes)
}

const manifest = new URL('../content/references.json', import.meta.url)
const output = new URL('../web/public/references/', import.meta.url)

export async function verifyReferences() {
  const refs = published.array().parse(JSON.parse(await readFile(manifest, 'utf8')))
  const seen = new Set<string>()
  for (const ref of refs) {
    const file = new URL(ref.sha256 + '.wav', output)
    const checked = entry(ref, await readClip(file))
    const key = ref.surah + ':' + ref.ayah
    if (JSON.stringify(checked) !== JSON.stringify(ref) || seen.has(key) || seen.has(ref.sha256))
      throw Error('Duplicate or inconsistent reference ' + key)
    seen.add(key)
    seen.add(ref.sha256)
  }
  return refs
}

async function main() {
  const [action, declarationFile, audio] = process.argv.slice(2)
  const refs = await verifyReferences()
  if (action === '--check') return console.log('Verified reference files:', refs.length)
  if (!declarationFile || !audio || action !== '--import')
    throw Error('Use --check or --import declaration.json whole-ayah.wav')
  const data = await readClip(audio)
  const ref = prepareReference(JSON.parse(await readFile(declarationFile, 'utf8')), data)
  if (refs.some((r) => r.sha256 === ref.sha256 || (r.surah === ref.surah && r.ayah === ref.ayah)))
    throw Error('Remove the previous entry and authorized file before replacing it')
  await mkdir(output, { recursive: true })
  await writeFile(new URL(ref.sha256 + '.wav', output), data, { flag: 'wx' })
  const temp = fileURLToPath(manifest) + '.tmp'
  await writeFile(temp, JSON.stringify([...refs, ref], null, 2) + '\n')
  await rename(temp, manifest)
  console.log('Imported complete ayah:', ref.id)
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) await main()
