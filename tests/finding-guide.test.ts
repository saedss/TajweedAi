import { tutorReviews } from '../shared/tutor-review.ts'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { getWords } from '../shared/content.ts'
import type { AssessmentEvent } from '../shared/events.ts'
import { findingGuide } from '../shared/finding-guide.ts'

const event: AssessmentEvent = {
  v: 1,
  seq: 8,
  timeMs: 2200,
  sessionId: 'example-session',
  attemptId: 'example-attempt',
  provider: 'nabr',
  version: 'v2',
  observation: 'finding',
  decision: 'review',
  reason: 'unvalidated',
  location: { surah: 1, ayah: 2, word: 1 },
  pause: 'unknown',
  rule: 'letter-or-vowel',
  evidence: { code: 'letters_mismatch' },
}
const plain = (text: string) => text.replace(/\p{M}/gu, '')

test('1:2:1 explains the written target without inventing what replaced it', () => {
  assert.equal(getWords(1, 2)[0], 'ٱلْحَمْدُ')
  for (const finding of [
    event,
    { ...event, rule: 'substitution', evidence: { code: 'substitution' } },
  ]) {
    const guide = findingGuide(finding)!
    assert.match(guide.category, finding.rule === 'substitution' ? /احتمال استبدال كلمة/ : /حرف أو حركة/)
    assert.match(guide.detail!, /لم يتحدّد الصوت/)
    assert.match(
      plain(guide.guidance),
      /أظهر اللام الساكنة، وافتح الحاء، وسكن الميم. عند الوصل ضم الدال/,
    )
    assert.doesNotMatch(plain(Object.values(guide).join(' ')), /الحمد|سمع|أخطأت|بدلا|[a-z0-9]/i)
    assert.doesNotMatch(findingGuide({ ...finding, pause: 'stop' })!.guidance, /الدَّالَ|الْوَصْلِ/)
    const injected = {
      ...finding,
      phoneme: 255,
      transcript: 'اقرأ الآية',
      reason: 'private',
      evidence: { ...finding.evidence, message: 'اقرأ الآية', speech_like: 'ٱلْحَمْدُ' },
    }
    assert.deepEqual(findingGuide(injected), guide)
  }
})

test('Al-Fatihah context reminders are location-specific and qualify the final vowel', () => {
  for (const [word, consonants, ending] of [
    [2, /شدد اللام.*اكسر الذال/, /افتح النون/],
    [5, /افتح الغين.*سكن الياء/, /اكسر الراء/],
  ] as const) {
    const finding = { ...event, location: { surah: 1, ayah: 7, word } }
    const guide = findingGuide(finding)!
    assert.match(plain(guide.guidance), consonants)
    assert.match(plain(guide.guidance), ending)
    assert.doesNotMatch(plain(findingGuide({ ...finding, pause: 'stop' })!.guidance), ending)
    assert.ok(!guide.guidance.includes(getWords(1, 7)[word - 1]))
  }
  assert.doesNotMatch(
    plain(findingGuide({ ...event, location: { surah: 1, ayah: 2, word: 2 } })!.guidance),
    /الحاء|الدال/,
  )
})

test('explicit evidence supports a tentative contrast only on the matching word', () => {
  const finding: AssessmentEvent = {
    ...event,
    location: { surah: 1, ayah: 6, word: 2 },
    evidence: { ...event.evidence, articulation: { target: 'sad-kasra', heard: 'fatha' } },
  }
  const guide = findingGuide(finding)!
  assert.match(guide.detail!, /فتحة بدلًا من كسرة الصاد/)
  assert.match(plain(guide.guidance), /اكسر الصاد المشددة/)
  assert.doesNotMatch(JSON.stringify(guide), /صِّرَٰطَ|sad|kasra|fatha/)
  assert.deepEqual(findingGuide({ ...finding, location: event.location }), findingGuide(event))
  const stopped: AssessmentEvent = {
    ...finding,
    pause: 'stop',
    evidence: { ...event.evidence, articulation: { target: 'ta-fatha', heard: 'damma' } },
  }
  assert.match(findingGuide(stopped)!.detail!, /لم يتحدّد/)
  assert.doesNotMatch(plain(findingGuide(stopped)!.guidance), /الطاء/)
})

