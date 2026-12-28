import { tutorReviews } from '../shared/tutor-review.ts'
import { randomBytes, randomUUID, createHash } from 'node:crypto'
import type { WebSocket } from 'ws'
import { arabicCue } from '../shared/arabic-cue.ts'
import { surahs } from '../shared/content.ts'
import type { Report } from './schema.ts'
import type { Store } from './store.ts'
import { Route, maxSessionMs, type AssessmentFactory, type Tutor } from './stream.ts'
import type { z } from 'zod'
import type { startSchema, disputeSchema } from './schema.ts'

export class Problem extends Error {
  constructor(
    public readonly status: number,
    code: string,
  ) {
    super(code)
  }
}
export const guestTTL = 24 * 60 * 60 * 1000
export const digest = (token: string) => createHash('sha256').update(token).digest('hex')
export interface Dependencies {
  localSettings?: boolean
  experimentalCues?: boolean
  store?: Store
  assessment?: AssessmentFactory
  privacyConfirmed?: boolean
  tutor?: Tutor
}
const categories = [
  'omission',
  'substitution',
  'letter-or-vowel',
  'shaddah',
  'madd',
  'ghunnah',
  'qalqalah',
  'ikhfa',
  'idgham',
  'iqlab',
  'heavy-light',
  'unknown',
]

const visible = (report: Report): Report =>
  report.mode === 'exam' && !report.finishedAt
    ? { ...report, events: [], lastSeq: 0, disputes: [] }
    : report

function newAttempt(from: number, previousId: string | null): Report['attempts'][number] {
  return {
    id: randomUUID(),
    previousId,
    from,
    startedAt: new Date().toISOString(),
    durationMs: 0,
    status: 'new',
  }
}

function tutorContext(report: Report) {
  const { id, attemptId, mode, language, surah, to } = report
  return { id, attemptId, mode, language, surah, from: report.attempts.at(-1)!.from, to }
}

export class Service {
  private readonly routes = new Map<string, { owner: string; route: Route; preparationUsed?: boolean }>()
  private readonly tutors = new Map<
    string,
    { owner: string; expire: NodeJS.Timeout; preparedAttempt?: string; findingSeq?: number }
  >()
  private readonly locks = new Map<string, Promise<void>>()
  private readonly sweep?: NodeJS.Timeout

  constructor(private readonly deps: Dependencies) {
    if (deps.store) {
      const cleanup = () =>
        deps.store!.sweep().catch(() => console.error('Session cleanup unavailable.'))
      void cleanup()
      this.sweep = setInterval(cleanup, 5 * 60_000).unref()
    }
  }

  // A single process owns both upstream sockets. Serialize changes within a guest
  // so retry, finalization and deletion cannot overwrite one another.
  private async serial<T>(owner: string, task: () => Promise<T>): Promise<T> {
    const prior = this.locks.get(owner)
    let release!: () => void
    const lock = new Promise<void>((done) => {
      release = done
    })
    this.locks.set(owner, lock)
    try {
      if (prior) await prior
      return await task()
    } finally {
      if (this.locks.get(owner) === lock) this.locks.delete(owner)
      release()
    }
  }

