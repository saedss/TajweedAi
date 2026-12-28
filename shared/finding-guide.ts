import { getWords } from './content.ts'
import { cueScript } from './cue-phrases.ts'
import type { AssessmentEvent } from './events.ts'
import { interpretMadd } from './policy.ts'
import { siratFeedback } from './sirat-feedback.ts'

type Guide = { category: string; guidance: string; detail?: string }

// Exact rule/code pairs only. Never forward provider prose or a transcript.
const categories = new Map([
  ['substitution:substitution', 'احتمال استبدال كلمة'],
  ['omission:omission', 'احتمال تجاوز كلمة'],
  ['letter-or-vowel:letters_mismatch', 'اختلاف محتمل في حرف أو حركة'],
  ['letter-or-vowel:letters_missed', 'احتمال نقص صوت'],
  ['letter-or-vowel:letters_extra', 'احتمال زيادة صوت'],
  ['shaddah:tadeef_missed', 'احتمال تخفيف حرف مشدّد'],
  ['shaddah:tadeef_extra', 'احتمال تشديد حرف مخفّف'],
  ['heavy-light:tafkhem_extra', 'احتمال تفخيم حرف مرقّق'],
  ['heavy-light:tafkhem_missed', 'احتمال ترقيق حرف مفخّم'],
  ['ghunnah:ghunna_extra', 'احتمال زيادة في الغنّة'],
  ['ghunnah:ghunna_missed', 'احتمال نقص في الغنّة'],
  ['qalqalah:qalqala_extra', 'احتمال زيادة في القلقلة'],
  ['qalqalah:qalqala_missed', 'احتمال نقص في القلقلة'],
  ['iqlab:iqlab_missed', 'احتمال ترك الإقلاب'],
  ['idgham:idgham_missed', 'احتمال ترك الإدغام'],
  ['ikhfa:ikhfa_extra', 'احتمال إخفاء زائد'],
  ['ikhfa:ikhfa_missed', 'احتمال ترك الإخفاء'],
  ['madd:madd_extra', 'احتمال مدّ زائد'],
  ['madd:madd_missed_02', 'احتمال نقص في المدّ'],
  ['madd:madd_12_02', 'احتمال إطالة المدّ'],
  ['madd:madd_missed_12', 'احتمال نقص في المدّ'],
  ['madd:madd_02_12', 'احتمال تقصير المدّ'],
])