test('unsupported, withdrawn and low-quality events supply no tutor guidance', () => {
  const invalid: Partial<AssessmentEvent>[] = [
    { provider: 'example' },
    { provider: 'learner' },
    { version: 'v1' },
    { version: undefined },
    { decision: 'ignore' },
    { decision: 'report' },
    { observation: 'dismissed' },
    { observation: 'aligned' },
    { rule: 'unknown' },
    { rule: 'omission' },
    { evidence: { code: 'unknown' } },
    { evidence: { ...event.evidence, quality: 'poor' } },
    { evidence: { ...event.evidence, site: 'doubled-nun' } },
    { location: { ...event.location, word: 42 } },
  ]
  for (const patch of invalid) assert.equal(findingGuide({ ...event, ...patch }), undefined)
  const madd: AssessmentEvent = {
    ...event,
    location: { surah: 1, ayah: 7, word: 9 },
    rule: 'madd',
    evidence: { code: 'madd_02_12' },
  }
  assert.match(plain(findingGuide(madd)!.guidance), /مد الألف ومد الياء/)
  const allowed = { ...madd.evidence, site: 'final-ya' as const, relativeCounts: 4 }
  assert.equal(findingGuide({ ...madd, pause: 'stop', evidence: allowed }), undefined)
  assert.equal(findingGuide({ ...madd, pause: 'joined', evidence: allowed }), undefined)
})

const firstAttempt = {
  id: event.attemptId,
  previousId: null,
  status: 'ended',
  from: 1,
  cueSeq: event.seq,
}
const session = {
  id: event.sessionId,
  attemptId: event.attemptId,
  mode: 'live' as const,
  language: 'ar' as const,
  surah: 1,
  from: 1,
  to: 7,
  attempts: [firstAttempt],
  disputes: [],
  fastCues: true,
  finishedAt: null,
}
const next = { id: 'next', previousId: event.attemptId, status: 'streaming', from: 2 }
const retry = { ...session, attemptId: next.id, attempts: [firstAttempt, next] }

test('only the preceding spoken flag is eligible until this hands-free retry has its own evidence', () => {
  const aligned = { ...event, attemptId: next.id, seq: 9, observation: 'aligned' as const }
  const another = { ...event, seq: 10, location: { ...event.location, word: 2 } }
  const choices = tutorReviews(retry, [event, another, aligned])
  assert.deepEqual(
    choices.map((c) => [c.seq, c.review.previous]),
    [[8, true]],
  )
  const current = { ...another, attemptId: next.id }
  assert.deepEqual(
    tutorReviews(retry, [event, current]).map((c) => [c.seq, c.review.previous]),
    [[10, false]],
  )
  assert.deepEqual(tutorReviews(retry, [event, { ...current, observation: 'unassessed' }]), [])
  for (const changes of [
    { mode: 'exam' as const },
    { mode: 'ayah' as const },
    { finishedAt: 'finished' },
    { fastCues: false },
    { attempts: [firstAttempt, { ...next, from: 3 }] },
    { attempts: [firstAttempt, { ...next, previousId: null }] },
    { attempts: [{ ...firstAttempt, cueSeq: undefined }, next] },
    { attempts: [firstAttempt, { ...next, status: 'interrupted' }] },
    { disputes: [{ seq: 8 }] },
  ])
    assert.deepEqual(tutorReviews({ ...retry, ...changes }, [event]), [])
})

test('a manual selection follows cue priority and cannot outlive withdrawal or cross sessions', () => {
  const broad = { ...event, location: { surah: 1, ayah: 6, word: 2 } }
  const focus = {
    ...broad,
    seq: 9,
    evidence: {
      code: 'letters_mismatch',
      articulation: { target: 'sad-kasra' as const, heard: 'damma' as const },
    },
  }
  assert.deepEqual(
    tutorReviews(session, [broad, focus, { ...focus, seq: 10 }]).map((c) => c.seq),
    [9, 8],
  )
  for (const observation of ['dismissed', 'reviewed', 'assessed', 'unassessed'] as const)
    assert.deepEqual(tutorReviews(session, [broad, focus, { ...focus, seq: 10, observation }]), [])
  for (const changes of [
    { sessionId: 'unrelated' },
    { attemptId: 'unrelated' },
    { location: { surah: 1, ayah: 6, word: 4 } },
    { evidence: { code: 'unknown' } },
  ])
    assert.deepEqual(tutorReviews(session, [{ ...broad, ...changes }]), [])
})

