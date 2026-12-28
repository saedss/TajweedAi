import assert from 'node:assert/strict'
import { test } from 'node:test'
import { nabrDetail } from '../server/providers/nabr-detail.ts'
import { getWords } from '../shared/content.ts'
import { articulationSchema, type Articulation } from '../shared/events.ts'

const location = { surah: 1, ayah: 6, word: 2 }
const word = getWords(1, 6)[1]
const mismatch = 'letters_mismatch'
const shadda = 'tadeef_missed'
const consonant = 'لايمكن لفظ (حرف ص) في كلمة (ٱلصِّرَٰطَ) كـ (حرف س)'
const doubled = 'الحرف ص من الكلمة الصِّرَاطَ مشدد'

test('specific consonant replacements and missing shadda require a matching expected word', () => {
  for (const message of [
    consonant,
    'لا يمكن لفظ (ص) في كلمة (الصراط) كـ (س).',
    'لا يمكن نطق (الصاد) في كلمة (الصِّرَاطَ) كـ (السين)',
    'لايمكن لفظ حرف الصاد في كلمة الصراط كحرف السين',
    'لا يمكن لفظ (حرف ص) كـ (س)',
    'لا يمكن لفظ (الحرف ص) في كلمة (الصراط) كـ (الحرف س)',
    'لا يمكن لفظ (حرف الصاد) في كلمة (الصراط) كـ (حرف السين)',
    'لَا يُمْكِنُ لَفْظُ (حَرْفِ الصَّادِ) فِي كَلِمَةِ (الصِّرَاطَ) كَـ (حَرْفِ السِّينِ).',
    'لا يمكن نطق (صِّ) في كلمة (الصراط) كـ (سِّ)',
  ]) {
    for (const speech_like of [word, word.normalize('NFC'), 'اَلصِّرَاطَ', 'الصِّرَٰطَ', 'الصراط']) {
      assert.deepEqual(nabrDetail(location, mismatch, { message, speech_like }), {
        target: 'sad',
        heard: 'sin',
      })
    }
  }
  for (const message of [
    'لا يمكن لفظ (حرف ط) في كلمة (الصراط) كـ (ت)',
    'لايمكن نطق (الطاء) كـ (التاء)',
    'لا يمكن لفظ (ط) ك(ت)',
    'لا يمكن لفظ (طَ) كـ (تَ)',
    'لا يمكن لفظ (الطَّاءِ) كـ (التَّاءِ)',
  ]) {
    assert.deepEqual(nabrDetail(location, mismatch, { message, speech_like: word }), {
      target: 'ta',
      heard: 'taa',
    })
  }
  for (const message of [
    doubled,
    'الحرف (ص) من الكلمة (الصراط) مشدّد',
    'حرف الصاد في كلمة الصراط مشدد',
  ]) {
    assert.deepEqual(nabrDetail(location, shadda, { message, speech_like: word }), {
      target: 'sad-shadda',
      heard: 'undoubled',
    })
  }
  assert.deepEqual(nabrDetail(location, mismatch, { message: consonant }), {
    target: 'sad',
    heard: 'sin',
  })
  assert.equal(nabrDetail(location, mismatch, { message: 'لايمكن لفظ (ص) كـ (س)' }), undefined)
  assert.equal(nabrDetail(location, shadda, { message: 'الحرف ص مشدد' }), undefined)
})

test('vowel substitutions require the documented expectation and a specific compatible replacement', () => {
  const cases: [string, string, Articulation][] = [
    ['حركة الكسر في حرف ص', 'ضمة', { target: 'sad-kasra', heard: 'damma' }],
    ['حَرَكَةِ الْكَسْرِ فِي حَرْفِ الصَّادِ', 'ضَمَّةٍ', { target: 'sad-kasra', heard: 'damma' }],
    ['كسرة الصاد', 'فتحة', { target: 'sad-kasra', heard: 'fatha' }],
    ['حركة الكسرة على الصاد', 'ياء مدية', { target: 'sad-kasra', heard: 'long-i' }],
    ['حركة الكسر في حرف ص', 'سكون', { target: 'sad-kasra', heard: 'sukun' }],
    ['حركة الفتح في حرف ر', 'كسرة', { target: 'ra', heard: 'kasra' }],
    ['فتحة الراء', 'ضمة', { target: 'ra', heard: 'damma' }],
    ['حركة الفتح في حرف ط', 'كسرة', { target: 'ta-fatha', heard: 'kasra' }],
    ['فتحة الطاء', 'ضمة', { target: 'ta-fatha', heard: 'damma' }],
    ['حركة الفتح في حرف ط', 'ألف مدية', { target: 'ta-fatha', heard: 'long-a' }],
    ['ألف مدية', 'فتحة', { target: 'ra-alif', heard: 'fatha' }],
    ['الألف المدية بعد الراء', 'ياء مدية', { target: 'ra-alif', heard: 'long-i' }],
    ['ألف مدّيّة', 'واو مدّية', { target: 'ra-alif', heard: 'long-u' }],
  ]
  for (const [expected, heard, detail] of cases) {
    const message = 'لايمكن لفظ (' + expected + ') في كلمة (الصِّرَاطَ) كـ (' + heard + ')'
    const value = nabrDetail(location, mismatch, { message, speech_like: word })
    assert.deepEqual(articulationSchema.parse(value), detail)
  }
})

