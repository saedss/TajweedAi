import type { AssessmentEvent, Location, Session } from './events.ts'
import { cueScript, type Script } from './cue-phrases.ts'
import { inRange, interpretMadd } from './policy.ts'
import { siratFeedback } from './sirat-feedback.ts'

export type ArabicCue = {
  seq: number
  text: string
  location: Location
  detail?: string
  phrases: string[]
}

type CueSession = Session & {
  attempts?: readonly { id: string; from: number; status: string; cueSeq?: number }[]
  disputes?: readonly { seq: number }[]
}

// Qurani.ai v2 codes at https://qurani.ai/en/docs/2-advanced-tools/qrc/streaming.
// Only bounded categories and evidence select prose. Keep word coordinates in
// the UI and never turn a phoneme index, verse or provider tip into speech.
const prompts = new Map<string, string>([
  ['ghunnah:ghunna_extra', 'لَعَلَّ الْغُنَّةَ طَالَتْ قَلِيلًا. أَعِدْهَا مِنْ غَيْرِ إِطَالَةٍ.'],
  ['ghunnah:ghunna_missed', 'لِنُعِدْ هَذَا الْمَوْضِعَ بِرِفْقٍ، مَعَ إِظْهَارِ الْغُنَّةِ.'],
  ['qalqalah:qalqala_extra', 'لَعَلَّ هُنَا قَلْقَلَةً زَائِدَةً. أَعِدِ الْحَرْفَ بِرِفْقٍ.'],
  ['qalqalah:qalqala_missed', 'حَاوِلْ أَنْ تُبَيِّنَ الْقَلْقَلَةَ مِنْ غَيْرِ إِضَافَةِ حَرَكَةٍ.'],
  ['iqlab:iqlab_missed', 'رَاجِعِ الْإِقْلَابَ قَبْلَ الْبَاءِ. أَخْفِ الْمِيمَ مَعَ الْغُنَّةِ.'],
  ['idgham:idgham_missed', 'اِنْتَبِهْ لِلْإِدْغَامِ هُنَا. أَعِدْ وَصْلَ الْحَرْفَيْنِ بِرِفْقٍ.'],
  ['ikhfa:ikhfa_extra', 'لَعَلَّكَ أَخْفَيْتَ الْحَرْفَ هُنَا. رَاجِعْ حُكْمَهُ مَعَ مَا بَعْدَهُ.'],
  ['ikhfa:ikhfa_missed', 'رَاجِعْ مَوْضِعَ الْإِخْفَاءِ، وَحَافِظْ عَلَى الْغُنَّةِ.'],
  ['heavy-light:tafkhem_extra', 'لَعَلَّ التَّفْخِيمَ زَادَ هُنَا. جَرِّبْ أَنْ تُرَقِّقَ الْحَرْفَ قَلِيلًا.'],
  ['heavy-light:tafkhem_missed', 'حَاوِلْ أَنْ تُفَخِّمَ الْحَرْفَ هُنَا دُونَ مُبَالَغَةٍ.'],
  ['madd:madd_extra', 'لَعَلَّ الْحَرَكَةَ طَالَتْ قَلِيلًا. جَرِّبْ أَدَاءَهَا دُونَ مَدٍّ.'],
  ['madd:madd_missed_02', 'لَعَلَّ الْمَدَّ نَقَصَ قَلِيلًا. أَعْطِهِ حَقَّهُ بِتَأَنٍّ.'],
  ['madd:madd_12_02', 'لَعَلَّ الْمَدَّ طَالَ قَلِيلًا. جَرِّبْ تَقْصِيرَهُ هُنَا.'],
  ['madd:madd_missed_12', 'اِنْتَبِهْ لِزَمَنِ الْمَدِّ، وَحَاوِلْ أَنْ تُتِمَّهُ.'],
  ['madd:madd_02_12', 'لَعَلَّ الْمَدَّ قَصِيرٌ هُنَا. جَرِّبْ أَنْ تَزِيدَهُ قَلِيلًا.'],
  ['shaddah:tadeef_extra', 'لَعَلَّكَ شَدَّدْتَ الْحَرْفَ هُنَا. جَرِّبْ تَخْفِيفَهُ.'],
  ['shaddah:tadeef_missed', 'اِنْتَبِهْ لِلشَّدَّةِ، وَأَعْطِ الْحَرْفَ الْمُشَدَّدَ حَقَّهُ.'],
  ['letter-or-vowel:letters_mismatch', 'رَاجِعْ حُرُوفَ الْكَلِمَةِ وَحَرَكَاتِهَا، ثُمَّ أَعِدْهَا بِتَأَنٍّ.'],
  ['letter-or-vowel:letters_extra', 'لَعَلَّ هُنَاكَ صَوْتًا زَائِدًا. أَعِدِ الْكَلِمَةَ بِتَأَنٍّ.'],
  ['letter-or-vowel:letters_missed', 'لَعَلَّ صَوْتًا لَمْ يَظْهَرْ. بَيِّنْ حُرُوفَ الْكَلِمَةِ وَحَرَكَاتِهَا.'],
  ['omission:omission', 'لَعَلَّكَ تَجَاوَزْتَ كَلِمَةً. عُدْ إِلَيْهَا بِهُدُوءٍ.'],
  ['substitution:substitution', 'لَعَلَّ كَلِمَةً حَلَّتْ مَحَلَّ أُخْرَى. رَاجِعِ النَّصَّ بِتَأَنٍّ.'],
])
const generalReview = 'لِنُرَاجِعْ هَذِهِ الْكَلِمَةَ مَعًا. أَعِدْهَا عَلَى مَهْلٍ.'

