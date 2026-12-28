import { useEffect, useRef, useState } from 'react'
import { api, type Observation, type Session } from '../../contracts/client.ts'
import { tutorReviews } from '../../shared/tutor-review.ts'
import { arabicCue, type ArabicCue } from '../../shared/arabic-cue.ts'
import { startTutor, type Tutor } from './live.ts'
import { Microphone, Playback, level, signalPause } from './audio.ts'
import { CoachTiming, receipt, RepeatDetector } from './coach-turn.ts'
import { wav } from './pcm.ts'
import type { Settings, Practice, Take } from './preferences.ts'

type Phase =
  | 'idle'
  | 'opening'
  | 'check'
  | 'connecting'
  | 'recording'
  | 'coaching'
  | 'paused'
  | 'boundary'
  | 'finalizing'
  | 'complete'
type Run = {
  id: string
  start: number
  parent?: string
  peeks: number
  ayah: number
  options: Settings
  takes: Take[]
  audio: Int16Array[][]
  session?: Session
  mic?: Microphone
  socket?: ReturnType<typeof api.stream>
  packet: Int16Array[]
  events: Observation[]
  ms: number
  online: boolean
  lastSound: number
  expire?: number
  arabicCues?: boolean
  fastCues?: boolean
  detector?: RepeatDetector
  lead?: Int16Array[]
  voice?: 'preparing' | 'ready' | 'unavailable'
  timings: CoachTiming[]
  cue?: ArabicCue & { status: 'checking' | 'connecting' | 'speaking' | 'error' | 'closed' }
  announcement?: Tutor
  cueTimer?: number
  findingAt?: number
  stopSignal?: () => void
  drainUntil?: number
  nextCue?: ArabicCue
}
const uuid = () => crypto.randomUUID()
const blank = (): Run => ({
  id: uuid(),
  start: Date.now(),
  peeks: 0,
  ayah: 1,
  options: null!,
  takes: [],
  audio: [],
  events: [],
  timings: [],
  ms: 0,
  packet: [],
  online: false,
  lastSound: 0,
})
export type Issue =
  | 'mic'
  | 'quiet'
  | 'lost'
  | 'network'
  | 'playback'
  | 'limit'
  | 'unsupported'
  | 'expired'
  | 'withdrawn'
  | null
