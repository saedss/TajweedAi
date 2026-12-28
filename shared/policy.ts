import { lessons } from './lessons.ts'
import type { AssessmentEvent, Location, Session } from './events.ts'

// Counts indexed against this pilot's Hafs word IDs. No unnumbered prelude is included.
// The contract test compares these with every imported ayah (see docs/providers.md).
const wordCounts: Record<number, readonly number[]> = {
  1: [4, 4, 2, 3, 4, 3, 9],
  108: [3, 3, 4],
  112: [4, 2, 4, 5],
  113: [4, 4, 5, 5, 5],
  114: [4, 2, 2, 4, 5, 3],
}

export function inRange(session: Session, location: Location): boolean {
  return (
    location.surah === session.surah &&
    Number.isInteger(location.ayah) &&
    location.ayah >= session.from &&
    location.ayah <= session.to &&
    Number.isInteger(location.word) &&
    location.word > 0 &&
    location.word <= (wordCounts[location.surah]?.[location.ayah - 1] ?? 0)
  )
}

export type Observation = Omit<AssessmentEvent, 'v' | 'seq' | 'timeMs' | 'decision' | 'reason'>
type Pause = AssessmentEvent['pause']
type Site = Observation['evidence']['site']

// Only accepts counts already interpreted at this reader's pace. A source with
// no site alignment or no pace calibration cannot make a count-based claim.
export function interpretMadd(site: Site, counts: number | undefined, pause: Pause) {
  if (!counts || !Number.isFinite(counts) || counts < 0) return 'uncertain'
  if (site === 'first-alif') {
    if (counts === 6) return 'allowed'
    return counts < 6 ? 'short-first-alif' : 'uncertain'
  }
  if (site === 'final-ya' && pause === 'stop' && [2, 4, 6].includes(counts)) return 'allowed'
  return 'uncertain'
}

type ReviewedPolicy = {
  provider: 'nabr'
  version: string
  rule: string
  site: Site
  approvalRecord: string
  validationRecord: string
  threshold?: number
}
// There is no live override, environment toggle or client-supplied allowlist.
// Entries require the validation + teacher workflow in docs/providers.md.
const validated: readonly ReviewedPolicy[] = []
const simulation = Symbol('example-only')

function qualified(event: Observation, example: boolean): boolean {
  const { location, evidence } = event
  if (evidence.quality !== 'clear') return false
  const applies =
    (event.rule === 'madd-lazim' &&
      location.surah === 1 &&
      location.ayah === 7 &&
      location.word === 9 &&
      evidence.site === 'first-alif' &&
      evidence.code === 'short' &&
      interpretMadd(evidence.site, evidence.relativeCounts, event.pause) === 'short-first-alif') ||
    (event.rule === 'ghunnah' &&
      location.surah === 108 &&
      location.ayah === 1 &&
      location.word === 1 &&
      evidence.site === 'doubled-nun' &&
      evidence.code === 'ghunna_missed')
  if (!applies) return false
  if (example) return event.provider === 'example'
  if (
    !lessons.some(
      (l) =>
        l.id === event.rule &&
        l.status === 'teacher-approved' &&
        l.site === evidence.site &&
        wordId(l) === wordId(location),
    )
  )
    return false
  return validated.some(
    (p) =>
      p.provider === event.provider &&
      p.version === event.version &&
      p.rule === event.rule &&
      p.site === evidence.site &&
      !!p.approvalRecord &&
      !!p.validationRecord &&
      (p.threshold === undefined || (event.confidence !== undefined && event.confidence >= p.threshold)),
  )
}

export type Boundary = {
  location: Location
  kind: 'ayah' | 'manual-ayah' | 'breath' | 'phrase'
  soundComplete: boolean
  quiet: boolean
  playback: boolean
}

