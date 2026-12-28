import type { AssessmentEvent, Articulation } from './events.ts'

type Feedback = {
  text: string
  detail: string
  specific: boolean
}

// Only the presentation of an existing Nabr finding changes. No phoneme-to-
// character arithmetic or generated text, and no change to the reading page.
const guidance: Record<Articulation['target'], string> = {
  sad: 'فَخِّمِ الصَّادَ مَعَ الْكَسْرِ.',
  'sad-kasra': 'اِكْسِرِ الصَّادَ الْمُشَدَّدَةَ كَسْرَةً قَصِيرَةً.',
  'sad-shadda': 'شَدِّدِ الصَّادَ مَعَ الْكَسْرِ.',
  ra: 'اِفْتَحِ الرَّاءَ وَفَخِّمْهَا.',
  'ra-alif': 'وَصْلًا، مُدَّ الْأَلِفَ بَعْدَ الرَّاءِ حَرَكَتَيْنِ.',
  ta: 'فَخِّمِ الطَّاءَ وَافْتَحْهَا وَصْلًا.',
  'ta-fatha': 'عِنْدَ الْوَصْلِ، اِفْتَحِ الطَّاءَ فَتْحَةً قَصِيرَةً.',
}
const expected: Record<Articulation['target'], string> = {
  sad: 'الصاد',
  'sad-kasra': 'كسرة الصاد',
  'sad-shadda': 'شدّة الصاد',
  ra: 'فتحة الراء',
  'ra-alif': 'الألف بعد الراء',
  ta: 'الطاء',
  'ta-fatha': 'فتحة الطاء عند الوصل',
}
const heardName: Record<NonNullable<Articulation['heard']>, string> = {
  sin: 'سين',
  taa: 'تاء',
  fatha: 'فتحة',
  kasra: 'كسرة',
  damma: 'ضمة',
  'long-a': 'ألف مدّية',
  'long-i': 'ياء مدّية',
  'long-u': 'واو مدّية',
  sukun: 'سكون',
  undoubled: 'تخفيف الصاد',
}

// Use the same short, vowelled script on screen and in the tutor request.
// A contrast is spoken only when the report explicitly supports both sides.
const contrasts = new Map<string, string>([
  ['sad:sin', 'صَادٌ مُفَخَّمَةٌ، لَا سِينٌ.'],
  ['ta:taa', 'طَاءٌ مُفَخَّمَةٌ، لَا تَاءٌ.'],
  ['sad-kasra:fatha', 'اِكْسِرِ الصَّادَ الْمُشَدَّدَةَ، وَلَا تَفْتَحْهَا.'],
  ['sad-kasra:damma', 'اِكْسِرِ الصَّادَ الْمُشَدَّدَةَ، وَلَا تَضُمَّهَا.'],
  ['sad-kasra:long-i', 'اِكْسِرِ الصَّادَ دُونَ مَدٍّ.'],
  ['sad-kasra:sukun', 'اِكْسِرِ الصَّادَ الْمُشَدَّدَةَ، وَلَا تُسَكِّنْهَا.'],
  ['ra:kasra', 'اِفْتَحِ الرَّاءَ وَفَخِّمْهَا، وَلَا تَكْسِرْهَا.'],
  ['ra:damma', 'اِفْتَحِ الرَّاءَ وَفَخِّمْهَا، وَلَا تَضُمَّهَا.'],
  ['ra-alif:fatha', guidance['ra-alif']],
  ['ra-alif:long-i', 'مُدَّ بَعْدَ الرَّاءِ أَلِفًا، لَا يَاءً.'],
  ['ra-alif:long-u', 'مُدَّ بَعْدَ الرَّاءِ أَلِفًا، لَا وَاوًا.'],
  ['ta-fatha:kasra', 'وَصْلًا، اِفْتَحِ الطَّاءَ وَلَا تَكْسِرْهَا.'],
  ['ta-fatha:damma', 'وَصْلًا، اِفْتَحِ الطَّاءَ وَلَا تَضُمَّهَا.'],
  ['ta-fatha:long-a', 'وَصْلًا، اِفْتَحِ الطَّاءَ دُونَ مَدٍّ.'],
])

export function siratFeedback(e: AssessmentEvent): Feedback | undefined {
  const { surah, ayah, word } = e.location
  if (
    surah !== 1 ||
    ayah !== 6 ||
    word !== 2 ||
    e.evidence.site ||
    e.version !== 'v2' ||
    e.provider !== 'nabr' ||
    e.observation !== 'finding' ||
    e.evidence.quality === 'poor'
  )
    return
  const { code, articulation } = e.evidence
  if (e.rule === 'shaddah' && code === 'tadeef_missed') {
    // Only one doubled consonant in the verified word.
    return {
      text: guidance['sad-shadda'],
      detail: 'يُحتمل أن تكون الصاد مخفّفة بدلًا من مشدّدة.',
      specific: true,
    }
  }
  if (
    e.rule !== 'letter-or-vowel' ||
    !['letters_mismatch', 'letters_missed', 'letters_extra'].includes(code)
  )
    return
  if (code === 'letters_mismatch' && articulation && articulation.target !== 'sad-shadda') {
    const { target, heard } = articulation
    const stopSensitive = target === 'ta-fatha' || target === 'ra-alif'
    const text = heard ? contrasts.get(target + ':' + heard) : guidance[target]
    if (text && !(stopSensitive && e.pause === 'stop')) {
      return {
        text,
        detail: heard
          ? 'يُحتمل أن نَبْر سمع ' + heardName[heard] + ' بدلًا من ' + expected[target] + '.'
          : 'موضع المراجعة المحتمل هو ' + expected[target] + '.',
        specific: true,
      }
    }
  }
  return {
    specific: false,
    detail: 'لم يتحدّد الصوت بدقّة. عند الوصل، مدّ الألف بعد الراء حركتين.',
    text: 'وَصْلًا، اِكْسِرِ الصَّادَ الْمُشَدَّدَةَ وَافْتَحِ الرَّاءَ وَالطَّاءَ.',
  }
}