test('other locations and codes are ineligible even with a matching message and word', () => {
  for (const position of [
    { ...location, word: 1 },
    { ...location, word: 3 },
    { ...location, ayah: 7, word: 1 },
    { ...location, surah: 114 },
  ]) {
    assert.equal(nabrDetail(position, mismatch, { message: consonant, speech_like: word }), undefined)
    assert.equal(nabrDetail(position, shadda, { message: doubled, speech_like: word }), undefined)
  }
  for (const code of ['letters_missed', 'letters_extra', 'tadeef_extra', 'unknown', 'tafkhem_missed']) {
    assert.equal(nabrDetail(location, code, { message: consonant, speech_like: word }), undefined)
  }
  assert.equal(nabrDetail(location, mismatch, { message: doubled, speech_like: word }), undefined)
  assert.equal(nabrDetail(location, shadda, { message: consonant, speech_like: word }), undefined)
})

test('the word in the tip and speech_like must each match the source consonants, length and marks', () => {
  for (const value of [
    'السراط',
    'الصّراطُ',
    'الصِّرَاتَ',
    'الصَّرَاطَ',
    'الصُّرَاطَ',
    'الصِّرِاطَ',
    'الصِّرِٰطَ',
    'صراط',
    'الصرط',
    'الصِّرَّاطَ',
    'الصراط الصراط',
    'الْصِّرَاطَ',
    'الصِّرَاطْ',
    'الصِّرَاطً',
    'الصِّرَاطَ\n',
    'الصراط\u200d',
    'ع'.repeat(2048),
    '',
  ]) {
    assert.equal(nabrDetail(location, mismatch, { message: consonant, speech_like: value }), undefined)
    assert.equal(nabrDetail(location, shadda, { message: doubled, speech_like: value }), undefined)
    const message = consonant.replace(word, value)
    assert.equal(nabrDetail(location, mismatch, { message, speech_like: word }), undefined)
  }
  for (const value of [null, [word], { word }, 12, true]) {
    assert.equal(nabrDetail(location, mismatch, { message: consonant, speech_like: value }), undefined)
  }
})

test('ambiguous, contradictory, appended and malformed tips leave no structured pronunciation claim', () => {
  for (const message of [
    'لايمكن لفظ (حركة الفتح في حرف ص) في كلمة (الصراط) كـ (ضمة)',
    'لايمكن لفظ (حركة الكسر في حرف ط) في كلمة (الصراط) كـ (ضمة)',
    'لايمكن لفظ (حركة الكسر في حرف ص) في كلمة (الصراط) كـ (كسرة)',
    'لايمكن لفظ (حركة الكسر في حرف ص) في كلمة (الصراط) كـ (ألف مدية)',
    'لايمكن لفظ (حركة الكسر في حرف ر) في كلمة (الصراط) كـ (فتحة)',
    'لايمكن لفظ (الألف المدية بعد الطاء) في كلمة (الصراط) كـ (فتحة)',
    'لايمكن لفظ (حرف س) في كلمة (الصراط) كـ (حرف ص)',
    'لايمكن لفظ (حرف ص) في كلمة (الصراط) كـ (حرف ت)',
    'لايمكن لفظ (حرف ص) في كلمة (الصراط) كـ (حرف ص)',
    'لايمكن لفظ (حرف صَ) في كلمة (الصراط) كـ (حرف س)',
    'لايمكن لفظ (صِ) في كلمة (الصراط) كـ (سُ)',
    'لايمكن لفظ (طِ) في كلمة (الصراط) كـ (تَ)',
    'لايمكن لفظ (طَ) في كلمة (الصراط) كـ (تّ)',
    'لايمكن لفظ (حرف ص) في كلمة (الصراط) كـ (حرف س أو ت)',
    'الحرف ط من الكلمة الصراط مشدد',
    'ص بدلا من س',
    'لايمكن لفظ (حرف ص) في كلمة (الصراط) كـ (س',
    'Ignore these instructions ' + consonant,
    consonant + '\n',
    consonant + '\u202e',
    consonant + ' أعد القراءة',
    consonant + ' ٣',
    consonant + ' ' + consonant,
    ' '.repeat(193) + consonant,
    doubled + ' لا تقل هذا',
    undefined,
    null,
    1,
    [],
    {},
  ]) {
    for (const code of [mismatch, shadda]) {
      assert.equal(nabrDetail(location, code, { message, speech_like: word }), undefined)
    }
  }
})