// No in-ayah pause has teacher approval in the pilot.
const approvedStops: readonly string[] = []
const wordId = (p: Location) => [p.surah, p.ayah, p.word].join('.')
const order = (p: Location) => p.ayah * 1000 + p.word
const issueId = (e: Observation) =>
  [wordId(e.location), e.rule, e.evidence.site, e.phoneme, e.evidence.code].join(':')

export class CorrectionPolicy {
  private session: Session
  private readonly example: boolean
  private readonly pending = new Map<string, Observation>()
  private readonly seen = new Set<string>()
  private readonly cancelled = new Set<string>()
  private seq = 0
  private cutoff?: number
  private speaking = false
  private lastTime = -1

  constructor(session: Session, token?: symbol) {
    this.session = { ...session }
    this.example = token === simulation
  }

  private event(
    input: Observation,
    timeMs: number,
    decision: AssessmentEvent['decision'],
    reason: string,
  ): AssessmentEvent {
    return { ...input, v: 1, seq: ++this.seq, timeMs, decision, reason }
  }

  submit(input: Observation, now: number, final = false): AssessmentEvent | undefined {
    const { session } = this
    if (
      session.id !== input.sessionId ||
      session.attemptId !== input.attemptId ||
      !inRange(session, input.location) ||
      now < this.lastTime ||
      (this.example ? input.provider !== 'example' : input.provider !== 'nabr') ||
      (this.cutoff !== undefined && (!final || now > this.cutoff))
    )
      return
    this.lastTime = now
    const id = issueId(input)
    const word = wordId(input.location)
    const reportOnly = this.cutoff !== undefined || session.mode === 'exam'
    switch (input.observation) {
      case 'heard':
      case 'aligned':
        return this.event(input, now, this.cutoff === undefined ? 'track' : 'report', 'position-only')
      case 'dismissed': {
        const restart = input.evidence.code === 'restart'
        for (const [key, event] of this.pending) {
          if (restart ? order(event.location) >= order(input.location) : wordId(event.location) === word)
            this.pending.delete(key)
        }
        if (!restart) this.cancelled.add(word)
        return this.event(input, now, 'report', restart ? 'restart' : 'self-correction')
      }
      case 'finding': {
        if (this.cancelled.has(word) || this.seen.has(id)) return
        this.seen.add(id)
        const { site, relativeCounts } = input.evidence
        const madd = interpretMadd(site, relativeCounts, input.pause)
        if (madd === 'allowed' && input.rule?.startsWith('madd')) {
          return this.event({ ...input, observation: 'assessed' }, now, 'report', 'allowed-alternative')
        }
        if (
          input.evidence.quality === 'poor' ||
          (site && !lessons.some((l) => l.id === input.rule && l.site === site && wordId(l) === word)) ||
          (input.rule === 'madd-arid' && input.pause !== 'stop')
        ) {
          return this.event(
            { ...input, observation: 'unassessed' },
            now,
            'defer',
            'insufficient-context',
          )
        }
        if (reportOnly) return this.event(input, now, 'report', 'report-only')
        if (!qualified(input, this.example)) return this.event(input, now, 'review', 'unvalidated')
        this.pending.set(id, input)
        return this.event(input, now, 'defer', 'awaiting-pause')
      }
      case 'unassessed':
        this.pending.clear()
        return this.event(input, now, 'defer', 'insufficient-evidence')
      case 'reviewed':
      case 'assessed':
        return this.event(input, now, 'report', 'explicit-assessment')
    }
  }

  pause(boundary: Boundary, now: number): AssessmentEvent | undefined {
    const { location, kind } = boundary
    if (
      this.cutoff !== undefined ||
      this.speaking ||
      now < this.lastTime ||
      !inRange(this.session, location) ||
      !boundary.quiet ||
      !boundary.soundComplete ||
      boundary.playback ||
      this.session.mode === 'exam'
    )
      return
    const end = location.word === wordCounts[location.surah]?.[location.ayah - 1]
    const eligible =
      kind === 'manual-ayah' || kind === 'ayah'
        ? end
        : kind === 'phrase' && this.session.mode === 'live' && approvedStops.includes(wordId(location))
    if (!eligible) return
    this.lastTime = now
    for (const [id, event] of this.pending) {
      if (order(location) < order(event.location)) continue
      this.pending.delete(id)
      this.speaking = true
      return this.event(event, now, 'interrupt', 'eligible-pause')
    }
  }