  private get store() {
    if (!this.deps.store) throw new Problem(503, 'storage-unavailable')
    return this.deps.store
  }
  replaceProviders(next: Pick<Dependencies, 'assessment' | 'tutor' | 'privacyConfirmed'>) {
    // Stop any other tab's use of an old key on rotation or removal.
    for (const entry of this.routes.values()) entry.route.stop('configuration')
    for (const id of this.tutors.keys()) this.stopTutor(id)
    this.deps.assessment = next.assessment
    this.deps.privacyConfirmed = next.privacyConfirmed
    this.deps.tutor = next.tutor
  }
  async capabilities() {
    const reasons: string[] = []
    if (!this.deps.assessment) reasons.push('assessment-unconfigured')
    if (!this.deps.privacyConfirmed) reasons.push('privacy-unconfirmed')
    if (!(await this.deps.store?.available())) reasons.push('storage-unavailable')
    const connected = reasons.length === 0
    return {
      connected,
      ...(this.deps.localSettings ? { localSettings: true as const } : {}),
      ...(connected && this.deps.experimentalCues && this.deps.tutor
        ? {
            arabicCues: true as const,
            ...(this.deps.tutor.prepare && this.deps.tutor.speak ? { fastCues: true as const } : {}),
          }
        : {}),
      tutor: Boolean(this.deps.tutor),
      reasons,
      rules: connected ? categories : [],
      interruptible: [],
    }
  }
  async guest(token?: string) {
    if (!token || !/^[\w-]{43}$/.test(token)) return
    const owner = digest(token)
    const expires = await this.store.expires(owner)
    if (expires && expires > Date.now()) return { owner, expires }
  }
  async start(input: z.infer<typeof startSchema>, token?: string) {
    const passage = surahs.find((s) => s.id === input.surah)
    if (!passage || input.from > input.to || input.to > passage.ayahs.length)
      throw new Problem(400, 'range')
    const capabilities = await this.capabilities()
    if (!capabilities.connected) throw new Problem(503, 'unavailable')
    if (input.arabicCues && (!capabilities.arabicCues || input.mode !== 'live'))
      throw new Problem(409, 'cues-unavailable')
    if (input.fastCues && (!capabilities.fastCues || !input.arabicCues))
      throw new Problem(409, 'cues-unavailable')
    let guest = await this.guest(token)
    let cookie: string | undefined
    if (!guest) {
      cookie = randomBytes(32).toString('base64url')
      guest = { owner: digest(cookie), expires: Date.now() + guestTTL }
      await this.store.createGuest(guest.owner, guest.expires)
    }
    const owner = guest.owner
    return this.serial(owner, async () => {
      if ((await this.store.list(owner)).length >= 100) throw new Problem(429, 'history-limit')
      const attempt = newAttempt(input.from, null)
      const report: Report = {
        ...input,
        id: randomUUID(),
        attemptId: attempt.id,
        peeks: 0,
        lastSeq: 0,
        startedAt: attempt.startedAt,
        finishedAt: null,
        durationMs: 0,
        attempts: [attempt],
        events: [],
        disputes: [],
      }
      await this.store.create(owner, report)
      return { report, cookie }
    })
  }
  async history(owner: string) {
    return (await this.store.list(owner)).map(visible)
  }
  private async load(owner: string, id: string) {
    const live = this.routes.get(id)
    if (live && live.owner === owner) return live.route.report
    const report = await this.store.get(owner, id)
    if (!report) throw new Problem(404, 'not-found')
    const attempt = report.attempts.at(-1)!
    // The API may have restarted after claiming a socket and before recording its loss.
    if (attempt.status === 'streaming') attempt.status = 'interrupted'
    return report
  }
  async get(owner: string, id: string) {
    return visible(await this.load(owner, id))
  }

