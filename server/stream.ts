import type { TutorReview } from '../shared/tutor-review.ts'
import { validWav } from '../shared/wav.ts'
import type { WebSocket } from 'ws'
import { assessmentEventSchema, type AssessmentEvent, type Session } from '../shared/events.ts'
import { inRange } from '../shared/policy.ts'
import { controlSchema, type Report } from './schema.ts'

export interface Assessment {
  start(): Promise<void>
  audio(wav: Uint8Array): void
  finish(): Promise<void>
  dispose(): void
  boundary(ayah: number): void
}
type AssessmentSession = Session & { arabicCues?: boolean }
export type AssessmentFactory = (
  session: AssessmentSession,
  handlers: {
    onEvent: (event: AssessmentEvent) => void
    onError: (reason: string) => void
    onEnded: () => void
  },
) => Assessment
export interface Tutor {
  open(
    session: Session,
    sdp: string,
    finding?: AssessmentEvent,
    cue?: string,
    review?: TutorReview,
  ): Promise<{ sdp: string }>
  prepare?(session: Session, sdp: string): Promise<{ sdp: string }>
  speak?(sessionId: string, attemptId: string, cue: string): void
  close(sessionId: string): void
  active(sessionId: string): boolean
  status(sessionId: string): { active: boolean; action?: 'retry' | 'reference' }
}

const position = (e: AssessmentEvent) => e.location.ayah * 1000 + e.location.word
export const maxSessionMs = 15 * 60_000

/** One private, bounded grading route. This class never plays audio or retains WAV data. */
export class Route {
  private phase: 'opening' | 'ready' | 'paused' | 'finishing' | 'closed' = 'opening'
  private seq = 0
  private lastSignal = Date.now()
  private wireTime = 0
  private nextControl = 0
  private upstream?: Assessment
  private timer?: NodeJS.Timeout
  private lastEventSeq = 0
  private finalError = false

  constructor(
    readonly report: Report,
    private readonly socket: WebSocket,
    private readonly deadline: number,
    private readonly onClosed: () => void,
  ) {
    socket.on('message', (data, binary) => {
      try {
        if (!Buffer.isBuffer(data)) return this.stop('packet')
        this.packet(data, binary)
      } catch {
        this.stop('packet')
      }
    })
    socket.on('close', () => this.stop('disconnect'))
    socket.on('error', () => this.stop('disconnect'))
  }

  private get attempt() {
    return this.report.attempts.at(-1)!
  }
  get listening() {
    return this.phase === 'ready' && this.socket.readyState === this.socket.OPEN
  }
  private get context(): AssessmentSession {
    const { id, attemptId, language, mode, surah, to } = this.report
    return {
      id,
      attemptId,
      language,
      mode,
      surah,
      from: this.attempt.from,
      to,
      ...(this.report.arabicCues ? { arabicCues: true } : {}),
    }
  }

  async open(factory: AssessmentFactory) {
    if (this.phase !== 'opening') return
    this.timer = setInterval(() => {
      const now = Date.now()
      const limit = this.phase === 'opening' ? 12_000 : 60_000
      if (now >= this.deadline || now - this.lastSignal >= limit) this.stop('timeout')
    }, 1000).unref()
    try {
      this.upstream = factory(this.context, {
        onEvent: (event) => this.accept(event),
        onError: () => {
          if (this.phase === 'finishing') this.finalError = true
          else this.stop('upstream')
        },
        onEnded: () => {
          if (this.phase === 'ready' || this.phase === 'paused') {
            if (!this.send({ type: 'ended', attemptId: this.report.attemptId })) return
            this.close()
            this.onClosed()
          }
        },
      })
      await this.upstream.start()
      if (this.phase !== 'opening') return
      this.phase = 'ready'
      this.lastSignal = Date.now()
      this.send({ type: 'ready', attemptId: this.report.attemptId })
    } catch {
      this.stop('upstream')
    }
  }

  private send(frame: unknown) {
    if (this.socket.readyState !== this.socket.OPEN || this.socket.bufferedAmount > 64 * 1024) {
      this.stop('backpressure')
      return false
    }
    this.socket.send(JSON.stringify(frame))
    return true
  }

