import type { AssessmentEvent, Location, Session } from './events.ts'
import { inRange, interpretMadd } from './policy.ts'

export type ArabicCue = { seq: number; text: string; location: Location }

// Qurani.ai v2 codes at https://qurani.ai/en/docs/2-advanced-tools/qrc/streaming.
// Only the server's category and code select prose. Keep word coordinates in
// the UI and never turn a phoneme index, verse or provider tip into speech.
const prompts = new Map<string, string>([
  ['ghunnah:ghunna_extra', 'يمكن الغُنّة زادت شوية. جرّب تخفّفها هنا.'],
  ['ghunnah:ghunna_missed', 'يمكن الغُنّة مش باينة. خلّي صوتها يبان بهدوء.'],
  ['qalqalah:qalqala_extra', 'يمكن زوّدت قلقلة هنا. جرّب تاني من غير صدى.'],
  ['qalqalah:qalqala_missed', 'يمكن القلقلة مش باينة. بيّنها من غير ما تزوّد حركة.'],
  ['iqlab:iqlab_missed', 'يمكن الإقلاب مش واضح. جرّب تخفي الميم مع الغُنّة.'],
  ['idgham:idgham_missed', 'يمكن الإدغام مش واضح. دخّل الحرفين في بعض بهدوء.'],
  ['ikhfa:ikhfa_extra', 'يمكن الإخفاء زاد هنا. راجع الحرف اللي بعده.'],
  ['ikhfa:ikhfa_missed', 'يمكن الإخفاء مش واضح. جرّب تخفي الحرف مع الغُنّة.'],
  ['heavy-light:tafkhem_extra', 'يمكن التفخيم زاد هنا. جرّب ترقّق الحرف شوية.'],
  ['heavy-light:tafkhem_missed', 'يمكن التفخيم خفيف. جرّب تفخّم الحرف من غير مبالغة.'],
  ['madd:madd_extra', 'يمكن مدّيت الحركة هنا. جرّبها تاني من غير مدّ.'],
  ['madd:madd_missed_02', 'يمكن المدّ ناقص هنا. ادّيه وقته وإنت بتقرا.'],
  ['madd:madd_12_02', 'يمكن المدّ طال شوية. جرّب تقصّره حَبّة.'],
  ['madd:madd_missed_12', 'يمكن المدّ محتاج وقت أكتر. جرّب تطوّله شوية.'],
  ['madd:madd_02_12', 'يمكن المدّ قصير هنا. ادّيه وقت أطول شوية.'],
  ['shaddah:tadeef_extra', 'يمكن شدّدت حرف زيادة. جرّب تخفّفه وإنت بتقرا.'],
  ['shaddah:tadeef_missed', 'الشّدّة يمكن مش واضحة. ادّي الحرف المشدّد حقّه.'],
  ['letter-or-vowel:letters_mismatch', 'يمكن حرف أو حركة اتغيّر. راجع الحروف والتشكيل وجرّب تاني.'],
  ['letter-or-vowel:letters_extra', 'يمكن فيه صوت زيادة. جرّب تاني من غير ما تزوّده.'],
  ['letter-or-vowel:letters_missed', 'يمكن فيه صوت ناقص. راجع الحروف والحركات واحدة واحدة.'],
  ['omission:omission', 'يمكن الكلمة فاتتك. نرجع لها ونقراها تاني براحة.'],
  ['substitution:substitution', 'يمكن الكلمة اتبدّلت. راجعها وجرّب تقراها تاني بهدوء.'],
])
const generalReview = 'خلّينا نراجع الكلمة دي. جرّبها تاني براحة.'

function promptFor(e: AssessmentEvent): string | undefined {
  const { surah, ayah, word } = e.location
  const { site, code, relativeCounts } = e.evidence
  const prompt = prompts.get(e.rule + ':' + code)
  if (!prompt) return site ? undefined : generalReview
  if (e.rule === 'madd' && surah === 1 && ayah === 7 && word === 9) {
    if (site === 'doubled-nun' || (site === 'final-ya' && e.pause !== 'stop')) return
    if (interpretMadd(site, relativeCounts, e.pause) === 'allowed') return
    // The adapter cannot identify which of the two vowels was reported.
    return 'خلّينا نراجع المدّ. فرّق بين مدّ الألف ومدّ الياء.'
  }
  if (e.rule === 'ghunnah' && surah === 108 && ayah === 1 && word === 1) {
    if (site && site !== 'doubled-nun') return
    if (code === 'ghunna_missed') return 'غُنّة النون المشدّدة يمكن مش باينة. وضّحها شوية.'
    return 'يمكن غُنّة النون طالت شوية. جرّبها تاني من غير إطالة.'
  }
  if (site) return
  return prompt
}

const position = (p: Location) => p.ayah * 1000 + p.word

function priority(rule: string | undefined, text: string) {
  if (text === generalReview) return 0
  if (rule === 'letter-or-vowel') return 1
  if (rule === 'omission' || rule === 'substitution') return 2
  if (rule === 'shaddah') return 3
  return 4
}

type Candidate = { event: AssessmentEvent; text: string; rank: number; word: number }

/**
 * Return the earliest active word in reading order. Give one specific cue at
 * a time, even when several letters or rules were flagged on the same word.
 * Consent, safe pause, route closure and playback deduplication are caller-owned.
 */
export function arabicCue(session: Session, events: AssessmentEvent[]): ArabicCue | undefined {
  if (session.mode !== 'live') return
  const active = new Map<string, Candidate>()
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
      const restart = event.reason === 'restart' || event.evidence.code === 'restart'
      for (const [key, prior] of active)
        if (restart ? prior.word >= word : prior.word === word) active.delete(key)
      if (!restart) dismissed.add(word)
      continue
    }
    if (event.provider !== 'nabr') continue
    if (event.observation === 'unassessed' || event.evidence.quality === 'poor') {
      active.clear()
      continue
    }
    if (event.observation === 'assessed') {
      for (const [key, prior] of active)
        if (prior.word === word && (!event.rule || event.rule === prior.event.rule)) active.delete(key)
      continue
    }
    if (
      event.observation !== 'finding' ||
      event.decision !== 'review' ||
      (event.version && event.version !== 'v2') ||
      dismissed.has(word)
    )
      continue
    const text = promptFor(event)
    if (!text) continue
    // A repeat of the same report cannot acquire a second playback sequence.
    const key = [word, event.rule, event.evidence.code].join(':')
    if (seen.has(key)) continue
    seen.add(key)
    active.set(key, { event, text, rank: priority(event.rule, text), word })
  }
  let first: Candidate | undefined
  for (const item of active.values()) {
    if (!first || item.word < first.word || (item.word === first.word && item.rank > first.rank))
      first = item
  }
  if (!first) return
  return { seq: first.event.seq, location: first.event.location, text: first.text }
}
