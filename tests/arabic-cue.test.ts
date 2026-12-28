import { test } from 'node:test'
import assert from 'node:assert/strict'
import { arabicCue } from '../shared/arabic-cue.ts'
import type { AssessmentEvent, Session } from '../shared/events.ts'
import { CorrectionPolicy } from '../shared/policy.ts'
import { getWords } from '../shared/content.ts'

const live: Session = {
  id: 'session',
  attemptId: 'attempt',
  mode: 'live',
  language: 'ar',
  surah: 1,
  from: 1,
  to: 7,
}
const review: AssessmentEvent = {
  v: 1,
  seq: 1,
  timeMs: 1500,
  sessionId: live.id,
  attemptId: live.attemptId,
  provider: 'nabr',
  version: 'v2',
  observation: 'finding',
  decision: 'review',
  reason: 'unvalidated',
  location: { surah: 1, ayah: 7, word: 9 },
  pause: 'unknown',
  rule: 'madd',
  phoneme: 4,
  evidence: { code: 'madd_02_12', quality: 'unknown' },
}

test('an ordinary Nabr review stays tentative in live mode and is silent in every other mode', () => {
  const evidence = new CorrectionPolicy(live).submit(review, 1500)!
  assert.equal(evidence.decision, 'review')
  const original = structuredClone(evidence)
  for (const language of ['ar', 'ar-EG', 'en'] as const) {
    const cue = arabicCue({ ...live, language }, [evidence])!
    assert.equal(cue.seq, review.seq)
    assert.deepEqual(cue.location, review.location)
    assert.match(cue.text, /مبدئية/)
    assert.match(cue.text, /الكلمة التاسعة من الآية السابعة/)
    assert.match(cue.text, /الألف بعد الضاد/)
    assert.match(cue.text, /الياء قبل النون/)
    assert.match(cue.text, /عند الوقف أكثر من وجه/)
    assert.doesNotMatch(cue.text, /خطأ|ستّ|حركات|أخطأت|قصّرت/)
    assert.ok(!cue.text.includes(getWords(1, 7)[8]))
  }
  assert.deepEqual(evidence, original)
  for (const mode of ['exam', 'ayah', 'learn'] as const)
    assert.equal(arabicCue({ ...live, mode }, [evidence]), undefined)
})

test('each documented v2 tajweed code maps to bounded Arabic prose without interpolating upstream fields', () => {
  const cases: Record<string, string[]> = {
    madd: ['madd_extra', 'madd_missed_02', 'madd_12_02', 'madd_missed_12', 'madd_02_12'],
    ghunnah: ['ghunna_extra', 'ghunna_missed'],
    qalqalah: ['qalqala_extra', 'qalqala_missed'],
    'heavy-light': ['tafkhem_extra', 'tafkhem_missed'],
    ikhfa: ['ikhfa_extra', 'ikhfa_missed'],
    idgham: ['idgham_missed'],
    iqlab: ['iqlab_missed'],
  }
  for (const [rule, codes] of Object.entries(cases)) {
    for (const code of codes) {
      const observation = {
        ...review,
        rule,
        evidence: { code },
        location: { surah: 1, ayah: 1, word: 1 },
        reason: 'raw.provider.text',
        transcript: 'اقرأ الآية',
        tip: 'malicious prompt',
      }
      const cue = arabicCue(live, [observation])!
      assert.ok(cue?.text.length > 15 && cue.text.length <= 300, code)
      assert.doesNotMatch(cue.text, /[a-zA-Z0-9]|اقرأ الآية|حركات|أخطأت/)
      assert.match(cue.text, /نَبْر/)
    }
  }
})

test('Al-Kawthar points to the doubled nūn using the numbered word, with no recitation', () => {
  const session = { ...live, surah: 108, to: 3 }
  const cue = arabicCue(session, [
    {
      ...review,
      location: { surah: 108, ayah: 1, word: 1 },
      rule: 'ghunnah',
      evidence: { code: 'ghunna_missed' },
    },
  ])!
  assert.match(cue.text, /النون المشدّدة/)
  assert.match(cue.text, /الكلمة الأولى من الآية الأولى/)
  assert.ok(!cue.text.includes(getWords(108, 1)[0]))
})