  private accept(raw: AssessmentEvent) {
    const reportedAtMs = Date.now()
    if (this.phase === 'closed' || this.phase === 'opening') return
    const parsed = assessmentEventSchema.safeParse(raw)
    if (!parsed.success) return
    const event = parsed.data
    const report = this.report
    if (
      event.provider !== 'nabr' ||
      event.sessionId !== report.id ||
      event.attemptId !== report.attemptId ||
      !inRange(this.context, event.location) ||
      event.evidence.pending?.some((location) => !inRange(this.context, location)) ||
      event.seq <= this.lastEventSeq
    )
      return
    this.lastEventSeq = event.seq
    event.seq = ++report.lastSeq
    if (event.observation === 'dismissed') {
      for (const prior of report.events) {
        if (prior.observation !== 'finding' || prior.attemptId !== event.attemptId) continue
        const affected =
          event.reason === 'restart'
            ? position(prior) >= position(event)
            : position(prior) === position(event)
        if (affected) {
          prior.decision = 'ignore'
          prior.reason = event.reason
        }
      }
    }
    // Keep replaceable alignment updates ephemeral. History stores assessment evidence only.
    if (event.observation !== 'heard' && event.observation !== 'aligned') {
      if (report.events.length >= 512) return this.stop('event-limit')
      report.events.push(event)
    }
    if (this.phase === 'finishing' || report.mode === 'exam') return
    this.send({
      type: 'event',
      event,
      ...(report.mode === 'live' && report.arabicCues && event.observation === 'finding'
        ? { reportedAtMs }
        : {}),
    })
  }

  private packet(data: Buffer, binary: boolean) {
    if (this.phase === 'closed' || this.phase === 'finishing') return
    const now = Date.now()
    if (now >= this.deadline) return this.stop('timeout')
    if (binary) {
      if (
        this.phase !== 'ready' ||
        data.length !== 6448 ||
        data.readUInt32BE(0) !== ++this.seq ||
        !validWav(data.subarray(4))
      )
        return this.stop('packet')
      // Two frames may bunch on the network. Reject sustained faster-than-real-time uploads.
      this.wireTime = Math.max(now, this.wireTime) + 200
      if (this.wireTime > now + 600 || this.report.durationMs >= maxSessionMs) return this.stop('rate')
      this.attempt.durationMs += 200
      this.report.durationMs += 200
      this.lastSignal = now
      this.upstream!.audio(data.subarray(4))
      return
    }
    if (data.length > 256) return this.stop('packet')
    const message = controlSchema.parse(JSON.parse(data.toString('utf8')))
    if (message.seq !== ++this.seq) return this.stop('sequence')
    if (message.type === 'cancel') return this.stop('cancel')
    if (this.phase === 'opening') return this.stop('early')
    this.nextControl = Math.max(this.nextControl, now) + 100
    if (this.nextControl > now + 1000) return this.stop('rate')
    this.lastSignal = now
    if (message.type === 'pause') this.phase = 'paused'
    if (message.type === 'resume') this.phase = 'ready'
    if (message.type === 'boundary') {
      if (message.ayah < this.attempt.from || message.ayah > this.report.to) return this.stop('range')
      this.upstream!.boundary(message.ayah)
    }
  }

  async finish() {
    if (this.phase === 'closed' || this.phase === 'finishing') return
    const started = this.phase !== 'opening'
    this.phase = 'finishing'
    let timeout: NodeJS.Timeout | undefined
    try {
      if (started)
        await Promise.race([
          this.upstream!.finish(),
          new Promise((_, reject) => {
            timeout = setTimeout(() => reject(new Error('timeout')), 2500)
          }),
        ])
      this.close(this.finalError ? 'upstream' : started ? undefined : 'early')
    } catch {
      this.close('timeout')
    } finally {
      clearTimeout(timeout)
    }
  }

  stop(reason: string) {
    if (this.phase === 'closed' || this.phase === 'finishing') return
    this.close(reason)
    this.onClosed()
  }

  private close(reason?: string) {
    this.phase = 'closed'
    clearInterval(this.timer)
    this.upstream?.dispose()
    this.attempt.status = reason ? 'interrupted' : 'ended'
    if (reason) {
      const { id, attemptId, surah, from } = this.context
      const location = this.report.events.findLast((e) => e.attemptId === attemptId)?.location
      this.report.events.push({
        v: 1,
        sessionId: id,
        attemptId,
        seq: ++this.report.lastSeq,
        timeMs: this.attempt.durationMs,
        location: location ?? { surah, ayah: from, word: 1 },
        observation: 'unassessed',
        provider: 'nabr',
        pause: 'unknown',
        evidence: { code: 'stream-gap' },
        decision: 'defer',
        reason,
      })
      if (this.socket.readyState === this.socket.OPEN && this.socket.bufferedAmount < 65536) {
        this.socket.send(JSON.stringify({ type: 'lost', reason }))
      }
    }
    this.socket.close(reason ? 1011 : 1000)
  }
}
