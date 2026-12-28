import { test } from 'node:test'
import assert from 'node:assert/strict'
import { arabicCue } from '../shared/arabic-cue.ts'
import type { AssessmentEvent, Session } from '../shared/events.ts'
import { CorrectionPolicy } from '../shared/policy.ts'
import { getWords } from '../shared/content.ts'
import { cueSession } from '../server/providers/tutor.ts'

const unmarked = (text: string) => text.replace(/\p{M}/gu, '')

function checkFormalCue(text: string) {
  const words = text.split(/\s+/u)
  assert.ok(words.length >= 6 && words.length <= 11)
  assert.ok(
    words.every((word) => /[ً-ْ]/u.test(word)),
    'Keep spoken guidance vocalized',
  )
  assert.doesNotMatch(
    unmarked(text),
    /[a-zA-Z]|\p{N}|اقرأ الآية|أخطأت|نبر|الآية|الأولى|تاني|شوية|خلينا|ممكن|مش |اتغير/u,
  )
  const voice = cueSession(text)
  assert.equal(voice.audio.output.voice, 'nader')
  assert.ok(voice.input[0].content[0].text.endsWith(JSON.stringify(text)))
}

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

const retry = {
  ...live,
  attempts: [
    { id: 'prior', from: 1, status: 'ended', cueSeq: 1 },
    { id: live.attemptId, from: 1, status: 'streaming' },
  ],
  disputes: [],
}

function retryPhrases(event: AssessmentEvent) {
  const first = arabicCue(live, [event])!
  const repeated = arabicCue(retry, [
    { ...event, attemptId: 'prior', seq: 1 },
    { ...event, seq: 3 },
  ])!
  assert.equal(first.phrases.length, 1)
  assert.equal(repeated.phrases.length, 2)
  assert.equal(first.phrases[0], repeated.phrases[0])
  assert.equal(first.text, repeated.text)
  assert.equal(first.detail, repeated.detail)
  assert.ok(cueSession(repeated.phrases.join(' ')).input.length)
  for (const [index, phrase] of repeated.phrases.entries()) {
    const words = phrase.split(' ')
    assert.ok(words.length >= 2 && words.length <= (index === 0 ? 3 : 8), phrase)
    assert.ok(
      words.every((word) => /[ً-ْ]/u.test(word)),
      phrase,
    )
    assert.match(phrase, /^[ء-يً-ْ ،]+\.$/u)
    assert.doesNotMatch(unmarked(phrase), /أخطأت|سمعت|نبر|صراط|غير|الذين/)
  }
  return repeated.phrases
}

test('an ordinary Nabr review stays tentative in live mode and is silent in every other mode', () => {
  const evidence = new CorrectionPolicy(live).submit(review, 1500)!
  assert.equal(evidence.decision, 'review')
  const original = structuredClone(evidence)
  for (const language of ['ar', 'ar-EG', 'en'] as const) {
    const cue = arabicCue({ ...live, language }, [evidence])!
    assert.equal(cue.seq, review.seq)
    assert.deepEqual(cue.location, review.location)
    checkFormalCue(cue.text)
    const plain = unmarked(cue.text)
    assert.match(plain, /مد الألف ومد الياء/)
    assert.doesNotMatch(plain, /الآية|الكلمة|نبر|ناقص|قصير|طويل|خطأ|ست|حركات|أخطأت|قصرت/)
    assert.ok(!cue.text.includes(getWords(1, 7)[8]))
    assert.deepEqual(cue.phrases, ['رَاجِعِ الْمَدَّيْنِ.'])
  }
  assert.deepEqual(evidence, original)
  for (const mode of ['exam', 'ayah', 'learn'] as const)
    assert.equal(arabicCue({ ...live, mode }, [evidence]), undefined)
})