  private check(report: Report, attemptId: string) {
    if (report.attemptId !== attemptId || report.finishedAt) throw new Problem(409, 'stale-attempt')
    if (Date.parse(report.startedAt) + maxSessionMs <= Date.now())
      throw new Problem(410, 'session-expired')
  }
  private ownerBusy(owner: string) {
    return (
      [...this.routes.values()].some((entry) => entry.owner === owner) ||
      [...this.tutors].some(([id, entry]) => entry.owner === owner && this.deps.tutor?.active(id))
    )
  }
  private stopTutor(id: string) {
    clearTimeout(this.tutors.get(id)?.expire)
    this.tutors.delete(id)
    this.deps.tutor?.close(id)
  }
  private trackTutor(
    owner: string,
    id: string,
    deadline: number,
    preparedAttempt?: string,
    findingSeq?: number,
  ) {
    const expire = setTimeout(() => this.stopTutor(id), Math.max(0, deadline - Date.now())).unref()
    const entry = { owner, expire, preparedAttempt, findingSeq }
    this.tutors.set(id, entry)
    return entry
  }
  async join(owner: string, expires: number, id: string, attemptId: string, socket: WebSocket) {
    await this.serial(owner, async () => {
      const report = await this.load(owner, id)
      this.check(report, attemptId)
      const attempt = report.attempts.at(-1)!
      if (
        attempt.status !== 'new' ||
        this.routes.has(id) ||
        !this.deps.privacyConfirmed ||
        !this.deps.assessment ||
        this.routes.size >= 100 ||
        this.ownerBusy(owner)
      ) {
        throw new Problem(409, 'route-unavailable')
      }
      const deadline = Math.min(expires, Date.parse(report.startedAt) + maxSessionMs)
      if (socket.readyState !== socket.OPEN) return
      if (deadline <= Date.now()) throw new Problem(410, 'session-expired')
      this.stopTutor(id)
      const route = new Route(report, socket, deadline, () => {
        void this.serial(owner, async () => {
          if (this.routes.get(id)?.route !== route) return
          this.routes.delete(id)
          if (attempt.status !== 'ended' && this.tutors.get(id)?.preparedAttempt === attemptId)
            this.stopTutor(id)
          await this.store.update(owner, report)
        }).catch(() => console.error('Interrupted session could not be saved.'))
      })
      attempt.status = 'streaming'
      this.routes.set(id, { owner, route })
      try {
        await this.store.update(owner, report)
      } catch {
        route.stop('storage')
        throw new Problem(503, 'storage-unavailable')
      }
      socket.resume()
      void route.open(this.deps.assessment)
    })
  }

  // Stop the grader, incorporate any matching final results and keep the practice
  // session open. All further grading requires a fresh attempt.
  async park(owner: string, id: string, attemptId: string, findingSeq?: number) {
    return this.serial(owner, async () => {
      const report = await this.load(owner, id)
      this.check(report, attemptId)
      if (findingSeq !== undefined) {
        if (
          !this.deps.tutor ||
          !tutorReviews(report, report.events).some((item) => item.seq === findingSeq)
        )
          throw new Problem(409, 'stale-finding')
        this.stopTutor(id)
      } else if (!this.deps.experimentalCues || report.mode !== 'live' || !report.arabicCues)
        throw new Problem(409, 'cues-unavailable')
      const route = this.routes.get(id)?.route
      if (route) {
        await route.finish()
        this.routes.delete(id)
        await this.store.update(owner, report)
      }
      if (report.attempts.at(-1)?.status !== 'ended') {
        if (this.tutors.get(id)?.preparedAttempt === attemptId) this.stopTutor(id)
        throw new Problem(409, 'route-unavailable')
      }
      return report
    })
  }
  async transition(owner: string, id: string, attemptId: string, retryFrom?: number, peeks = 0) {
    return this.serial(owner, async () => {
      const report = await this.load(owner, id)
      if (report.attemptId !== attemptId) throw new Problem(409, 'stale-attempt')
      if (retryFrom !== undefined) {
        this.check(report, attemptId)
        if (retryFrom < report.from || retryFrom > report.to) throw new Problem(400, 'range')
        if (report.attempts.length >= 30) throw new Problem(429, 'retry-limit')
      } else if (report.finishedAt) return report
      this.stopTutor(id)
      const current = this.routes.get(id)?.route
      if (current) {
        await current.finish()
        this.routes.delete(id)
      }
      const prev = report.attempts.at(-1)!
      if (prev.status === 'new') prev.status = 'ended'
      if (retryFrom === undefined) {
        report.finishedAt = new Date().toISOString()
        report.peeks = report.mode === 'exam' ? peeks : 0
      } else {
        const attempt = newAttempt(retryFrom, attemptId)
        report.attemptId = attempt.id
        report.attempts.push(attempt)
      }
      await this.store.update(owner, report)
      return visible(report)
    })
  }
  async dispute(owner: string, id: string, input: z.infer<typeof disputeSchema>) {
    return this.serial(owner, async () => {
      const report = await this.load(owner, id)
      const target = visible(report).events.find(
        (e) => e.seq === input.seq && e.observation === 'finding',
      )
      if (!target) throw new Problem(404, 'not-found')
      report.disputes = [...report.disputes.filter((d) => d.seq !== input.seq), input]
      if (
        this.tutors.get(id)?.findingSeq === input.seq ||
        (this.tutors.get(id)?.preparedAttempt === report.attemptId &&
          report.attempts.at(-1)?.cueSeq === input.seq)
      )
        this.stopTutor(id)
      await this.store.update(owner, report)
      return visible(report)
    })
  }
  async remove(owner: string, id: string) {
    return this.serial(owner, async () => {
      await this.load(owner, id)
      this.stopTutor(id)
      this.routes.get(id)?.route.stop('deleted')
      this.routes.delete(id)
      await this.store.remove(owner, id)
    })
  }
  async logout(owner: string) {
    return this.serial(owner, async () => {
      for (const [id, active] of this.routes)
        if (active.owner === owner) {
          active.route.stop('logout')
          this.routes.delete(id)
        }
      for (const [id, entry] of this.tutors) if (entry.owner === owner) this.stopTutor(id)
      await this.store.logout(owner)
    })
  }

