import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { createHash } from 'node:crypto'
import { getWords } from '../shared/content.ts'
import { getLesson, retryPhrase, lessons, checkAlternative, getReference } from '../shared/lessons.ts'
import { applyRevision, verifyCatalog } from '../scripts/review-lesson.ts'
import { verifyReferences, wavInfo, prepareReference } from '../scripts/import-reference.ts'
import catalog from '../content/lessons.json'

test('each lesson has an exact source target, retry, language set and provenance', async () => {
  verifyCatalog(catalog)
  const references = await verifyReferences()
  assert.equal(lessons.length, 3)
  for (const lesson of lessons) {
    const { surah, ayah, word } = lesson
    const target = getWords(surah, ayah)[word - 1]
    assert.ok(target)
    assert.ok(retryPhrase(lesson).includes(target))
    for (const lang of ['en', 'ar', 'ar-EG'] as const) {
      assert.ok(lesson.tip[lang] && lesson.why[lang] && lesson.title[lang])
      assert.ok(!lesson.tip[lang].includes(target))
    }
    const reference = references.find((r) => r.surah === surah && r.ayah === ayah)
    assert.equal(lesson.referenceClipId, reference?.id ?? null)
    assert.deepEqual(getReference(surah, ayah), reference)
  }
  assert.equal(getLesson(112), undefined)
  assert.equal(getLesson(108)?.id, 'ghunnah')
})

test('stopping alternatives cannot flag the first alif and a joined yāʾ is out of scope', () => {
  const target = { surah: 1, ayah: 7, word: 9, site: 'final-ya', pause: 'stop' as const }
  for (const value of [2, 4, 6]) {
    assert.equal(checkAlternative('madd-arid', { ...target, value }), 'allowed')
    assert.equal(checkAlternative('madd-arid', { ...target, value, pause: 'joined' }), 'unknown')
    assert.equal(checkAlternative('madd-arid', { ...target, value, pause: 'unknown' }), 'unknown')
    assert.equal(checkAlternative('madd-lazim', { ...target, value }), 'unknown')
  }
  assert.equal(checkAlternative('madd-lazim', { ...target, site: 'first-alif' }), 'unknown')
  assert.equal(checkAlternative('madd-lazim', { ...target, site: 'first-alif', value: 4 }), 'review')
  assert.equal(checkAlternative('madd-lazim', { ...target, site: 'first-alif', value: 6 }), 'allowed')
  const nun = { surah: 108, ayah: 1, word: 1, site: 'doubled-nun', pause: 'joined' as const }
  assert.equal(checkAlternative('ghunnah', { ...nun, value: 'full-ghunnah' }), 'allowed')
  assert.equal(checkAlternative('ghunnah', { ...nun, value: 'absent-ghunnah' }), 'review')
  assert.equal(checkAlternative('ghunnah', { ...nun, value: 'recognized' }), 'unknown')
})

test('draft edits record history, reject stale updates and cannot confer approval', () => {
  const c = verifyCatalog(catalog)
  const item = c.items[0]
  const baseDigest = createHash('sha256').update(JSON.stringify(item)).digest('hex')
  const packet = {
    baseDigest,
    actor: 'unit-test',
    reason: 'Test revision',
    next: { ...item, revision: item.revision + 1, status: 'draft' },
  }
  const update = applyRevision(c, packet)
  assert.deepEqual(update.history.at(-1)?.before, item)
  assert.throws(() => applyRevision(update, packet), /Stale/)
  assert.throws(
    () =>
      applyRevision(c, {
        ...packet,
        next: { ...packet.next, status: 'teacher-approved' },
      }),
    /registered teacher/,
  )
  const tampered = structuredClone(update)
  tampered.items[0].tip.en += ' Test'
  assert.throws(() => verifyCatalog(tampered), /Broken revision chain/)
})

test('reject invalid WAV, missing evidence of rights and tampered recordings', () => {
  const bytes = Buffer.alloc(16044)
  bytes.write('RIFF')
  bytes.writeUInt32LE(bytes.length - 8, 4)
  bytes.write('WAVEfmt ', 8)
  bytes.writeUInt32LE(16, 16)
  bytes.writeUInt16LE(1, 20)
  bytes.writeUInt16LE(1, 22)
  bytes.writeUInt32LE(8000, 24)
  bytes.writeUInt32LE(16000, 28)
  bytes.writeUInt16LE(2, 32)
  bytes.writeUInt16LE(16, 34)
  bytes.write('data', 36)
  bytes.writeUInt32LE(16000, 40)
  assert.throws(() => wavInfo(bytes), /nonempty/)
  bytes[44] = 1
  assert.equal(wavInfo(bytes).durationMs, 1000)
  assert.throws(() => wavInfo(bytes.subarray(1)))
  const declaration = {
    surah: 1,
    ayah: 7,
    reading: catalog.reading,
    path: catalog.path,
    reciter: 'Test metadata only',
    source: 'https://example.invalid/',
    rights: 'Test only',
    sha256: wavInfo(bytes).sha256,
    qualifiedReciterVerified: true,
    wholeAyahVerified: true,
    humanRecordingVerified: true,
  }
  assert.throws(() => prepareReference(declaration, bytes))
  bytes[46] = 1
  assert.throws(
    () => prepareReference({ ...declaration, authorizedForPlayback: true }, bytes),
    /differs/,
  )
})