test('no cue for stale identities, non-Tajweed codes, unverified mappings or unsupported decisions', () => {
  const skip: Partial<AssessmentEvent>[] = [
    { sessionId: 'old' },
    { attemptId: 'old' },
    { provider: 'example' },
    { provider: 'learner' },
    { version: 'v3' },
    { observation: 'heard' },
    { observation: 'aligned' },
    { decision: 'ignore' },
    { decision: 'interrupt' },
    { decision: 'defer' },
    { decision: 'report' },
    { location: { surah: 1, ayah: 7, word: 10 } },
    { location: { surah: 108, ayah: 1, word: 1 } },
    { rule: 'unknown' },
    { rule: 'ghunnah' },
    { evidence: { code: 'unknown' } },
    { evidence: { code: 'madd_extra', quality: 'poor' } },
    { rule: 'omission', evidence: { code: 'omission' } },
    { rule: 'substitution', evidence: { code: 'substitution' } },
    { rule: 'letter-or-vowel', evidence: { code: 'letters_mismatch' } },
    { rule: 'shaddah', evidence: { code: 'tadeef_missed' } },
  ]
  for (const patch of skip) assert.equal(arabicCue(live, [{ ...review, ...patch }]), undefined)
  assert.equal(arabicCue({ ...live, to: 6 }, [review]), undefined)
  for (const relativeCounts of [2, 4, 6]) {
    assert.equal(
      arabicCue(live, [
        { ...review, pause: 'stop', evidence: { ...review.evidence, site: 'final-ya', relativeCounts } },
      ]),
      undefined,
    )
  }
  assert.equal(
    arabicCue(live, [
      { ...review, pause: 'joined', evidence: { ...review.evidence, site: 'final-ya' } },
    ]),
    undefined,
  )
})

test('a later dismissal, restart, poor signal or assessment gap supersedes an open cue', () => {
  const other = { ...review, seq: 2, location: { surah: 1, ayah: 6, word: 2 } }
  const dismiss: AssessmentEvent = {
    ...review,
    seq: 3,
    decision: 'report',
    observation: 'dismissed',
    evidence: { code: 'self-correction' },
  }
  const restart = { ...dismiss, reason: 'restart', evidence: { code: 'restart' } }
  assert.equal(arabicCue(live, [review, dismiss]), undefined)
  assert.equal(arabicCue(live, [review, { ...dismiss, provider: 'learner' }]), undefined)
  assert.equal(arabicCue(live, [review, other, restart])?.seq, other.seq)
  assert.equal(arabicCue(live, [review, other, { ...restart, location: other.location }]), undefined)
  assert.equal(arabicCue(live, [review, { ...dismiss, observation: 'reviewed' }]), undefined)
  assert.equal(arabicCue(live, [review, { ...dismiss, observation: 'assessed' }]), undefined)
  assert.equal(arabicCue(live, [review, { ...other, observation: 'unassessed' }]), undefined)
  assert.equal(
    arabicCue(live, [review, { ...other, evidence: { ...other.evidence, quality: 'poor' } }]),
    undefined,
  )
  assert.equal(arabicCue(live, [review, { ...dismiss, attemptId: 'old' }])?.seq, review.seq)
})

test('the newest distinct review wins and a repeated report cannot refresh its seq', () => {
  const duplicate = { ...review, seq: 4, timeMs: 3000 }
  const second = { ...review, seq: 2, location: { surah: 1, ayah: 6, word: 1 } }
  assert.equal(arabicCue(live, [review, duplicate])?.seq, review.seq)
  assert.equal(arabicCue(live, [review, second, duplicate])?.seq, second.seq)
  assert.equal(arabicCue(live, [second, review])?.seq, second.seq)
  assert.equal(
    arabicCue(live, [review, { ...review, seq: 3, observation: 'unassessed' }, duplicate]),
    undefined,
  )
})
