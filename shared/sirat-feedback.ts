import type { Script } from './cue-phrases.ts'
import type { AssessmentEvent, Articulation } from './events.ts'

type Feedback = {
  text: string
  detail: string
  specific: boolean
  script?: Script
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

// The full contrast stays on screen. Only a checked target can select
// a shorter spoken prompt. Never derive one from the raw phoneme index.
const sirat: Record<Articulation['target'], Script> = {
  sad: ['فَخِّمِ الصَّادَ.', 'الصَّادُ مُفَخَّمَةٌ مَعَ الْكَسْرِ.'],
  'sad-kasra': ['اِكْسِرِ الصَّادَ.', 'الصَّادُ مُشَدَّدَةٌ وَكَسْرَتُهَا قَصِيرَةٌ.'],
  'sad-shadda': ['شَدِّدِ الصَّادَ.', 'الصَّادُ هُنَا مُشَدَّدَةٌ وَمَكْسُورَةٌ.'],
  ra: ['اِفْتَحِ الرَّاءَ.', 'الرَّاءُ مَفْتُوحَةٌ، فَفَخِّمْهَا.'],
  'ra-alif': ['وَصْلًا، مُدَّ الْأَلِفَ.', 'عِنْدَ الْوَصْلِ، مِقْدَارُ الْمَدِّ حَرَكَتَانِ.'],
  ta: ['فَخِّمِ الطَّاءَ.', 'الطَّاءُ مُفَخَّمَةٌ وَصْلًا وَوَقْفًا.'],
  'ta-fatha': ['وَصْلًا، اِفْتَحِ الطَّاءَ.', 'الْفَتْحَةُ قَصِيرَةٌ عِنْدَ الْوَصْلِ.'],
}

const contrasts = new Map<string, [caption: string, explanation?: string]>([
  ['sad:sin', ['صَادٌ مُفَخَّمَةٌ، لَا سِينٌ.', 'الصَّادُ مُفَخَّمَةٌ، فَلَا تَجْعَلْهَا سِينًا.']],
  ['ta:taa', ['طَاءٌ مُفَخَّمَةٌ، لَا تَاءٌ.', 'الطَّاءُ مُفَخَّمَةٌ، فَلَا تَجْعَلْهَا تَاءً.']],
  ['sad-kasra:fatha', ['اِكْسِرِ الصَّادَ الْمُشَدَّدَةَ، وَلَا تَفْتَحْهَا.', 'الصَّادُ الْمُشَدَّدَةُ مَكْسُورَةٌ، لَا مَفْتُوحَةٌ.']],
  ['sad-kasra:damma', ['اِكْسِرِ الصَّادَ الْمُشَدَّدَةَ، وَلَا تَضُمَّهَا.', 'الصَّادُ الْمُشَدَّدَةُ مَكْسُورَةٌ، لَا مَضْمُومَةٌ.']],
  ['sad-kasra:long-i', ['اِكْسِرِ الصَّادَ دُونَ مَدٍّ.', 'الْكَسْرَةُ قَصِيرَةٌ، فَلَا تَمُدَّهَا.']],
  ['sad-kasra:sukun', ['اِكْسِرِ الصَّادَ الْمُشَدَّدَةَ، وَلَا تُسَكِّنْهَا.', 'الصَّادُ الْمُشَدَّدَةُ مَكْسُورَةٌ، فَلَا تُسَكِّنْهَا.']],
  ['ra:kasra', ['اِفْتَحِ الرَّاءَ وَفَخِّمْهَا، وَلَا تَكْسِرْهَا.', 'الرَّاءُ مَفْتُوحَةٌ، لَا مَكْسُورَةٌ.']],
  ['ra:damma', ['اِفْتَحِ الرَّاءَ وَفَخِّمْهَا، وَلَا تَضُمَّهَا.', 'الرَّاءُ مَفْتُوحَةٌ، لَا مَضْمُومَةٌ.']],
  ['ra-alif:fatha', [guidance['ra-alif']]],
  ['ra-alif:long-i', ['مُدَّ بَعْدَ الرَّاءِ أَلِفًا، لَا يَاءً.', 'بَعْدَ الرَّاءِ أَلِفٌ، لَا يَاءٌ.']],
  ['ra-alif:long-u', ['مُدَّ بَعْدَ الرَّاءِ أَلِفًا، لَا وَاوًا.', 'بَعْدَ الرَّاءِ أَلِفٌ، لَا وَاوٌ.']],
  ['ta-fatha:kasra', ['وَصْلًا، اِفْتَحِ الطَّاءَ وَلَا تَكْسِرْهَا.', 'الطَّاءُ مَفْتُوحَةٌ وَصْلًا، لَا مَكْسُورَةٌ.']],
  ['ta-fatha:damma', ['وَصْلًا، اِفْتَحِ الطَّاءَ وَلَا تَضُمَّهَا.', 'الطَّاءُ مَفْتُوحَةٌ وَصْلًا، لَا مَضْمُومَةٌ.']],
  ['ta-fatha:long-a', ['وَصْلًا، اِفْتَحِ الطَّاءَ دُونَ مَدٍّ.']],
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
      script: sirat['sad-shadda'],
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
    const contrast = heard ? contrasts.get(target + ':' + heard) : undefined
    const text = heard ? contrast?.[0] : guidance[target]
    if (text && !(stopSensitive && e.pause === 'stop')) {
      return {
        text,
        detail: heard
          ? 'يُحتمل أن نَبْر سمع ' + heardName[heard] + ' بدلًا من ' + expected[target] + '.'
          : 'موضع المراجعة المحتمل هو ' + expected[target] + '.',
        specific: true,
        script: [sirat[target][0], contrast?.[1] ?? sirat[target][1]],
      }
    }
  }
  return {
    specific: false,
    detail: 'لم يتحدّد الصوت بدقّة. عند الوصل، مدّ الألف بعد الراء حركتين.',
    text: 'وَصْلًا، اِكْسِرِ الصَّادَ الْمُشَدَّدَةَ وَافْتَحِ الرَّاءَ وَالطَّاءَ.',
  }
}