  // One billable silent connection can accompany this specific grading route.
  // Reserve under the owner lock, then release it before awaiting the network.
  async prepareTutor(owner: string, expires: number, id: string, attemptId: string, sdp: string) {
    const { entry, answer, deadline } = await this.serial(owner, async () => {
      const report = await this.load(owner, id)
      this.check(report, attemptId)
      const live = this.routes.get(id)
      const tutor = this.deps.tutor
      if (
        !this.deps.experimentalCues ||
        !report.fastCues ||
        !report.arabicCues ||
        report.mode !== 'live' ||
        !tutor?.prepare ||
        !tutor.speak ||
        !live ||
        live.owner !== owner ||
        live.preparationUsed ||
        !live.route.listening ||
        report.attempts.at(-1)?.status !== 'streaming' ||
        tutor.active(id)
      )
        throw new Problem(409, 'cue-unavailable')
      const deadline = Math.min(expires, Date.parse(report.startedAt) + maxSessionMs)
      if (deadline <= Date.now()) throw new Problem(410, 'session-expired')
      live.preparationUsed = true
      const entry = this.trackTutor(owner, id, deadline, attemptId)
      return { entry, answer: tutor.prepare(tutorContext(report), sdp), deadline }
    })
    try {
      const result = await answer
      if (this.tutors.get(id) !== entry || Date.now() >= deadline) throw new Error()
      return result
    } catch {
      if (this.tutors.get(id) === entry) this.stopTutor(id)
      throw new Problem(503, 'tutor-unavailable')
    }
  }

  async closePreparedTutor(owner: string, id: string, attemptId: string) {
    return this.serial(owner, async () => {
      const report = await this.load(owner, id)
      if (report.attemptId !== attemptId) return
      // A close can race the initial SDP POST. Do not allow it to reopen.
      const live = this.routes.get(id)
      if (live?.owner === owner) live.preparationUsed = true
      if (this.tutors.get(id)?.preparedAttempt === attemptId) this.stopTutor(id)
    })
  }

  private async reserveCue(owner: string, report: Report, cueSeq: number) {
    const attempt = report.attempts.at(-1)!
    if (
      !this.deps.experimentalCues ||
      !report.arabicCues ||
      report.mode !== 'live' ||
      attempt.status !== 'ended' ||
      attempt.cueSeq !== undefined ||
      report.disputes.some((d) => d.seq === cueSeq)
    )
      throw new Problem(409, 'cue-unavailable')
    const cue = arabicCue({ ...report, from: attempt.from }, report.events)
    if (!cue || cue.seq !== cueSeq) throw new Problem(409, 'stale-cue')
    // Persist one reservation before the authenticated voice instruction.
    attempt.cueSeq = cueSeq
    await this.store.update(owner, report)
    return cue.phrases.join(' ')
  }

