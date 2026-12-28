import { api } from '../../contracts/client.ts'
import { CueAudio } from './cue-audio.ts'
export { matchesCue } from './cue-audio.ts'

export type TutorStatus = 'connecting' | 'listening' | 'speaking' | 'closed' | 'error'
export interface TutorOptions {
  sessionId: string
  attemptId: string
  /** Only the sequence travels to our server. Local text gates playback. */
  findingSeq?: number
  cueSeq?: number
  cueText?: string
  cuePhrases?: string[]
  /** A separate opt-in keeps one silent, billable WebRTC session ready for this attempt. */
  prepared?: boolean
  onReady?: () => void
  onFirstAudio?: () => void
  /** Prepare the local offer while Nabr finishes. Never send it before approval. */
  cueConfirmed?: Promise<boolean>
  /** Check the active attempt, non-exam mode and stopped grading route. */
  active: () => boolean
  onStatus: (status: TutorStatus, outputDelayMs?: number) => void
  onAction: (action: 'retry' | 'reference') => void
}
export interface Tutor {
  close(): void
  speak(seq: number, phrases: string[]): void
}

// The two routes share only signaling and teardown. A cue uses synthetic
// silence. Voluntary questions require a separate microphone consent gesture.
export function startTutor(options: TutorOptions): Tutor {
  const session = { id: options.sessionId, attemptId: options.attemptId }
  const oneShot = options.cueSeq !== undefined || !!options.prepared
  let pending: { seq: number; phrases: string[] } | undefined
  let requested = false
  let authorized = false
  const script = options.cuePhrases ?? [options.cueText ?? '']
  const valid = (parts: string[]) =>
    parts.length > 0 &&
    parts.length <= 2 &&
    parts.every((p) => !!p.trim()) &&
    parts.join(' ').length <= 300
  let cue: CueAudio | undefined
  let closed = false
  let released = false
  let ready = false
  let posted = false
  let peer: RTCPeerConnection | undefined
  let channel: RTCDataChannel | undefined
  let media: MediaStream | undefined
  let remote: MediaStreamTrack | undefined
  let poll: ReturnType<typeof setTimeout> | undefined
  const audio = new Audio()
  audio.setAttribute('playsinline', '')
  const current = () => !closed && options.active() && !document.hidden
  const guard = setInterval(() => {
    if (!current()) close()
  }, 100)
  let watchdog = setTimeout(() => close(true), oneShot ? 18000 : 25000)
  const teardown = () => {
    channel?.close()
    peer?.close()
  }
  let drain: ReturnType<typeof setTimeout> | undefined
  const visibility = () => {
    if (document.hidden) close()
  }
  const leave = () => close()
  const failed = () => close(true)
  function release(final = false) {
    if (released) return
    released = true
    clearTimeout(watchdog)
    clearTimeout(poll)
    audio.pause()
    audio.srcObject = null
    remote?.stop()
    media?.getTracks().forEach((t) => t.stop())
    if (posted) {
      const closing = options.prepared ? api.closePreparedTutor(session) : api.closeTutor(session)
      void closing.catch(() => {})
    }
    if (!final && ready && channel?.readyState === 'open') {
      // The server sideband owns session.close. Keep the data channel alive
      // for its terminal event with the original media already detached.
      drain = setTimeout(teardown, 2000)
    } else teardown()
  }
  function close(error = false, final = false) {
    if (closed) return
    closed = true
    clearInterval(guard)
    clearTimeout(watchdog)
    document.removeEventListener('visibilitychange', visibility)
    window.removeEventListener('pagehide', leave)
    window.removeEventListener('offline', failed)
    navigator.mediaDevices?.removeEventListener('devicechange', failed)
    cue?.close()
    release(final)
    options.onStatus(error ? 'error' : 'closed')
  }
  async function check() {
    if (!current()) return close()
    try {
      const result = await api.tutorStatus(session)
      if (!current()) return close()
      if (!result.active) return close()
      if (result.action === 'retry' || result.action === 'reference') {
        close()
        options.onAction(result.action)
        return
      }
      poll = setTimeout(check, 2000)
    } catch {
      close(true)
    }
  }
  function listen() {
    if (!current()) return close()
    if (!oneShot && ready && remote && !audio.srcObject) {
      audio.srcObject = new MediaStream([remote])
      void audio.play().catch(failed)
    }
  }
  function requestSpeech() {
    if (!ready || !pending || !cue || requested || !current()) return
    requested = true
    clearTimeout(watchdog)
    watchdog = setTimeout(failed, 18000)
    const { seq, phrases } = pending
    pending = undefined
    cue.start(phrases)
    options.onStatus('connecting')
    // The sideband accepts only the server's own short script. A late
    // acknowledgement can never authorize speech on a subsequent attempt.
    void api
      .speakTutor(session, seq)
      .then(() => {
        if (current()) authorized = true
      })
      .catch(failed)
  }
  function speak(seq: number, phrases: string[]) {
    if (!options.prepared || !current() || pending || requested || !valid(phrases)) return failed()
    pending = { seq, phrases }
    requestSpeech()
  }
  async function connect() {
    if (!current()) return close()
    if (!options.cueConfirmed && !options.prepared) options.onStatus('connecting')
    document.addEventListener('visibilitychange', visibility)
    window.addEventListener('pagehide', leave)
    window.addEventListener('offline', failed)
    if (oneShot) {
      if (!options.prepared && !valid(script)) return close(true)
      cue = new CueAudio(
        (delayMs) => {
          if (!current()) return close()
          if (!authorized) return failed()
          clearTimeout(watchdog)
          watchdog = setTimeout(failed, 23000)
          options.onStatus('speaking', delayMs)
        },
        close,
        () => {
          if (current()) options.onFirstAudio?.()
        },
      )
    }
    const stream = cue
      ? await cue.silence()
      : await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 },
        })
    if (!current()) {
      stream.getTracks().forEach((t) => t.stop())
      return close()
    }
    media = stream
    navigator.mediaDevices?.addEventListener('devicechange', failed)
    const pc = (peer = new RTCPeerConnection())
    pc.onconnectionstatechange = () => {
      if (!released && ['failed', 'disconnected'].includes(pc.connectionState)) close(true)
    }
    pc.ontrack = ({ track }) => {
      if (track.kind !== 'audio' || !current() || released) {
        track.stop()
        if (!released) close()
        return
      }
      remote?.stop()
      remote = track
      if (cue) {
        try {
          // Chromium can leave a received RTP stream silent in Web Audio
          // until a media element consumes it. This detached sink stays muted
          // for its entire lifetime. Only the checked local clip is audible.
          audio.defaultMuted = true
          audio.muted = true
          audio.volume = 0
          audio.srcObject = new MediaStream([track])
          void audio.play().catch(() => {
            if (!released) failed()
          })
          cue.capture(track)
        } catch {
          failed()
        }
      } else listen()
    }
    for (const track of stream.getAudioTracks()) {
      if (!oneShot) {
        track.enabled = false
        track.onended = track.onmute = failed
      }
      pc.addTrack(track, stream)
    }
    const data = (channel = pc.createDataChannel('oai-events'))
    data.onclose = () => {
      clearTimeout(drain)
      if (!released) close(true)
      pc.close()
    }
    data.onerror = () => {
      if (!released) failed()
    }
    data.onmessage = ({ data: raw }) => {
      try {
        const event = JSON.parse(raw)
        if (event.type === 'session.closed') {
          clearTimeout(drain)
          if (released) teardown()
          else close(oneShot, true)
        } else if (released) return
        else if (!current()) close()
        else if (event.type === 'error') close(true)
        else if (cue && event.type === 'session.output_transcript.delta') cue.append(event.delta)
        else if (event.type === 'session.started' && !ready) {
          ready = true
          clearTimeout(watchdog)
          if (cue) {
            if (options.prepared) {
              watchdog = setTimeout(failed, 60000)
              options.onReady?.()
              requestSpeech()
            } else {
              authorized = true
              watchdog = setTimeout(failed, 18000)
            }
            return
          }
          stream.getAudioTracks().forEach((t) => {
            t.enabled = true
          })
          options.onStatus('listening')
          listen()
          poll = setTimeout(check, 2000)
        }
      } catch {
        close(true)
      }
    }
    await pc.setLocalDescription(await pc.createOffer())
    if (pc.iceGatheringState !== 'complete') {
      await new Promise<void>((resolve) => {
        const timeout = setTimeout(done, 3000)
        function done() {
          clearTimeout(timeout)
          pc.onicegatheringstatechange = null
          resolve()
        }
        pc.onicegatheringstatechange = () => {
          if (pc.iceGatheringState === 'complete') done()
        }
      })
    }
    if (options.cueConfirmed && !(await options.cueConfirmed)) return close()
    if (!current()) return close()
    if (options.cueConfirmed) options.onStatus('connecting')
    const offer = pc.localDescription?.sdp
    if (!offer) return close(true)
    posted = true
    const { sdp } = options.prepared
      ? await api.prepareTutor(session, offer)
      : await api.tutor(session, offer, options.cueSeq, options.findingSeq)
    if (!current()) return close()
    // A cold opening message can reach the audio track before the first
    // data channel event. It still cannot play until session.started.
    if (cue && !options.prepared) cue.start(script)
    await pc.setRemoteDescription({ type: 'answer', sdp })
  }
  void connect().catch(failed)
  return { close: leave, speak }
}
