import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { aggregate, validateStudy, evaluate } from '../scripts/evaluate.ts'
import { wavInfo } from '../scripts/import-reference.ts'
import { lessonVersion } from '../shared/lessons.ts'

// These are arithmetic fixtures only. None represent a person, a provider run or an approval.
function row(id: number, label: string, feedbackMs: number[] = []) {
  return {
    id: 'test-' + id,
    file: 'test-' + id + '.wav',
    sha256: id.toString(16).padStart(64, '0'),
    speaker: 'stub',
    split: 'evaluation',
    consentRecord: 'test',
    durationMs: 10000,
    speed: 'slow',
    voice: 'fixture',
    accent: 'fixture',
    microphone: 'fixture',
    targets: [
      {
        rule: 'madd-lazim',
        site: 'first-alif',
        surah: 1,
        ayah: 7,
        word: 9,
        context: 'stop',
        acceptable: [6],
        completedMs: 5000,
        teachers: [{ reviewer: 'test-1', label }],
        result: feedbackMs.length ? { decision: 'interrupt', feedbackMs } : { decision: 'silent' },
      },
    ],
  }
}
function fixture(...recordings: ReturnType<typeof row>[]) {
  return {
    version: 1,
    lessonVersion,
    configuration: 'test',
    provider: 'nabr',
    providerVersion: 'test',
    consentVerified: true,
    qualifiedTeachersVerified: true,
    recordings,
  }
}

test('metric arithmetic penalizes early, duplicate and missed alerts and exposes disagreements', () => {
  const abstained = row(2, 'issue')
  abstained.targets[0].result.decision = 'abstain'
  const disputed = row(5, 'clear', [5300])
  disputed.targets[0].teachers.push({ reviewer: 'test-2', label: 'issue' })
  const study = validateStudy(
    fixture(
      row(1, 'issue', [4900, 5200, 5300]),
      abstained,
      row(3, 'clear', [6000]),
      row(4, 'clear'),
      disputed,
    ),
  )
  const [madd, other] = aggregate(study, 'evaluation').rules
  assert.equal(madd.precision.estimate, 1 / 4)
  assert.equal(madd.recall.estimate, 1 / 2)
  assert.equal(madd.earlyAlerts, 1)
  assert.equal(madd.abstentions, 1)
  assert.equal(madd.uncertain, 1)
  assert.equal(madd.disputed, 1)
  assert.equal(madd.unresolvedAlerts, 1)
  assert.equal(madd.correctSilences, 1)
  assert.equal(madd.falseInterruptionsPerTenMinutes, 45)
  assert.equal(madd.completedSoundToFeedbackMs.p50, 200)
  assert.equal(other.precision.estimate, null)
  assert.equal(other.recall.wilson95, null)
})

test('consent, teacher eligibility, site, pair and split guardrails', () => {
  const clean = { ...row(1, 'clear'), pairId: 'pair-1' }
  const issue = { ...row(2, 'issue'), pairId: 'pair-1' }
  const study = fixture(clean, issue)
  assert.equal(aggregate(validateStudy(study), 'evaluation').pairs, 1)
  assert.throws(() => validateStudy({ ...study, consentVerified: false }))
  assert.throws(() => validateStudy({ ...study, qualifiedTeachersVerified: false }))
  assert.throws(() => validateStudy({ ...study, provider: 'example' }))
  assert.throws(() => validateStudy(fixture(clean)), /matched readings/)
  assert.throws(() => validateStudy(fixture(clean, clean)), /Duplicate/)
  assert.throws(() => validateStudy(fixture(clean, { ...issue, split: 'calibration' })), /overlaps/)
  issue.targets[0].site = 'final-ya'
  assert.throws(() => validateStudy(study), /outside/)
})

test('file validation reads only a matching local clip and rejects tampering', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'evaluation-test-'))
  try {
    const clip = Buffer.alloc(160044)
    clip.write('RIFF')
    clip.writeUInt32LE(clip.length - 8, 4)
    clip.write('WAVEfmt ', 8)
    clip.writeUInt32LE(16, 16)
    clip.writeUInt16LE(1, 20)
    clip.writeUInt16LE(1, 22)
    clip.writeUInt32LE(8000, 24)
    clip.writeUInt32LE(16000, 28)
    clip.writeUInt16LE(2, 32)
    clip.writeUInt16LE(16, 34)
    clip.write('data', 36)
    clip.writeUInt32LE(160000, 40)
    clip[44] = 1
    const r = { ...row(1, 'clear'), ...wavInfo(clip) }
    const path = join(directory, 'test.json')
    await writeFile(path, JSON.stringify(fixture(r)))
    await writeFile(join(directory, r.file), clip)
    assert.equal((await evaluate(path)).recordings, 1)
    clip[45] = 1
    await writeFile(join(directory, r.file), clip)
    await assert.rejects(evaluate(path), /differs/)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