test('all v2 Tajweed, letter and word findings use concise, vocalized formal Arabic without raw provider fields', () => {
  const cases: Record<string, string[]> = {
    madd: ['madd_extra', 'madd_missed_02', 'madd_12_02', 'madd_missed_12', 'madd_02_12'],
    ghunnah: ['ghunna_extra', 'ghunna_missed'],
    qalqalah: ['qalqala_extra', 'qalqala_missed'],
    'heavy-light': ['tafkhem_extra', 'tafkhem_missed'],
    ikhfa: ['ikhfa_extra', 'ikhfa_missed'],
    idgham: ['idgham_missed'],
    iqlab: ['iqlab_missed'],
    shaddah: ['tadeef_extra', 'tadeef_missed'],
    'letter-or-vowel': ['letters_mismatch', 'letters_extra', 'letters_missed'],
    omission: ['omission'],
    substitution: ['substitution'],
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
      checkFormalCue(cue.text)
      retryPhrases(observation)
      assert.notEqual(cue.text, 'لِنُرَاجِعْ هَذِهِ الْكَلِمَةَ مَعًا. أَعِدْهَا عَلَى مَهْلٍ.', code)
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
  checkFormalCue(cue.text)
  assert.match(unmarked(cue.text), /النون المشددة/)
  const longer = arabicCue(session, [
    { ...review, location: cue.location, rule: 'ghunnah', evidence: { code: 'ghunna_extra' } },
  ])!
  checkFormalCue(longer.text)
  assert.match(unmarked(longer.text), /غنة النون طالت/)
  assert.ok(!longer.text.includes(getWords(108, 1)[0]))
  assert.ok(!cue.text.includes(getWords(108, 1)[0]))
})

test('no cue for stale identities, unverified sites, approved alternatives or unsupported decisions', () => {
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
    { evidence: { code: 'madd_extra', site: 'doubled-nun' } },
    { evidence: { code: 'madd_extra', quality: 'poor' } },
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

test('the earliest location wins across delayed reports and duplicate signals keep their original seq', () => {
  const duplicate = { ...review, seq: 4, timeMs: 3000 }
  const second = { ...review, seq: 2, location: { surah: 1, ayah: 6, word: 1 } }
  assert.equal(arabicCue(live, [review, duplicate])?.seq, review.seq)
  assert.equal(arabicCue(live, [review, second, duplicate])?.seq, second.seq)
  const later = { ...review, seq: 3, location: { surah: 1, ayah: 7, word: 1 } }
  assert.equal(arabicCue(live, [review, second, later])?.seq, second.seq)
  const earlierWord = { ...review, seq: 4, location: { surah: 1, ayah: 6, word: 1 } }
  const sameAyah = { ...second, location: { surah: 1, ayah: 6, word: 2 } }
  assert.equal(arabicCue(live, [sameAyah, later, earlierWord])?.seq, earlierWord.seq)
  assert.equal(arabicCue(live, [sameAyah, later])?.seq, sameAyah.seq)
  assert.equal(arabicCue(live, [second, review])?.seq, second.seq)
  assert.equal(
    arabicCue(live, [review, { ...review, seq: 3, observation: 'unassessed' }, duplicate]),
    undefined,
  )
})

test('an unknown or mismatched finding gives a neutral retry with no inferred rule or upstream text', () => {
  for (const patch of [
    { rule: 'unknown', evidence: { code: 'raw_provider_tip' } },
    { rule: 'unknown', evidence: { code: 'madd_extra' } },
    { rule: 'ghunnah', evidence: { code: 'madd_extra' } },
    { rule: undefined, evidence: { code: 'unknown' } },
  ]) {
    const cue = arabicCue(live, [{ ...review, ...patch }])!
    checkFormalCue(cue.text)
    assert.equal(cue.text, 'لِنُرَاجِعْ هَذِهِ الْكَلِمَةَ مَعًا. أَعِدْهَا عَلَى مَهْلٍ.')
    assert.deepEqual(cue.phrases, ['أَعِدِ الْكَلِمَةَ.'])
    assert.deepEqual(cue.location, review.location)
  }
})

test('a specific Tajweed alert outranks a general letter issue only on the same word', () => {
  const letter = { ...review, rule: 'letter-or-vowel', evidence: { code: 'letters_mismatch' } }
  const emphasis = { ...review, seq: 2, rule: 'shaddah', evidence: { code: 'tadeef_missed' } }
  const madd = { ...review, seq: 3 }
  const lateLetter = { ...letter, seq: 4, evidence: { code: 'letters_extra' } }
  assert.equal(arabicCue(live, [letter, emphasis])?.seq, emphasis.seq)
  assert.equal(arabicCue(live, [letter, emphasis, madd, lateLetter])?.seq, madd.seq)
  assert.equal(arabicCue(live, [madd, lateLetter])?.seq, madd.seq)
  const earlier = { ...letter, location: { surah: 1, ayah: 7, word: 8 } }
  assert.equal(arabicCue(live, [earlier, madd])?.seq, earlier.seq)
  const resolved: AssessmentEvent = { ...madd, seq: 5, observation: 'assessed', decision: 'report' }
  assert.equal(arabicCue(live, [letter, emphasis, madd, resolved])?.seq, emphasis.seq)
})

test('spoken guidance distinguishes added and missing sounds without inferring a specific letter', () => {
  const speak = (rule: string, code: string) =>
    unmarked(
      arabicCue(live, [
        {
          ...review,
          rule,
          phoneme: 255,
          location: { surah: 1, ayah: 2, word: 4 },
          evidence: { code },
        },
      ])!.text,
    )
  assert.match(speak('letter-or-vowel', 'letters_extra'), /صوتا زائدا/)
  assert.match(speak('letter-or-vowel', 'letters_missed'), /صوتا لم يظهر/)
  assert.match(speak('letter-or-vowel', 'letters_mismatch'), /حروف الكلمة وحركاتها/)
  assert.match(speak('shaddah', 'tadeef_extra'), /تخفيفه/)
  assert.match(speak('shaddah', 'tadeef_missed'), /المشدد/)
  assert.match(speak('heavy-light', 'tafkhem_extra'), /ترقق/)
  assert.match(speak('heavy-light', 'tafkhem_missed'), /تفخم/)
  assert.match(speak('madd', 'madd_missed_02'), /المد نقص/)
  assert.match(speak('madd', 'madd_12_02'), /المد طال/)
  assert.match(speak('omission', 'omission'), /تجاوزت كلمة/)
  assert.match(speak('substitution', 'substitution'), /كلمة حلت محل أخرى/)
})

const sirat: AssessmentEvent = {
  ...review,
  location: { surah: 1, ayah: 6, word: 2 },
  rule: 'letter-or-vowel',
  evidence: { code: 'letters_mismatch' },
}
test('a phoneme index alone never diagnoses a letter or vowel on 1:6:2', () => {
  const fallback = arabicCue(live, [sirat])!
  assert.match(fallback.detail!, /لم يتحدّد/)
  assert.match(unmarked(fallback.text), /اكسر الصاد المشددة وافتح الراء والطاء/)
  for (const phoneme of [undefined, 0, 1, 5, 9, 255]) {
    assert.deepEqual(arabicCue(live, [{ ...sirat, phoneme }]), fallback)
  }
  const other = arabicCue(live, [{ ...sirat, location: { ...sirat.location, ayah: 7, word: 1 } }])!
  assert.equal(other.detail, undefined)
  assert.notEqual(other.text, fallback.text)
  assert.equal(arabicCue({ ...live, mode: 'exam' }, [sirat]), undefined)
})
test('explicit sound contrasts are isolated to the correct location, word and active attempt', () => {
  const specific: AssessmentEvent = {
    ...sirat,
    seq: 2,
    evidence: { ...sirat.evidence, articulation: { target: 'sad-kasra', heard: 'fatha' } },
  }
  const cue = arabicCue(live, [sirat, specific])!
  assert.equal(cue.seq, 2)
  assert.match(cue.detail!, /فتحة بدلًا من كسرة الصاد/)
  assert.equal(cue.text, 'اِكْسِرِ الصَّادَ الْمُشَدَّدَةَ، وَلَا تَفْتَحْهَا.')
  assert.deepEqual(cue.phrases, ['اِكْسِرِ الصَّادَ.'])
  assert.ok(!JSON.stringify(cueSession(cue.text)).includes(getWords(1, 6)[1]))
  assert.equal(arabicCue(live, [specific, { ...specific, seq: 3 }])?.seq, 2)
  assert.equal(arabicCue(live, [specific, { ...specific, seq: 3, observation: 'dismissed' }]), undefined)
  assert.equal(arabicCue(live, [{ ...specific, attemptId: 'previous' }]), undefined)
  assert.equal(
    arabicCue(live, [{ ...specific, evidence: { ...specific.evidence, quality: 'poor' } }]),
    undefined,
  )
  assert.equal(
    arabicCue(live, [{ ...specific, location: { ...specific.location, word: 3 } }])?.detail,
    undefined,
  )
  const extra = arabicCue(live, [
    { ...specific, evidence: { ...specific.evidence, code: 'letters_extra' } },
  ])
  assert.match(extra!.detail!, /لم يتحدّد/)
})
test('teaching scripts name the expected consonant or vowel, with no phonetic claims at a full stop', () => {
  const cases: [NonNullable<AssessmentEvent['evidence']['articulation']>, RegExp][] = [
    [{ target: 'sad', heard: 'sin' }, /صاد مفخمة، لا سين/],
    [{ target: 'sad-kasra', heard: 'fatha' }, /اكسر الصاد المشددة، ولا تفتحها/],
    [{ target: 'sad-kasra', heard: 'damma' }, /اكسر الصاد المشددة، ولا تضمها/],
    [{ target: 'sad-kasra', heard: 'long-i' }, /اكسر الصاد دون مد/],
    [{ target: 'sad-kasra', heard: 'sukun' }, /اكسر الصاد المشددة، ولا تسكنها/],
    [{ target: 'ra', heard: 'kasra' }, /افتح الراء وفخمها/],
    [{ target: 'ra', heard: 'damma' }, /افتح الراء وفخمها/],
    [{ target: 'ra-alif', heard: 'fatha' }, /مد الألف بعد الراء حركتين/],
    [{ target: 'ra-alif', heard: 'long-i' }, /مد بعد الراء ألفا، لا ياء/],
    [{ target: 'ra-alif', heard: 'long-u' }, /مد بعد الراء ألفا، لا واوا/],
    [{ target: 'ta', heard: 'taa' }, /طاء مفخمة، لا تاء/],
    [{ target: 'ta-fatha', heard: 'kasra' }, /افتح الطاء ولا تكسرها/],
    [{ target: 'ta-fatha', heard: 'damma' }, /افتح الطاء ولا تضمها/],
    [{ target: 'ta-fatha', heard: 'long-a' }, /افتح الطاء دون مد/],
  ]
  for (const [articulation, pattern] of cases) {
    const event = { ...sirat, evidence: { ...sirat.evidence, articulation } }
    const cue = arabicCue(live, [event])!
    assert.match(unmarked(cue.text), pattern)
    const phrases = retryPhrases(event)
    assert.doesNotMatch(cue.text, /[a-z0-9]/i)
    assert.ok(cueSession(cue.text).input.length)
    if (['ta-fatha', 'ra-alif'].includes(articulation.target)) {
      assert.match(unmarked(phrases[0]), /^وصلا/)
      assert.doesNotMatch(unmarked(retryPhrases({ ...event, pause: 'stop' }).join(' ')), /الطاء|الألف/)
      assert.match(arabicCue(live, [{ ...event, pause: 'stop' }])!.detail!, /لم يتحدّد/)
    }
  }
  const shadda = arabicCue(live, [{ ...sirat, rule: 'shaddah', evidence: { code: 'tadeef_missed' } }])!
  assert.match(unmarked(shadda.text), /شدد الصاد مع الكسر/)
  assert.deepEqual(shadda.phrases, ['شَدِّدِ الصَّادَ.'])
})

test('a second phrase requires the very same active finding in an earlier completed attempt', () => {
  const now: AssessmentEvent = {
    ...sirat,
    seq: 3,
    evidence: { code: 'letters_mismatch', articulation: { target: 'sad-kasra', heard: 'damma' } },
  }
  const prior = { ...now, attemptId: 'prior', seq: 1 }
  const brief = ['اِكْسِرِ الصَّادَ.']
  assert.deepEqual(retryPhrases(now), [...brief, 'الصَّادُ الْمُشَدَّدَةُ مَكْسُورَةٌ، لَا مَضْمُومَةٌ.'])
  assert.deepEqual(arabicCue(retry, [now, { ...now, seq: 4 }])?.phrases, brief)
  const history = [prior, now]
  assert.deepEqual(arabicCue(live, history)?.phrases, brief)
  for (const patch of [
    { status: 'interrupted' },
    { status: 'streaming' },
    { id: 'unknown' },
    { from: 7 },
    { cueSeq: 2 },
  ]) {
    const attempts = [{ ...retry.attempts[0], ...patch }, retry.attempts[1]]
    assert.deepEqual(arabicCue({ ...retry, attempts }, history)?.phrases, brief)
  }
  assert.deepEqual(arabicCue({ ...retry, disputes: [{ seq: 1 }] }, history)?.phrases, brief)
  assert.equal(arabicCue({ ...retry, disputes: [{ seq: 3 }] }, history), undefined)
  const changed: Partial<AssessmentEvent>[] = [
    { sessionId: 'another' },
    { decision: 'report' },
    { seq: 4 },
    { phoneme: 2 },
    { pause: 'stop' },
    { provider: 'example' },
    { location: { ...prior.location, word: 1 } },
    { evidence: { ...prior.evidence, quality: 'poor' } },
    { evidence: { code: 'letters_mismatch', articulation: { target: 'sad-kasra', heard: 'fatha' } } },
    { evidence: { code: 'letters_mismatch' } },
    { evidence: { code: 'letters_extra' } },
  ]
  for (const patch of changed)
    assert.deepEqual(arabicCue(retry, [{ ...prior, ...patch }, now])?.phrases, brief)
  for (const observation of ['assessed', 'unassessed', 'reviewed', 'dismissed'] as const) {
    const withdrawal = { ...prior, seq: 2, observation }
    assert.deepEqual(arabicCue(retry, [prior, withdrawal, now])?.phrases, brief)
  }
  const restart: AssessmentEvent = {
    ...prior,
    seq: 2,
    reason: 'restart',
    observation: 'dismissed',
    location: { ...prior.location, word: 1 },
  }
  assert.deepEqual(arabicCue(retry, [prior, restart, now])?.phrases, brief)
})

test('Al-Fatihah 1:7 uses explicit rule evidence and never interprets a phoneme as a letter index', () => {
  const lam = { ...sirat, location: { surah: 1, ayah: 7, word: 2 } }
  const ghayn = { ...lam, location: { ...lam.location, word: 5 } }
  const doubled = { ...lam, rule: 'shaddah', evidence: { code: 'tadeef_missed' } }
  const heavy = { ...ghayn, rule: 'heavy-light', evidence: { code: 'tafkhem_missed' } }
  assert.equal(retryPhrases(doubled)[0], 'شَدِّدِ اللَّامَ.')
  assert.equal(retryPhrases(heavy)[0], 'فَخِّمِ الْغَيْنَ.')
  assert.doesNotMatch(retryPhrases({ ...doubled, location: ghayn.location })[0], /اللَّامَ/)
  assert.doesNotMatch(retryPhrases({ ...heavy, location: lam.location })[0], /الْغَيْنَ/)
  for (const event of [lam, ghayn]) {
    const [first, reminder] = retryPhrases(event)
    assert.equal(first, 'رَاجِعِ الْحُرُوفَ وَالْحَرَكَاتِ.')
    assert.match(unmarked(reminder), /^وصلا/)
    assert.doesNotMatch(unmarked(retryPhrases({ ...event, pause: 'stop' })[1]), /وصلا|الراء|النون/)
    for (const phoneme of [0, 1, 2, 5, 255])
      assert.deepEqual(arabicCue(live, [{ ...event, phoneme }])?.phrases, [first])
    const unrelated = {
      ...event,
      evidence: { ...event.evidence, articulation: { target: 'sad' as const } },
    }
    assert.deepEqual(arabicCue(live, [unrelated])?.phrases, [first])
  }
})