// Printed Al-Fatihah tokens are exact lookup keys only. Never send the
// keys to speech. Each value is a reminder about the visible marks, not
// an inference about what the reader said. The second part requires wasl.
const marks = new Map<string, [core: string, joined?: string]>([
  ['بِسْمِ', ['اِكْسِرِ الْبَاءَ، وَسَكِّنِ السِّينَ.', 'اِكْسِرِ الْمِيمَ.']],
  ['ٱللَّهِ', ['شَدِّدِ اللَّامَ مَعَ الْفَتْحِ.', 'اِكْسِرِ الْهَاءَ.']],
  ['ٱلرَّحْمَـٰنِ', ['شَدِّدِ الرَّاءَ مَعَ الْفَتْحِ، وَسَكِّنِ الْحَاءَ.', 'اِكْسِرِ النُّونَ.']],
  ['ٱلرَّحِيمِ', ['شَدِّدِ الرَّاءَ مَعَ الْفَتْحِ، وَاكْسِرِ الْحَاءَ.', 'اِكْسِرِ الْمِيمَ.']],
  ['ٱلْحَمْدُ', ['أَظْهِرِ اللَّامَ السَّاكِنَةَ، وَافْتَحِ الْحَاءَ، وَسَكِّنِ الْمِيمَ.', 'ضُمَّ الدَّالَ.']],
  ['لِلَّهِ', ['اِكْسِرِ اللَّامَ الْأُولَى، وَشَدِّدِ الثَّانِيَةَ مَعَ الْفَتْحِ.', 'اِكْسِرِ الْهَاءَ.']],
  ['رَبِّ', ['اِفْتَحِ الرَّاءَ، وَشَدِّدِ الْبَاءَ.', 'اِكْسِرِ الْبَاءَ.']],
  ['ٱلْعَـٰلَمِينَ', ['سَكِّنِ اللَّامَ الْأُولَى، وَافْتَحِ الْعَيْنَ، وَاكْسِرِ الْمِيمَ.', 'اِفْتَحِ النُّونَ.']],
  ['مَـٰلِكِ', ['اِفْتَحِ الْمِيمَ، وَاكْسِرِ اللَّامَ.', 'اِكْسِرِ الْكَافَ.']],
  ['يَوْمِ', ['اِفْتَحِ الْيَاءَ، وَسَكِّنِ الْوَاوَ.', 'اِكْسِرِ الْمِيمَ.']],
  ['ٱلدِّينِ', ['شَدِّدِ الدَّالَ مَعَ الْكَسْرِ.', 'اِكْسِرِ النُّونَ.']],
  ['إِيَّاكَ', ['اِكْسِرِ الْهَمْزَةَ، وَشَدِّدِ الْيَاءَ مَعَ الْفَتْحِ.', 'اِفْتَحِ الْكَافَ.']],
  ['نَعْبُدُ', ['اِفْتَحِ النُّونَ، وَسَكِّنِ الْعَيْنَ، وَضُمَّ الْبَاءَ.', 'ضُمَّ الدَّالَ.']],
  ['وَإِيَّاكَ', ['اِفْتَحِ الْوَاوَ، وَاكْسِرِ الْهَمْزَةَ، وَشَدِّدِ الْيَاءَ مَعَ الْفَتْحِ.', 'اِفْتَحِ الْكَافَ.']],
  ['نَسْتَعِينُ', ['سَكِّنِ السِّينَ، وَافْتَحِ التَّاءَ، وَاكْسِرِ الْعَيْنَ.', 'ضُمَّ النُّونَ.']],
  ['ٱهْدِنَا', ['سَكِّنِ الْهَاءَ، وَاكْسِرِ الدَّالَ، وَافْتَحِ النُّونَ.']],
  ['ٱلصِّرَٰطَ', ['شَدِّدِ الصَّادَ مَعَ الْكَسْرِ، وَافْتَحِ الرَّاءَ.', 'اِفْتَحِ الطَّاءَ.']],
  ['ٱلْمُسْتَقِيمَ', ['ضُمَّ الْمِيمَ الْأُولَى، وَسَكِّنِ السِّينَ، وَافْتَحِ التَّاءَ، وَاكْسِرِ الْقَافَ.', 'اِفْتَحِ الْمِيمَ الْأَخِيرَةَ.']],
  ['صِرَٰطَ', ['اِكْسِرِ الصَّادَ، وَافْتَحِ الرَّاءَ.', 'اِفْتَحِ الطَّاءَ.']],
  ['ٱلَّذِينَ', ['شَدِّدِ اللَّامَ مَعَ الْفَتْحِ، وَاكْسِرِ الذَّالَ.', 'اِفْتَحِ النُّونَ.']],
  ['أَنْعَمْتَ', ['سَكِّنِ النُّونَ، وَافْتَحِ الْعَيْنَ، وَسَكِّنِ الْمِيمَ.', 'اِفْتَحِ التَّاءَ.']],
  ['عَلَيْهِمْ', ['اِفْتَحِ الْعَيْنَ وَاللَّامَ، وَسَكِّنِ الْيَاءَ، وَاكْسِرِ الْهَاءَ.']],
  ['غَيْرِ', ['اِفْتَحِ الْغَيْنَ وَسَكِّنِ الْيَاءَ.', 'اِكْسِرِ الرَّاءَ.']],
  ['ٱلْمَغْضُوبِ', ['اِفْتَحِ الْمِيمَ، وَسَكِّنِ الْغَيْنَ، وَضُمَّ الضَّادَ.', 'اِكْسِرِ الْبَاءَ.']],
  ['وَلَا', ['اِفْتَحِ الْوَاوَ وَاللَّامَ.']],
  ['ٱلضَّآلِّينَ', ['شَدِّدِ الضَّادَ مَعَ الْفَتْحِ، وَشَدِّدِ اللَّامَ مَعَ الْكَسْرِ.', 'اِفْتَحِ النُّونَ.']],
])

function wordReminder(event: AssessmentEvent, token: string) {
  const mark = event.location.surah === 1 && marks.get(token)
  if (!mark) return
  const [core, joined] = mark
  return joined && event.pause !== 'stop' ? core + ' عِنْدَ الْوَصْلِ ' + joined : core
}

// The caller owns session, mode, range, attempt, dispute and withdrawal checks.
export function findingGuide(event: AssessmentEvent): Guide | undefined {
  const { surah, ayah, word } = event.location
  const { site, code, quality, relativeCounts } = event.evidence
  const category = categories.get(event.rule + ':' + code)
  if (
    !category ||
    event.v !== 1 ||
    event.provider !== 'nabr' ||
    event.version !== 'v2' ||
    event.observation !== 'finding' ||
    event.decision !== 'review' ||
    quality === 'poor'
  )
    return
  const token = getWords(surah, ayah)[word - 1]
  if (!token) return
  if (site) {
    const nun =
      event.rule === 'ghunnah' && surah === 108 && ayah === 1 && word === 1 && site === 'doubled-nun'
    const madd =
      event.rule === 'madd' &&
      surah === 1 &&
      ayah === 7 &&
      word === 9 &&
      (site === 'first-alif' || (site === 'final-ya' && event.pause === 'stop')) &&
      interpretMadd(site, relativeCounts, event.pause) !== 'allowed'
    if (!nun && !madd) return
  }
  const tip = siratFeedback(event)
  if (tip?.specific) return { category, guidance: tip.text, detail: tip.detail }
  const ordinary = cueScript(event).join(' ')
  if (code === 'tadeef_missed' && token.includes('ّ')) {
    const reminder = wordReminder(event, token)
    if (reminder) return { category, guidance: reminder }
  }
  if (event.rule === 'letter-or-vowel' || event.rule === 'substitution')
    return { category, detail: 'لم يتحدّد الصوت بدقّة.', guidance: wordReminder(event, token) ?? ordinary }
  return { category, guidance: ordinary }
}
