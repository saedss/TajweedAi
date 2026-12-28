import type { AssessmentEvent, Location, Session } from './events.ts'
import { findingGuide } from './finding-guide.ts'
import { activeFeedback } from './arabic-cue.ts'

type ReviewSession = Session & {
  fastCues?: boolean
  finishedAt: string | null
  attempts: { id: string; previousId: string | null; from: number; status: string; cueSeq?: number }[]
  disputes: { seq: number }[]
}

export type TutorReview = {
  location: Location
  previous: boolean
  category: string
  guidance: string
  detail?: string
}
export type ReviewChoice = { seq: number; review: TutorReview }

// The report sequence is unique within a practice session. Only pass the
// resolved coordinates and catalog prose into the question provider.
export function tutorReviews(session: ReviewSession, events: AssessmentEvent[]): ReviewChoice[] {
  const current = session.attempts.at(-1)
  if (
    session.mode === 'exam' ||
    session.finishedAt ||
    !current ||
    current.id !== session.attemptId ||
    current.status === 'interrupted'
  )
    return []
  const eligible = (attempt: typeof current, previous: boolean) => {
    const result: ReviewChoice[] = []
    const range = { ...session, attemptId: attempt.id, from: Math.max(session.from, attempt.from) }
    for (const { event } of activeFeedback(range, events)) {
      if (
        session.disputes.some((d) => d.seq === event.seq) ||
        (previous && event.seq !== attempt.cueSeq)
      )
        continue
      const guide = findingGuide(event)
      const { surah, ayah, word } = event.location
      if (guide)
        result.push({
          seq: event.seq,
          review: { location: { surah, ayah, word }, previous, ...guide },
        })
    }
    return result
  }
  const active = eligible(current, false)
  if (active.length || !session.fastCues || session.mode !== 'live') return active
  // Hands-free practice may have moved to a new take before the learner
  // can pause. Allow only the immediately preceding, spoken-about issue.
  const prior = session.attempts.at(-2)
  if (
    !prior ||
    prior.status !== 'ended' ||
    prior.id !== current.previousId ||
    !prior.cueSeq ||
    events.some(
      (e) =>
        e.sessionId === session.id &&
        e.attemptId === current.id &&
        e.observation !== 'heard' &&
        e.observation !== 'aligned',
    )
  )
    return []
  return eligible(prior, true).filter((choice) => choice.review.location.ayah === current.from)
}
