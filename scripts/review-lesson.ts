import { createHash, createPublicKey, verify } from 'node:crypto'
import { readFile, writeFile, rename } from 'node:fs/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { z } from 'zod'
import { getWords } from '../shared/content.ts'
import edition from '../content/tanzil.json'
import reviewers from '../content/reviewers.json'

const copy = z.string().trim().min(2).max(500)
const translation = z.strictObject({ ar: copy, 'ar-EG': copy, en: copy })
const number = z.int().positive()
const item = z
  .strictObject({
    id: z.enum(['madd-lazim', 'madd-arid', 'ghunnah']),
    revision: number,
    surah: number,
    ayah: number,
    word: number,
    site: z.enum(['first-alif', 'final-ya', 'doubled-nun']),
    context: z.enum(['stop-or-join', 'stop-only']),
    alternatives: z.array(z.union([number, z.literal('full-ghunnah')])).min(1),
    retry: z.strictObject({ firstWord: number, lastWord: number }),
    sources: z.array(z.url({ protocol: /^https$/ })).min(1),
    title: translation,
    tip: translation,
    why: translation,
    status: z.enum(['draft', 'source-checked', 'teacher-approved']),
  })
  .refine((i) => {
    const length = getWords(i.surah, i.ayah).length
    return i.retry.firstWord <= i.word && i.word <= i.retry.lastWord && i.retry.lastWord <= length
  }, 'The target must lie within an imported retry phrase')

const change = z.strictObject({
  before: item,
  afterDigest: z.string().regex(/^[a-f0-9]{64}$/),
  actor: z.string().regex(/^[a-zA-Z0-9_-]{3,48}$/),
  reason: copy,
  recordedAt: z.iso.datetime(),
  signature: z.base64().optional(),
})
const catalog = z.strictObject({
  version: number,
  reading: z.literal('Ḥafṣ ʿan ʿĀṣim'),
  path: z.literal('al-Shāṭibiyyah'),
  items: z.array(item).min(1),
  history: z.array(change),
})
type Item = z.infer<typeof item>
type Catalog = z.infer<typeof catalog>
type Change = z.infer<typeof change>
const digest = (i: Item) => createHash('sha256').update(JSON.stringify(i)).digest('hex')
function approval(c: Catalog, i: Item) {
  return ['Lesson approval v1', c.reading, c.path, edition.excerptSha256, digest(i), ''].join('\n')
}

function verifyChange(c: Catalog, record: Change, next: Item) {
  const prev = record.before
  if (record.afterDigest !== digest(next) || next.id !== prev.id || next.revision !== prev.revision + 1)
    throw Error('Broken revision chain')
  if (next.status === 'draft') return
  if (digest({ ...prev, status: next.status, revision: next.revision }) !== digest(next))
    throw Error('Edits must first be imported as a new draft')
  if (next.status === 'source-checked') {
    if (prev.status !== 'draft') throw Error('Only drafts can move to source check')
    return
  }
  const pem = (reviewers as Record<string, string>)[record.actor]
  if (prev.status !== 'source-checked' || !Object.hasOwn(reviewers, record.actor) || !record.signature)
    throw Error('A registered teacher must sign a source-checked revision')
  const key = createPublicKey(pem)
  if (
    key.asymmetricKeyType !== 'ed25519' ||
    !verify(null, Buffer.from(approval(c, prev)), key, Buffer.from(record.signature, 'base64'))
  )
    throw Error('Approval signature did not match this lesson')
}

export function verifyCatalog(raw: unknown): Catalog {
  const text = createHash('sha256')
    .update(edition.rows.join('\n') + '\n')
    .digest('hex')
  if (
    text !== edition.excerptSha256 ||
    text !== '5f5d4cb92e1acb3aa893dfcdd999e81063ad55f02351458eada24cf9dc388a09'
  )
    throw Error('Tanzil text has changed. Review the source and all lesson locations.')
  const c = catalog.parse(raw)
  const ids = new Set(c.items.map((i) => i.id))
  if (
    ids.size !== c.items.length ||
    c.history.some((h) => !ids.has(h.before.id)) ||
    c.version !== c.history.length + 1
  )
    throw Error('Invalid lesson history')
  const state = new Map(c.items.map((i) => [i.id, i]))
  for (const record of c.history.toReversed()) {
    verifyChange(c, record, state.get(record.before.id)!)
    state.set(record.before.id, record.before)
  }
  for (const first of state.values()) {
    if (first.revision !== 1 || first.status === 'teacher-approved')
      throw Error('Missing review history')
  }
  return c
}

const request = z.strictObject({
  baseDigest: change.shape.afterDigest,
  actor: change.shape.actor,
  reason: change.shape.reason,
  signature: change.shape.signature,
  next: item,
})
export function applyRevision(c: Catalog, packet: unknown): Catalog {
  const { baseDigest, actor, reason, signature, next } = request.parse(packet)
  const before = c.items.find((i) => i.id === next.id)
  if (!before || digest(before) !== baseDigest) throw Error('Stale or unknown lesson')
  return verifyCatalog({
    ...c,
    version: c.version + 1,
    items: c.items.map((i) => (i.id === next.id ? next : i)),
    history: [
      ...c.history,
      {
        before,
        actor,
        reason,
        signature,
        recordedAt: new Date().toISOString(),
        afterDigest: digest(next),
      },
    ],
  })
}

async function main() {
  const notice = await readFile(new URL('../web/public/tanzil.txt', import.meta.url), 'utf8')
  if (
    notice !== edition.notice ||
    createHash('sha256').update(notice).digest('hex') !==
      '72493509d507314f60c018fd33aa57d9064a0de42be8926745e4953f59925c62'
  )
    throw Error('Restore the Tanzil distribution notice')
  const path = fileURLToPath(new URL('../content/lessons.json', import.meta.url))
  const c = verifyCatalog(JSON.parse(await readFile(path, 'utf8')))
  const [action, value] = process.argv.slice(2)
  if (action === '--check') return console.log('Verified catalog version', c.version)
  if (action === '--import' && value) {
    const updated = applyRevision(c, JSON.parse(await readFile(value, 'utf8')))
    await writeFile(path + '.tmp', JSON.stringify(updated, null, 2) + '\n')
    await rename(path + '.tmp', path)
    return console.log('Imported catalog version', updated.version)
  }
  const selected = c.items.find((i) => i.id === value)
  if (selected && action === '--message') return process.stdout.write(approval(c, selected))
  if (selected && action === '--export') {
    return console.log(
      JSON.stringify(
        {
          baseDigest: digest(selected),
          actor: '',
          reason: '',
          next: { ...selected, revision: selected.revision + 1, status: 'draft' },
        },
        null,
        2,
      ),
    )
  }
  throw Error('Use --check, --export ID, --message ID or --import path.json')
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) await main()
