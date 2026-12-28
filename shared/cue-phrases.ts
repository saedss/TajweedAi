import { getWords } from './content.ts'
import type { AssessmentEvent } from './events.ts'

// Each sentence must work independently. A learner can start repeating as
// soon as the first sentence ends, even if the explanation is still pending.
export type Script = readonly [first: string, explanation?: string]

const rules = new Map<string, Script>([
  ['ghunnah:ghunna_extra', ['تَجَنَّبِ الْغُنَّةَ الزَّائِدَةَ.', 'أَعِدِ الْحَرْفَ دُونَ إِطَالَةٍ.']],
  ['ghunnah:ghunna_missed', ['بَيِّنِ الْغُنَّةَ.', 'صَوْتُ الْغُنَّةِ يَخْرُجُ مِنَ الْخَيْشُومِ.']],
  ['qalqalah:qalqala_extra', ['تَجَنَّبِ الْقَلْقَلَةَ الزَّائِدَةَ.', 'أَعِدِ الْحَرْفَ بِرِفْقٍ.']],
  ['qalqalah:qalqala_missed', ['بَيِّنِ الْقَلْقَلَةَ.', 'لَا تُضِفْ حَرَكَةً إِلَى الْحَرْفِ.']],
  ['iqlab:iqlab_missed', ['رَاجِعِ الْإِقْلَابَ.', 'أَخْفِ الْمِيمَ مَعَ الْغُنَّةِ قَبْلَ الْبَاءِ.']],
  ['idgham:idgham_missed', ['رَاجِعِ الْإِدْغَامَ.', 'أَعِدْ وَصْلَ الْحَرْفَيْنِ بِرِفْقٍ.']],
  ['ikhfa:ikhfa_extra', ['رَاجِعْ مَوْضِعَ الْإِخْفَاءِ.', 'اِنْتَبِهْ لِلْحَرْفِ التَّالِي.']],
  ['ikhfa:ikhfa_missed', ['رَاجِعِ الْإِخْفَاءَ.', 'حَافِظْ عَلَى الْغُنَّةِ عِنْدَ الْإِخْفَاءِ.']],
  ['heavy-light:tafkhem_extra', ['رَقِّقِ الْحَرْفَ.', 'أَعِدْهُ دُونَ تَفْخِيمٍ.']],
  ['heavy-light:tafkhem_missed', ['فَخِّمِ الْحَرْفَ.', 'أَعْطِهِ حَقَّهُ دُونَ مُبَالَغَةٍ.']],
  ['madd:madd_extra', ['تَجَنَّبِ الْمَدَّ الزَّائِدَ.', 'أَعِدِ الْحَرَكَةَ دُونَ إِطَالَةٍ.']],
  ['madd:madd_missed_02', ['أَتِمَّ الْمَدَّ.', 'رَاجِعْ مَدَّ الْحَرَكَتَيْنِ.']],
  ['madd:madd_12_02', ['قَصِّرِ الْمَدَّ.', 'رَاجِعْ مَدَّ الْحَرَكَتَيْنِ.']],
  ['madd:madd_missed_12', ['أَتِمَّ الْمَدَّ.', 'أَعْطِ حَرْفَ الْمَدِّ زَمَنَهُ.']],
  ['madd:madd_02_12', ['زِدْ زَمَنَ الْمَدِّ.', 'تَأَنَّ عِنْدَ حَرْفِ الْمَدِّ.']],
  ['shaddah:tadeef_extra', ['خَفِّفِ الْحَرْفَ.', 'أَعِدْهُ دُونَ تَشْدِيدٍ.']],
  ['shaddah:tadeef_missed', ['بَيِّنِ الشَّدَّةَ.', 'الْحَرْفُ الْمُشَدَّدُ حَرْفَانِ، أَوَّلُهُمَا سَاكِنٌ.']],
  ['letter-or-vowel:letters_mismatch', ['رَاجِعِ الْحُرُوفَ وَالْحَرَكَاتِ.', 'أَعِدِ الْكَلِمَةَ عَلَى مَهْلٍ.']],
  ['letter-or-vowel:letters_extra', ['تَجَنَّبِ الصَّوْتَ الزَّائِدَ.', 'أَعِدِ الْكَلِمَةَ عَلَى مَهْلٍ.']],
  ['letter-or-vowel:letters_missed', ['بَيِّنِ الْحُرُوفَ.', 'أَعْطِ كُلَّ حَرْفٍ حَقَّهُ.']],
  ['omission:omission', ['عُدْ لِلْكَلِمَةِ.', 'رَاجِعْ تَرْتِيبَ الْكَلِمَاتِ.']],
  ['substitution:substitution', ['رَاجِعِ الْكَلِمَةَ.', 'تَأَكَّدْ مِنَ اللَّفْظِ الْمَكْتُوبِ.']],
])

export function cueScript(event: AssessmentEvent): Script {
  const { surah, ayah, word } = event.location
  const key = event.rule + ':' + event.evidence.code
  const ordinary = rules.get(key)
  if (!ordinary) return ['أَعِدِ الْكَلِمَةَ.']
  if (surah === 1 && ayah === 7 && word === 9 && event.rule === 'madd')
    return ['رَاجِعِ الْمَدَّيْنِ.', 'مَيِّزْ بَيْنَ مَدِّ الْأَلِفِ وَمَدِّ الْيَاءِ.']
  if (event.version !== 'v2' || event.evidence.site || surah !== 1) return ordinary
  if (ayah === 6 && word === 2) {
    if (key === 'letter-or-vowel:letters_mismatch' && event.pause !== 'stop')
      return [ordinary[0], 'وَصْلًا، اِكْسِرِ الصَّادَ وَافْتَحِ الرَّاءَ وَالطَّاءَ.']
  }
  if (ayah !== 7) return ordinary
  // Only one doubled consonant in 1:7:2 and one required heavy consonant
  // in 1:7:5. A generic mismatch gets a reminder for the entire joined word.
  const token = getWords(1, 7)[word - 1]
  if (word === 2 && token === 'ٱلَّذِينَ') {
    if (key === 'shaddah:tadeef_missed') return ['شَدِّدِ اللَّامَ.', 'اللَّامُ هُنَا مُشَدَّدَةٌ وَمَفْتُوحَةٌ.']
    if (key === 'letter-or-vowel:letters_mismatch' && event.pause !== 'stop')
      return [ordinary[0], 'وَصْلًا، شَدِّدِ اللَّامَ وَاكْسِرِ الذَّالَ وَافْتَحِ النُّونَ.']
  }
  if (word === 5 && token === 'غَيْرِ') {
    if (key === 'heavy-light:tafkhem_missed') return ['فَخِّمِ الْغَيْنَ.', 'الْغَيْنُ مُفَخَّمَةٌ دَائِمًا.']
    if (key === 'letter-or-vowel:letters_mismatch' && event.pause !== 'stop')
      return [ordinary[0], 'وَصْلًا، اِفْتَحِ الْغَيْنَ وَسَكِّنِ الْيَاءَ وَاكْسِرِ الرَّاءَ.']
  }
  return ordinary
}