  async speakTutor(owner: string, id: string, attemptId: string, cueSeq: number) {
    return this.serial(owner, async () => {
      const report = await this.load(owner, id)
      this.check(report, attemptId)
      const tutor = this.deps.tutor
      const entry = this.tutors.get(id)
      if (
        !report.fastCues ||
        this.routes.has(id) ||
        entry?.preparedAttempt !== attemptId ||
        entry.owner !== owner ||
        !tutor?.speak ||
        !tutor.active(id)
      )
        throw new Problem(409, 'cue-unavailable')
      const text = await this.reserveCue(owner, report, cueSeq)
      if (this.tutors.get(id) !== entry || tutor !== this.deps.tutor)
        throw new Problem(409, 'tutor-unavailable')
      try {
        tutor.speak(id, attemptId, text)
      } catch {
        this.stopTutor(id)
        throw new Problem(503, 'tutor-unavailable')
      }
    })
  }

  async startTutor(
    owner: string,
    expires: number,
    id: string,
    attemptId: string,
    sdp: string,
    cueSeq?: number,
    findingSeq?: number,
  ) {
    return this.serial(owner, async () => {
      const report = await this.load(owner, id)
      this.check(report, attemptId)
      const tutor = this.deps.tutor
      if (!tutor) throw new Problem(503, 'tutor-unavailable')
      if (report.mode === 'exam' || this.ownerBusy(owner)) {
        throw new Problem(409, 'route-unavailable')
      }
      const context = tutorContext(report)
      if (cueSeq !== undefined && findingSeq !== undefined)
        throw new Problem(400, 'conflicting-tutor-mode')
      const review =
        findingSeq === undefined
          ? undefined
          : tutorReviews(report, report.events).find((item) => item.seq === findingSeq)?.review
      if (findingSeq !== undefined && (!review || report.attempts.at(-1)?.status !== 'ended'))
        throw new Problem(409, 'stale-finding')
      let cueText: string | undefined
      if (cueSeq !== undefined) {
        if (report.fastCues) throw new Problem(409, 'cue-unavailable')
        cueText = await this.reserveCue(owner, report, cueSeq)
        if (tutor !== this.deps.tutor) throw new Problem(409, 'tutor-unavailable')
      }
      const finding = report.events.findLast(
        (e) =>
          e.attemptId === attemptId &&
          e.observation === 'finding' &&
          e.decision === 'interrupt' &&
          !report.disputes.some((d) => d.seq === e.seq),
      )
      this.stopTutor(id)
      const deadline = Math.min(expires, Date.parse(report.startedAt) + maxSessionMs)
      this.trackTutor(owner, id, deadline, undefined, findingSeq)
      try {
        const answer = await tutor.open(
          context,
          sdp,
          cueText || review ? undefined : finding,
          cueText,
          review,
        )
        if (!this.tutors.has(id) || Date.now() >= deadline) throw new Problem(410, 'session-expired')
        return answer
      } catch {
        this.stopTutor(id)
        throw new Problem(503, 'tutor-unavailable')
      }
    })
  }
  async tutorStatus(owner: string, id: string) {
    await this.load(owner, id)
    return this.deps.tutor?.status(id) ?? { active: false }
  }
  async closeTutor(owner: string, id: string) {
    await this.load(owner, id)
    if (!this.tutors.get(id)?.preparedAttempt) this.stopTutor(id)
  }
  async shutdown() {
    clearInterval(this.sweep)
    for (const entry of this.routes.values()) entry.route.stop('shutdown')
    for (const id of this.tutors.keys()) this.stopTutor(id)
    await Promise.all(this.locks.values())
    await this.deps.store?.close()
  }
}
