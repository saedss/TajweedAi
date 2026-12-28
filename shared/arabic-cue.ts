import type { AssessmentEvent, Location, Session } from './events.ts'
import { inRange, interpretMadd } from './policy.ts'

export type ArabicCue = { seq: number; text: string; location: Location }

// Qurani.ai v2, "Tajweed codes" at https://qurani.ai/en/docs/2-advanced-tools/qrc/streaming.
// Match the category AND the stable code. No tips, phonemes, transcripts or verses enter speech.
const prompts = new Map<string, string>([
  ['ghunnah:ghunna_extra', 'راجع الغُنّة. أعِد الآية من غير إطالة الصوت الأنفي.'],
  ['ghunnah:ghunna_missed', 'راجع موضع الغُنّة. أعِد الآية بهدوء وانتبه إلى وضوح الصوت الأنفي.'],
  ['qalqalah:qalqala_extra', 'راجع موضع القلقلة. جرّب من جديد من غير إضافة صوت زائد.'],
  ['qalqalah:qalqala_missed', 'راجع القلقلة عند سكون الحرف. جرّب إظهارها برفق من غير إضافة حركة.'],
  ['iqlab:iqlab_missed', 'راجع الإقلاب قبل الباء. انتبه إلى إخفاء الميم مع الغُنّة.'],
  ['idgham:idgham_missed', 'راجع الإدغام. جرّب وصل الحرفين برفق من غير فصل بينهما.'],
  ['ikhfa:ikhfa_extra', 'راجع موضع الإخفاء. انتبه إلى الحرف التالي عند إعادة الآية.'],
  ['ikhfa:ikhfa_missed', 'راجع الإخفاء. جرّب أداءه برفق مع بقاء الغُنّة.'],
  ['heavy-light:tafkhem_extra', 'راجع التفخيم والترقيق. انتبه إلى موضع الترقيق وأعِد الآية برفق.'],
  ['heavy-light:tafkhem_missed', 'راجع التفخيم والترقيق. انتبه إلى موضع التفخيم من غير مبالغة.'],
  ['madd:madd_extra', 'راجع موضع المدّ. انتبه إلى الفرق بين الحركة القصيرة وحرف المدّ.'],
  ['madd:madd_missed_02', 'راجع المدّ. جرّب إتمام صوت المدّ بما يناسب سرعة تلاوتك.'],
  ['madd:madd_12_02', 'راجع زمن المدّ. أعِد الآية على مهل من غير إطالة زائدة.'],
  ['madd:madd_missed_12', 'راجع موضع المدّ. أعِد الآية وأعطِ حرف المدّ وقته.'],
  ['madd:madd_02_12', 'راجع زمن المدّ. جرّب إتمامه على إيقاع تلاوتك.'],
])

// Both ayah and word numbers in the pilot fit this table. Use spoken ordinals
// rather than asking the voice model to interpret punctuation or coordinates.
const ordinal = [
  'الأولى',
  'الثانية',
  'الثالثة',
  'الرابعة',
  'الخامسة',
  'السادسة',
  'السابعة',
  'الثامنة',
  'التاسعة',
]

function promptFor(e: AssessmentEvent): string | undefined {
  const { surah, ayah, word } = e.location
  const { site, code, relativeCounts } = e.evidence
  const prompt = prompts.get(e.rule + ':' + code)
  if (!prompt || !ordinal[ayah - 1] || !ordinal[word - 1]) return
  if (e.rule === 'madd' && surah === 1 && ayah === 7 && word === 9) {
    if (site === 'doubled-nun' || (site === 'final-ya' && e.pause !== 'stop')) return
    if (interpretMadd(site, relativeCounts, e.pause) === 'allowed') return
    // The adapter has no validated phoneme map here. Never say which vowel
    // was short or assume a particular stopping length.
    return 'راجع المدّ. ميّز بين مدّ الألف بعد الضاد ومدّ الياء قبل النون. للياء عند الوقف أكثر من وجه.'
  }
  if (e.rule === 'ghunnah' && surah === 108 && ayah === 1 && word === 1) {
    if (site && site !== 'doubled-nun') return
    return 'راجع غُنّة النون المشدّدة. أعِد بداية الآية برفق وانتبه إلى صوت الغُنّة قبل الألف.'
  }
  if (site) return
  return prompt
}

const position = (p: Location) => p.ayah * 1000 + p.word

/**
 * Select one tentative, Arabic-only review prompt from ordered server events.
 * Selection grants no playback permission. The caller owns explicit consent,
 * closing the grading route, a safe pause, cancellation and the last spoken seq.
 */
export function arabicCue(session: Session, events: AssessmentEvent[]): ArabicCue | undefined {
  if (session.mode !== 'live') return
  const active = new Map<number, AssessmentEvent>()
  const dismissed = new Set<number>()
  const seen = new Set<string>()
  let lastSeq = 0
  for (const event of events) {
    if (
      event.v !== 1 ||
      event.sessionId !== session.id ||
      event.attemptId !== session.attemptId ||
      event.provider === 'example' ||
      !inRange(session, event.location) ||
      event.seq <= lastSeq
    )
      continue
    lastSeq = event.seq
    const word = position(event.location)
    if (event.observation === 'dismissed' || event.observation === 'reviewed') {
      if (event.reason === 'restart' || event.evidence.code === 'restart') {
        for (const prior of active.keys()) if (prior >= word) active.delete(prior)
      } else {
        active.delete(word)
        dismissed.add(word)
      }
      continue
    }
    if (event.provider !== 'nabr') continue
    if (event.observation === 'unassessed' || event.evidence.quality === 'poor') {
      active.clear()
      continue
    }
    if (event.observation === 'assessed') {
      if (!event.rule || active.get(word)?.rule === event.rule) active.delete(word)
      continue
    }
    if (
      event.observation !== 'finding' ||
      event.decision !== 'review' ||
      (event.version && event.version !== 'v2') ||
      dismissed.has(word) ||
      !promptFor(event)
    )
      continue
    // Whole-word guidance cannot distinguish repeated phonemes. Keep the
    // original sequence so a duplicate cannot cause a second interruption.
    const key = word + ':' + event.rule
    if (seen.has(key)) continue
    seen.add(key)
    active.set(word, event)
  }
  let latest: AssessmentEvent | undefined
  for (const event of active.values()) if (!latest || event.seq > latest.seq) latest = event
  if (!latest) return
  const { seq, location } = latest
  const where = 'الكلمة ' + ordinal[location.word - 1] + ' من الآية ' + ordinal[location.ayah - 1]
  return { seq, location, text: 'ملاحظة مبدئية من نَبْر في ' + where + '. ' + promptFor(latest) }
}