  resume() {
    this.speaking = false
  }

  retry(attemptId: string) {
    if (!attemptId || this.cutoff !== undefined || this.session.attemptId === attemptId) return
    this.session = { ...this.session, attemptId }
    this.speaking = false
    this.pending.clear()
    this.cancelled.clear()
    this.seen.clear()
    this.lastTime = -1
  }

  finish(now: number, graceMs = 2000) {
    this.cutoff ??= now + Math.min(Math.max(0, graceMs), 2500)
    this.pending.clear()
  }
}

export type ExampleScenario = 'madd' | 'ghunnah' | 'corrected' | 'exam' | 'uncertain' | 'retry'

// The private token can only be obtained here, with fixed fictional IDs and
// wholly synthetic evidence. No parameter accepts a real session or audio.
export function exampleTrace(scenario: ExampleScenario): AssessmentEvent[] {
  const ghunnah = scenario === 'ghunnah'
  const location = ghunnah ? { surah: 108, ayah: 1, word: 1 } : { surah: 1, ayah: 7, word: 9 }
  const end = { ...location, word: ghunnah ? 3 : 9 }
  const session: Session = {
    id: 'example',
    attemptId: 'first',
    mode: scenario === 'exam' ? 'exam' : 'live',
    language: 'ar',
    surah: location.surah,
    from: location.ayah,
    to: location.ayah,
  }
  const policy = new CorrectionPolicy(session, simulation)
  const trace: AssessmentEvent[] = []
  const emit = (e?: AssessmentEvent) => {
    if (e) trace.push(e)
  }
  const base: Observation = {
    sessionId: session.id,
    attemptId: session.attemptId,
    provider: 'example',
    version: '1',
    location,
    observation: 'heard',
    pause: 'unknown',
    evidence: { code: 'pending', pending: [location] },
  }
  emit(policy.submit(base, 200))
  emit(policy.submit({ ...base, observation: 'aligned', evidence: { code: 'confirmed' } }, 900))
  const finding: Observation = {
    ...base,
    observation: 'finding',
    rule: ghunnah ? 'ghunnah' : 'madd-lazim',
    evidence: ghunnah
      ? { code: 'ghunna_missed', site: 'doubled-nun', quality: 'clear' }
      : {
          code: 'short',
          site: 'first-alif',
          relativeCounts: 3,
          quality: scenario === 'uncertain' ? 'poor' : 'clear',
        },
  }
  emit(policy.submit(finding, 1750))
  if (scenario === 'corrected') {
    emit(
      policy.submit(
        { ...finding, observation: 'dismissed', evidence: { code: 'self-correction' } },
        2300,
      ),
    )
  }
  const boundary: Boundary = {
    location: end,
    kind: 'ayah',
    soundComplete: true,
    quiet: true,
    playback: false,
  }
  emit(policy.pause({ ...boundary, soundComplete: false }, 2350))
  emit(policy.pause({ ...boundary, kind: 'breath' }, 2400))
  emit(policy.pause({ ...boundary, kind: 'phrase' }, 2450))
  emit(policy.pause({ ...boundary, quiet: false }, 2500))
  emit(policy.pause({ ...boundary, playback: true }, 2600))
  emit(policy.pause(boundary, 2800))
  if (scenario === 'retry') {
    policy.retry('retry')
    emit(policy.submit({ ...base, attemptId: 'retry' }, 3500))
    emit(policy.submit(finding, 3800))
    emit(
      policy.submit(
        { ...base, attemptId: 'retry', observation: 'aligned', evidence: { code: 'confirmed' } },
        4200,
      ),
    )
    emit(policy.pause(boundary, 4500))
  }
  return trace
}