export function usePractice(save: (p: Practice) => void) {
  const [first] = useState(blank)
  const run = useRef<Run>(first)
  const player = useRef(new Playback())
  const [phase, setPhase] = useState<Phase>('idle')
  const phaseRef = useRef<Phase>('idle')
  const move = (p: Phase) => {
    phaseRef.current = p
    setPhase(p)
  }
  const [issue, warn] = useState<Issue>(null)
  const [energy, setEnergy] = useState(0)
  const [playing, setPlaying] = useState<string>()
  const [, tick] = useState(0)
  function refresh() {
    tick((v) => v + 1)
  }
  function silence() {
    player.current.stop()
    setPlaying(undefined)
  }
  function cancelPending(r: Run) {
    clearTimeout(r.cueTimer)
    r.cueTimer = undefined
    r.nextCue = undefined
    r.findingAt = undefined
  }
  function release() {
    const r = run.current
    cancelPending(r)
    r.mic?.stop()
    r.mic = undefined
    r.lead = undefined
    r.packet = []
    setEnergy(0)
  }
  function stopCue() {
    const r = run.current
    const tutor = r.announcement
    if (r.cue) {
      if (phaseRef.current === 'coaching') r.timings.at(-1)?.cancel()
      r.drainUntil = performance.now() + 300
    }
    r.announcement = undefined
    r.voice = undefined
    r.detector = undefined
    r.cue = undefined
    cancelPending(r)
    r.stopSignal?.()
    r.stopSignal = undefined
    tutor?.close()
  }
  function skipCue() {
    if (phaseRef.current !== 'coaching') return
    stopCue()
    release()
    move('paused')
  }
  function reset() {
    stopCue()
    const old = run.current
    silence()
    release()
    clearTimeout(old.expire)
    old.socket?.close()
    old.audio = []
    run.current = blank()
    warn(null)
    move('idle')
  }
  function pause(boundary = false) {
    const r = run.current
    stopCue()
    release()
    if (boundary) r.socket?.boundary(r.ayah)
    r.socket?.pause()
    if (issue === 'quiet') warn(null)
    move(boundary ? 'boundary' : 'paused')
  }
  function interrupt(reason: Issue) {
    const r = run.current
    silence()
    if (phaseRef.current === 'complete') {
      r.audio = []
      refresh()
      return
    }
    if (['idle', 'finalizing'].includes(phaseRef.current)) return
    if (!r.takes.length && !r.session) {
      reset()
      warn(reason)
      return
    }
    stopCue()
    pause()
    r.socket?.close()
    r.socket = undefined
    warn(reason)
  }
  useEffect(() => {
    const hide = () => {
      if (document.hidden) interrupt('lost')
    }
    const offline = () => {
      if (run.current.online) interrupt('network')
    }
    const leave = () => {
      reset()
    }
    document.addEventListener('visibilitychange', hide)
    window.addEventListener('offline', offline)
    window.addEventListener('pagehide', leave)
    return () => {
      document.removeEventListener('visibilitychange', hide)
      window.removeEventListener('offline', offline)
      window.removeEventListener('pagehide', leave)
      leave()
    }
  }, [])
  async function finish() {
    if (['idle', 'finalizing', 'complete'].includes(phaseRef.current)) return
    const r = run.current
    release()
    silence()
    stopCue()
    if (issue === 'quiet') warn(null)
    move('finalizing')
    clearTimeout(r.expire)
    const socket = r.socket
    r.socket = undefined
    if (r.online && r.session) {
      try {
        r.session = await api.finish(r.session, r.peeks)
        r.events = r.session.events
      } catch {
        if (r === run.current) warn('network')
      } finally {
        socket?.close()
      }
      if (r !== run.current) return
    } else if (!r.online && r.ms) {
      const { surah, from, to, mode } = r.options
      save({
        id: r.id,
        parent: r.parent,
        surah,
        from,
        to,
        mode,
        date: r.start,
        takes: r.takes.filter((t) => t.ms > 0),
        peeks: r.peeks,
      })
    }
    if (!r.ms && !r.session) {
      reset()
      return
    }
    r.expire = window.setTimeout(
      () => {
        if (run.current === r) {
          silence()
          r.audio = []
          warn('expired')
        }
      },
      5 * 60 * 1000,
    )
    move('complete')
  }
  function take(ayah: number) {
    const r = run.current
    r.ayah = ayah
    const previous = r.takes.findLast((t) => t.through === ayah || t.ayah === ayah)
    r.takes.push({
      id: r.session?.attemptId ?? uuid(),
      parent: previous?.id ?? (!r.takes.length ? r.parent : undefined),
      ayah,
      through: ayah,
      ms: 0,
    })
    r.audio.push([])
  }
  function navigate(ayah: number) {
    const r = run.current
    r.ayah = ayah
    const t = r.takes.at(-1)
    if (t && phaseRef.current === 'recording') t.through = ayah
    refresh()
  }
  // A prepared peer only receives digital silence. It never takes ownership
  // of the microphone, even with local interruption detection enabled.
  function voice(r: Run, session: Session, confirmation?: Promise<boolean>) {
    const prepared = !confirmation
    const current = () =>
      r === run.current &&
      r.session?.attemptId === session.attemptId &&
      !document.hidden &&
      !!r.arabicCues &&
      r.options.mode === 'live' &&
      ((prepared && phaseRef.current === 'recording' && !!r.mic) ||
        (phaseRef.current === 'coaching' && !!r.cue && !r.socket && (prepared || !r.mic)))
    if (prepared) r.voice = 'preparing'
    try {
      const peer = startTutor({
        sessionId: session.id,
        attemptId: session.attemptId,
        prepared,
        cueConfirmed: confirmation,
        cueSeq: prepared ? undefined : r.cue?.seq,
        cuePhrases: prepared ? undefined : r.cue?.phrases,
        active: current,
        onReady() {
          if (current()) {
            r.voice = 'ready'
            refresh()
          }
        },
        onFirstAudio() {
          if (current() && phaseRef.current === 'coaching') r.timings.at(-1)?.mark('audio')
        },
        onStatus(status, delay) {
          if (!current()) return
          if (status === 'closed' || status === 'error') {
            r.announcement = undefined
            r.voice = 'unavailable'
            if (phaseRef.current === 'recording' || (prepared && r.cue?.status === 'checking'))
              return refresh()
            if (status === 'closed' && r.cue?.status === 'speaking' && r.fastCues) {
              return repeat(r)
            }
            endCue(r, status === 'error' || r.cue?.status !== 'speaking')
          } else if (r.cue && (status === 'speaking' || status === 'connecting')) {
            r.timings.at(-1)?.mark(status === 'speaking' ? 'playback' : 'request', delay)
            r.cue.status = status
            refresh()
          }
        },
        onAction: () => {},
      })
      r.announcement = peer
    } catch {
      r.voice = 'unavailable'
      if (!prepared) endCue(r, true)
    }
  }
  function endCue(r: Run, error: boolean) {
    if (run.current !== r || phaseRef.current !== 'coaching') return
    const peer = r.announcement
    r.announcement = undefined
    r.detector = undefined
    r.drainUntil = performance.now() + 300
    if (r.cue) r.cue.status = error ? 'error' : 'closed'
    move('paused')
    release()
    peer?.close()
  }
  function repeat(r: Run) {
    if (
      run.current !== r ||
      phaseRef.current !== 'coaching' ||
      !r.fastCues ||
      !r.mic ||
      !r.session ||
      r.cue?.status !== 'speaking' ||
      document.hidden
    )
      return
    if (r.takes.length >= 30) {
      endCue(r, false)
      warn('limit')
      return
    }
    // Stop all output before starting the next grading route. Never reopen
    // a stopped microphone. Only post-drain blocks can enter the new attempt.
    stopCue()
    setEnergy(0)
    r.drainUntil = performance.now() + 180
    r.lead = []
    void route(true)
  }
  function announce(r: Run, session: Session, requested: ArabicCue) {
    const timing = new CoachTiming(
      r.findingAt ?? performance.now(),
      requested.location.ayah,
      requested.location.word,
      r.voice === 'ready',
    )
    r.timings.push(timing)
    const socket = r.socket
    r.socket = undefined
    if (r.fastCues) {
      cancelPending(r)
      r.packet = []
      r.detector = new RepeatDetector()
      setEnergy(0)
    } else release()
    socket?.pause()
    move('coaching')
    warn(null)
    const prompt: NonNullable<Run['cue']> = { ...requested, status: 'checking' }
    r.cue = prompt
    r.ayah = prompt.location.ayah
    timing.mark('pause')
    r.stopSignal = signalPause()
    const current = () =>
      run.current === r &&
      r.cue === prompt &&
      phaseRef.current === 'coaching' &&
      r.session?.attemptId === session.attemptId &&
      (!r.mic || r.fastCues) &&
      !r.socket &&
      !document.hidden
    async function verify() {
      try {
        const report = await api.park(session)
        if (!current()) return false
        if (report.id !== session.id || report.attemptId !== session.attemptId) {
          skipCue()
          return false
        }
        r.session = report
        r.events = report.events
        const fresh = arabicCue({ ...report, from: report.attempts.at(-1)!.from }, report.events)
        if (
          !current() ||
          report.finishedAt ||
          !report.arabicCues ||
          !!report.fastCues !== !!r.fastCues ||
          fresh?.seq !== prompt.seq ||
          fresh.text !== prompt.text ||
          fresh.detail !== prompt.detail ||
          fresh.phrases.join(' ') !== prompt.phrases.join(' ') ||
          report.disputes.some((d) => d.seq === prompt.seq)
        ) {
          skipCue()
          return false
        }
        return true
      } catch {
        if (current()) endCue(r, true)
        return false
      } finally {
        socket?.close()
      }
    }
    const confirmation = verify()
    if (r.fastCues) {
      void confirmation.then((ok) => {
        if (!ok || !current()) return
        if (!r.announcement || r.voice === 'unavailable') return endCue(r, true)
        prompt.status = 'connecting'
        refresh()
        r.announcement.speak(prompt.seq, prompt.phrases)
      })
    } else voice(r, session, confirmation)
  }
  function checkCue(r: Run, session: Session, ended = false, reportedAtMs?: number) {
    if (!r.arabicCues || !session.arabicCues || phaseRef.current !== 'recording' || document.hidden)
      return
    const proposed = arabicCue({ ...session, from: session.attempts.at(-1)!.from }, r.events)
    if (!proposed) return cancelPending(r)
    r.findingAt ??= receipt(reportedAtMs)
    r.nextCue = proposed
    // One result can contain a batch of letter and Tajweed messages. Allow
    // them to settle without waiting for silence, more PCM or an ayah end.
    // Later events cannot keep pushing the deadline back.
    if (r.cueTimer !== undefined && !ended) return
    clearTimeout(r.cueTimer)
    const fire = () => {
      r.cueTimer = undefined
      if (
        r !== run.current ||
        r.session?.attemptId !== session.attemptId ||
        phaseRef.current !== 'recording' ||
        document.hidden ||
        !r.nextCue
      )
        return
      announce(r, session, r.nextCue)
    }
    if (ended) fire()
    else r.cueTimer = window.setTimeout(fire, 40)
  }
  function capture(samples: Int16Array) {
    const r = run.current
    const power = level(samples)
    if (phaseRef.current === 'check') {
      setEnergy(power)
      return
    }
    if (phaseRef.current === 'coaching') {
      if (r.detector?.observe(power, r.cue?.status === 'speaking')) repeat(r)
      else if (r.detector?.refreshMeter) setEnergy(power)
      return
    }
    if (r.lead && phaseRef.current === 'connecting' && performance.now() >= (r.drainUntil ?? 0)) {
      // At most 360 ms after output has drained. The grader admits a bounded
      // burst at startup. Never forward any blocks from the coaching phase.
      if (r.lead.length >= 18) r.lead.shift()
      r.lead.push(samples)
      return
    }
    if (phaseRef.current !== 'recording' || performance.now() < (r.drainUntil ?? 0)) return
    const active = r.takes.at(-1)!
    if (power > 0.08) r.lastSound = r.ms
    r.audio.at(-1)!.push(samples)
    r.ms += 20
    active.ms += 20
    if (r.ms % 80 === 0) {
      setEnergy(power)
      warn(r.ms - r.lastSound > 2500 ? 'quiet' : null)
      refresh()
    }
    if (r.online && r.socket) {
      r.packet.push(samples)
      if (r.packet.length === 10) {
        const packet = wav(r.packet)
        r.packet = []
        r.socket.send(packet)
      }
    }
    if (r.ms >= 15 * 60 * 1000) {
      warn('limit')
      void finish()
    }
  }
  async function open(after: () => void) {
    const r = run.current
    const drained = Math.max(player.current.drainTime, r.drainUntil ?? 0)
    silence()
    release()
    warn(null)
    move('opening')
    const mic = (r.mic = new Microphone(
      (block) => {
        if (r === run.current && r.mic === mic) capture(block)
      },
      () => {
        if (r === run.current && r.mic === mic) interrupt('lost')
      },
    ))
    try {
      await mic.open()
      // Opening the device is gesture-bound. Discard input until the previous
      // speaker output has drained, so it never reaches the grading route.
      const rest = drained - performance.now()
      if (rest > 0) await new Promise((resolve) => setTimeout(resolve, rest))
      if (r === run.current && r.mic === mic) after()
    } catch (e) {
      if (r !== run.current || r.mic !== mic) return
      interrupt(e instanceof Error && e.message === 'unsupported' ? 'unsupported' : 'mic')
    }
  }
  async function route(retry = false) {
    const r = run.current
    const mic = r.mic
    if (!r.online || (r.socket && !retry)) {
      if (!r.takes.length || retry || r.ayah !== r.takes.at(-1)?.through) take(r.ayah)
      r.socket?.resume()
      move('recording')
      return
    }
    stopCue()
    move('connecting')
    const old = r.socket
    r.socket = undefined
    const { surah, mode, to, coach } = r.options
    const active = () => r === run.current && r.mic === mic && phaseRef.current === 'connecting'
    try {
      const session = r.session
        ? await api.retry(r.session, r.ayah)
        : await api.start({
            surah,
            mode,
            from: r.ayah,
            to,
            language: coach,
            consent: true,
            ...(r.arabicCues ? { arabicCues: true as const } : {}),
            ...(r.fastCues ? { fastCues: true as const } : {}),
          })
      if (!active()) {
        void api.finish(session).catch(() => {})
        return
      }
      r.session = session
      r.events = [...session.events]
      const socket = (r.socket = api.stream(session, {
        ready: () => {
          if (active() && socket === r.socket) {
            take(r.ayah)
            r.lastSound = r.ms
            warn(null)
            move('recording')
            const start = r.lead
            r.lead = undefined
            if (start) for (const block of start) capture(block)
            if (
              r.fastCues &&
              session.fastCues &&
              session.arabicCues &&
              r.mic &&
              !document.hidden &&
              phaseRef.current === 'recording'
            )
              voice(r, session)
          }
        },
        event: (e, reportedAtMs) => {
          if (socket !== r.socket || r !== run.current || e.attemptId !== session.attemptId) return
          if (e.observation === 'aligned' || e.observation === 'heard')
            r.events = r.events.filter((prior) => prior.observation !== e.observation)
          if (e.observation === 'unassessed')
            r.events = r.events.filter((prior) => prior.observation !== 'aligned')
          r.events.push(e)
          if (e.observation !== 'aligned' && e.observation !== 'heard')
            checkCue(r, session, false, reportedAtMs)
          if (e.observation === 'aligned' && phaseRef.current === 'recording') navigate(e.location.ayah)
          else refresh()
        },
        ended: () => {
          if (r !== run.current || socket !== r.socket) return
          r.socket = undefined
          if (r.arabicCues && r.nextCue && phaseRef.current === 'recording') {
            checkCue(r, session, true)
          } else void finish()
        },
        lost: () => {
          if (r === run.current && socket === r.socket) interrupt('network')
        },
      }))
    } catch {
      if (active()) interrupt('network')
    } finally {
      old?.close()
    }
  }
  function start(
    options: Settings,
    ayah: number,
    online: boolean,
    check: boolean,
    parent?: string,
    arabicCues = false,
    fastCues = false,
  ) {
    reset()
    const r = run.current
    Object.assign(r, {
      options,
      ayah,
      online,
      parent,
      arabicCues: online && options.mode === 'live' && arabicCues,
      fastCues: online && options.mode === 'live' && arabicCues && fastCues,
    })
    r.expire = window.setTimeout(
      () => {
        if (run.current === r) {
          warn('limit')
          void finish()
        }
      },
      15 * 60 * 1000,
    )
    void open(() => {
      if (check) move('check')
      else void route()
    })
  }
  function resume(retry = false, ayah = run.current.ayah) {
    if (phaseRef.current === 'coaching') return
    if (run.current.cue) stopCue()
    const r = run.current
    if (r.fastCues || r.takes.at(-1)?.through !== ayah || (r.online && !r.socket)) retry = true
    r.ayah = ayah
    if (r.takes.length >= 30 && retry) {
      warn('limit')
      return
    }
    if (r.mic && phaseRef.current === 'recording') {
      r.packet = []
      r.socket?.pause()
      void route(true)
    } else void open(() => void route(retry))
  }
  function play(source: string | number) {
    if (!['paused', 'boundary', 'complete', 'idle'].includes(phaseRef.current)) return
    if (playing === String(source)) {
      silence()
      return
    }
    const audio = typeof source === 'string' ? source : run.current.audio[source]
    if (!audio?.length) return
    setPlaying(String(source))
    player.current.play(audio, (error) => {
      setPlaying(undefined)
      if (error) warn('playback')
    })
  }
  const r = run.current
  return {
    r,
    phase,
    issue,
    energy,
    playing,
    play,
    silence,
    skipCue,
    repeat: () => repeat(run.current),
    pause,
    reset,
    start,
    resume,
    finish,
    navigate,
    checked: () => route(),
    peek: () => {
      r.peeks++
      refresh()
    },
    async closeRoute(findingSeq?: number) {
      const session = r.session
      if (!session || r.mic || run.current !== r || !['paused', 'boundary'].includes(phaseRef.current))
        return false
      const socket = r.socket
      r.socket = undefined
      try {
        if (findingSeq === undefined) return true
        // Finalize matching late corrections before starting a question.
        // An explicit pause is not a lost route or an assessment gap.
        const report = await api.park(session, findingSeq)
        if (
          r !== run.current ||
          r.mic ||
          r.session?.attemptId !== session.attemptId ||
          !['paused', 'boundary'].includes(phaseRef.current) ||
          report.id !== session.id ||
          report.attemptId !== session.attemptId ||
          report.finishedAt
        )
          return false
        r.session = report
        r.events = report.events
        const active = tutorReviews(report, report.events).some((item) => item.seq === findingSeq)
        if (!active && r.cue?.seq === findingSeq) stopCue()
        refresh()
        return active
      } finally {
        socket?.close()
      }
    },
    withdraw: () => {
      r.socket?.close()
      r.socket = undefined
      warn('withdrawn')
      void finish()
    },
  }
}
export type Studio = ReturnType<typeof usePractice>
