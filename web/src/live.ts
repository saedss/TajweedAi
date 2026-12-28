import { api } from '../../contracts/client.ts'

export type TutorStatus = 'connecting' | 'listening' | 'speaking' | 'closed' | 'error'
export interface TutorOptions {
  sessionId: string
  attemptId: string
  /** Only the sequence travels to our server. Local text gates playback. */
  cueSeq?: number
  cueText?: string
  /** Prepare the local offer while Nabr finishes. Never send it before approval. */
  cueConfirmed?: Promise<boolean>
  /** Check the active attempt, non-exam mode and stopped grading route. */
  active: () => boolean
  onStatus: (status: TutorStatus) => void
  onAction: (action: 'retry' | 'reference') => void
}
export interface Tutor {
  close(): void
}

// Permit ordinary Arabic spelling, punctuation and number rendering differences.
// Reject missing or extra words. A transcript is only a check on coach output.
const digits = ['صفر', 'واحد', 'اثنان', 'ثلاثه', 'اربعه', 'خمسه', 'سته', 'سبعه', 'ثمانيه', 'تسعه']
function normalized(text: string) {
  return text
    .normalize('NFKD')
    .replace(/[\p{M}\p{Cf}ـ]/gu, '')
    .replace(/ٱ/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[٠-٩۰-۹]/g, (n) => String(n.charCodeAt(0) & 15))
    .replace(/[\s\p{P}]+/gu, ' ')
    .split(' ')
    .map((word) => {
      if (/^\d$/.test(word)) word = digits[+word]
      return word
        .replace(/^(ثلاث|اربع|خمس|ست|سبع|ثمان|تسع)ه?$/, '$1')
        .replace(/^(اثنين|اثنان|اثنتين|اثنتان)$/, 'اثنان')
    })
    .join('')
}
export function matchesCue(text: string, expected: string) {
  const match = normalized(expected)
  return !!match && text.length <= 1024 && normalized(text) === match
}

// No model audio reaches the speaker until one bounded utterance has ended
// and its transcript matches the approved local copy. GPT-Live has no output
// "done" event. Measure silence on the remote stream, then play our own clip.
class CueAudio {
  private ctx = new AudioContext({ latencyHint: 'interactive' })
  private timer?: ReturnType<typeof setInterval>
  private recorder?: MediaRecorder
  private player?: AudioBufferSourceNode
  private transcript = ''
  private closed = false
  private ready = false
  private expected: string
  private play: () => void
  private finish: (error?: boolean) => void
  constructor(expected: string, play: () => void, finish: (error?: boolean) => void) {
    this.expected = expected
    this.play = play
    this.finish = finish
  }
  async silence() {
    const ctx = this.ctx
    // The Live opening-message protocol requires continuous input. Generate
    // digital silence on its own graph. Never attach a learner or grader track.
    await ctx.resume()
    const silent = ctx.createConstantSource()
    silent.offset.value = 0
    const output = ctx.createMediaStreamDestination()
    silent.connect(output)
    silent.start()
    return output.stream
  }
  start() {
    this.ready = true
  }
  append(delta: string) {
    if (typeof delta !== 'string' || this.transcript.length + delta.length > 1024)
      return this.finish(true)
    this.transcript += delta
  }
  capture(track: MediaStreamTrack) {
    if (this.closed || this.recorder) return this.finish(true)
    const stream = new MediaStream([track])
    const source = this.ctx.createMediaStreamSource(stream)
    const analyser = this.ctx.createAnalyser()
    analyser.fftSize = 2048
    const mute = this.ctx.createGain()
    mute.gain.value = 0
    source.connect(analyser).connect(mute).connect(this.ctx.destination)
    const samples = new Float32Array(analyser.fftSize)
    const recorder = (this.recorder = new MediaRecorder(stream))
    const parts: Blob[] = []
    recorder.ondataavailable = (e) => {
      if (!this.closed && e.data.size) parts.push(e.data)
    }
    recorder.onerror = () => this.finish(true)
    recorder.onstop = () => {
      if (this.closed) return
      if (!this.ready || !parts.length || !matchesCue(this.transcript, this.expected))
        return this.finish(true)
      void this.playClip(new Blob(parts)).catch(() => this.finish(true))
    }
    recorder.start()
    let lastSound = 0
    this.timer = setInterval(() => {
      analyser.getFloatTimeDomainData(samples)
      const now = performance.now()
      if (samples.some((value) => Math.abs(value) > 0.006)) lastSound = now
      if (!this.ready || !lastSound || now - lastSound < 240) return
      // Allow a longer pause mid-sentence or a late transcript fragment.
      if (now - lastSound < 1800 && !matchesCue(this.transcript, this.expected)) return
      clearInterval(this.timer)
      if (recorder.state === 'recording') recorder.stop()
    }, 32)
  }
  private async playClip(clip: Blob) {
    const pcm = await this.ctx.decodeAudioData(await clip.arrayBuffer())
    if (this.closed) return
    if (!matchesCue(this.transcript, this.expected) || pcm.duration > 22) return this.finish(true)
    const samples = pcm.getChannelData(0)
    const audible = (n: number) => Math.abs(n) > 0.006
    const first = samples.findIndex(audible),
      last = samples.findLastIndex(audible)
    if (first < 0 || last - first < pcm.sampleRate * 0.12) return this.finish(true)
    const offset = Math.max(0, first / pcm.sampleRate - 0.1)
    const duration = last / pcm.sampleRate - offset + 0.17
    this.play()
    if (this.closed) return
    const source = (this.player = this.ctx.createBufferSource())
    source.buffer = pcm
    source.connect(this.ctx.destination)
    source.onended = () => {
      if (!this.closed) this.finish()
    }
    source.start(0, offset, duration)
  }
  close() {
    this.closed = true
    clearInterval(this.timer)
    if (this.recorder?.state === 'recording') this.recorder.stop()
    this.player?.disconnect()
    void this.ctx.close().catch(() => {})
  }
}

// The two routes share only signaling and teardown. A cue uses synthetic
// silence. Voluntary questions require a separate microphone consent gesture.
export function startTutor(options: TutorOptions): Tutor {
  const session = { id: options.sessionId, attemptId: options.attemptId }
  const oneShot = options.cueSeq !== undefined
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
    if (posted) void api.closeTutor(session).catch(() => {})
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
  async function connect() {
    if (!current()) return close()
    if (!options.cueConfirmed) options.onStatus('connecting')
    document.addEventListener('visibilitychange', visibility)
    window.addEventListener('pagehide', leave)
    window.addEventListener('offline', failed)
    if (oneShot) {
      if (!options.cueText?.trim() || options.cueText.length > 300) return close(true)
      cue = new CueAudio(
        options.cueText,
        () => {
          if (!current()) return close()
          release()
          watchdog = setTimeout(failed, 23000)
          options.onStatus('speaking')
        },
        close,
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
            cue.start()
            watchdog = setTimeout(failed, 18000)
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
    const { sdp } = await api.tutor(session, offer, options.cueSeq)
    if (!current()) return close()
    await pc.setRemoteDescription({ type: 'answer', sdp })
  }
  void connect().catch(failed)
  return { close: leave }
}