function promptFor(e: AssessmentEvent): string | undefined {
  const { surah, ayah, word } = e.location
  const { site, code, relativeCounts } = e.evidence
  const prompt = prompts.get(e.rule + ':' + code)
  if (!prompt) return site ? undefined : generalReview
  if (e.rule === 'madd' && surah === 1 && ayah === 7 && word === 9) {
    if (site === 'doubled-nun' || (site === 'final-ya' && e.pause !== 'stop')) return
    if (interpretMadd(site, relativeCounts, e.pause) === 'allowed') return
    // The adapter cannot identify which of the two vowels was reported.
    return 'مَيِّزْ بَيْنَ مَدِّ الْأَلِفِ وَمَدِّ الْيَاءِ، ثُمَّ أَعِدْ بِرِفْقٍ.'
  }
  if (e.rule === 'ghunnah' && surah === 108 && ayah === 1 && word === 1) {
    if (site && site !== 'doubled-nun') return
    if (code === 'ghunna_missed') return 'بَيِّنْ غُنَّةَ النُّونِ الْمُشَدَّدَةِ، ثُمَّ أَعِدْ بِرِفْقٍ.'
    return 'لَعَلَّ غُنَّةَ النُّونِ طَالَتْ قَلِيلًا. أَعِدْهَا دُونَ إِطَالَةٍ.'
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

type Candidate = {
  event: AssessmentEvent
  text: string
  rank: number
  word: number
  detail?: string
  script?: Script
}

// Apply identical withdrawal, deduplication and priority rules to automatic
// cues and learner-initiated questions. Each caller checks its own consent.
export function activeFeedback(session: CueSession, events: AssessmentEvent[]): Candidate[] {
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
    const tip = siratFeedback(event)
    const text = tip?.text ?? promptFor(event)
    if (!text) continue
    // A repeat of the same report cannot acquire a second playback sequence.
    const key = [word, event.rule, event.evidence.code, tip?.specific ? text : ''].join(':')
    if (seen.has(key)) continue
    seen.add(key)
    active.set(key, {
      event,
      text,
      detail: tip?.detail,
      script: tip?.script,
      rank: tip?.specific ? 5 : priority(event.rule, text),
      word,
    })
  }
  return [...active.values()].sort((a, b) => a.word - b.word || b.rank - a.rank)
}

// A dispute blocks the automatic prompt. Never switch to a different issue.
function candidate(session: CueSession, events: AssessmentEvent[]): Candidate | undefined {
  if (session.mode !== 'live') return
  const first = activeFeedback(session, events)[0]
  if (first && !session.disputes?.some((d) => d.seq === first.event.seq)) return first
}

// Scope an explanation to the same live session and the same surviving
// finding in a completed attempt. Reuse all the original eligibility checks,
// including restarts, withdrawals and disputed or superseded evidence.
function repeated(session: CueSession, events: AssessmentEvent[], current: Candidate) {
  const { attempts } = session
  if (!attempts || attempts.at(-1)?.id !== session.attemptId) return false
  const now = current.event
  return attempts.slice(0, -1).some((attempt) => {
    if (attempt.status !== 'ended' || attempt.id === session.attemptId) return false
    const prior = candidate({ ...session, attemptId: attempt.id, from: attempt.from }, events)
    if (!prior) return false
    const then = prior.event
    return (
      then.seq < now.seq &&
      (attempt.cueSeq === undefined || attempt.cueSeq === then.seq) &&
      prior.word === current.word &&
      then.version === now.version &&
      then.rule === now.rule &&
      then.pause === now.pause &&
      then.phoneme === now.phoneme &&
      then.evidence.code === now.evidence.code &&
      then.evidence.site === now.evidence.site &&
      then.evidence.articulation?.target === now.evidence.articulation?.target &&
      then.evidence.articulation?.heard === now.evidence.articulation?.heard
    )
  })
}

export function arabicCue(session: CueSession, events: AssessmentEvent[]): ArabicCue | undefined {
  const first = candidate(session, events)
  if (!first) return
  const [brief, explanation] = first.script ?? cueScript(first.event)
  const phrases = [brief]
  if (explanation && repeated(session, events, first)) phrases.push(explanation)
  return {
    seq: first.event.seq,
    location: first.event.location,
    text: first.text,
    phrases,
    ...(first.detail ? { detail: first.detail } : {}),
  }
}