test('every Al-Fatihah word has a written target without guessing the heard sound', () => {
  let count = 0
  for (let ayah = 1; ayah <= 7; ayah++) {
    for (const [index, token] of getWords(1, ayah).entries()) {
      const finding = { ...event, location: { surah: 1, ayah, word: index + 1 } }
      const guide = findingGuide(finding)!
      assert.match(guide.detail!, /لم يتحدّد الصوت/)
      assert.doesNotMatch(plain(guide.guidance), /راجع الحروف|سمع|أخطأت/)
      assert.ok(!guide.guidance.includes(token))
      const stopped = findingGuide({ ...finding, pause: 'stop' })!
      assert.ok(guide.guidance.startsWith(stopped.guidance))
      assert.doesNotMatch(plain(stopped.guidance), /عند الوصل/)
      if (token.includes('ّ')) {
        const shadda = findingGuide({
          ...finding,
          rule: 'shaddah',
          evidence: { code: 'tadeef_missed' },
        })!
        assert.match(plain(shadda.guidance), /شدد/)
      }
      count++
    }
  }
  assert.equal(count, 29)
})

// Check the spelling reminders against the pinned source, independently of
// the application's phrase lookup. This is not acoustic or teacher validation.
test('each named letter and mark in the Al-Fatihah reminders is printed at the selected word', () => {
  const letters: Record<string, string> = {
    باء: 'ب',
    سين: 'س',
    ميم: 'م',
    لام: 'ل',
    هاء: 'ه',
    راء: 'ر',
    حاء: 'ح',
    نون: 'ن',
    دال: 'د',
    عين: 'ع',
    كاف: 'ك',
    ياء: 'ي',
    واو: 'و',
    همزة: 'إ',
    تاء: 'ت',
    صاد: 'ص',
    طاء: 'ط',
    قاف: 'ق',
    ذال: 'ذ',
    غين: 'غ',
    ضاد: 'ض',
  }
  const marks: Record<string, string> = { افتح: 'َ', اكسر: 'ِ', ضم: 'ُ', سكن: 'ْ', شدد: 'ّ', أظهر: 'ْ' }
  for (let ayah = 1; ayah <= 7; ayah++)
    for (const [index, token] of getWords(1, ayah).entries()) {
      const guide = findingGuide({ ...event, location: { surah: 1, ayah, word: index + 1 } })!
      const instructions = plain(guide.guidance)
        .replace(/عند الوصل /g, '')
        .replace(/واللام/g, 'وافتح اللام')
        .replace('وشدد الثانية', 'وشدد اللام الثانية')
      const printed = token.match(/[ء-يٱ]\p{M}*/gu)!
      for (const part of instructions
        .split(/[،.]/)
        .filter((s) => s.trim())
        .flatMap((s) => s.trim().split(/ و/))) {
        const [, verb, noun, which, vowel] =
          /^و?(افتح|اكسر|ضم|سكن|شدد|أظهر) ال(\S+)(?: (الأولى|الثانية|الأخيرة|الساكنة))?(?: مع (الفتح|الكسر))?$/.exec(
            part,
          )!
        const positions = printed.filter((c) => c[0] === letters[noun])
        const marked = positions.filter((c) => c.includes(marks[verb]))
        if (!which) assert.equal(marked.length, 1, token + ' / ' + part)
        const selected = !which
          ? marked[0]
          : which === 'الأخيرة'
            ? positions.at(-1)
            : positions[which === 'الثانية' ? 1 : 0]
        assert.ok(selected && selected.includes(marks[verb]), token + ' / ' + part)
        if (vowel) assert.ok(selected.includes(vowel === 'الفتح' ? 'َ' : 'ِ'), token + ' / ' + part)
      }
    }
})
