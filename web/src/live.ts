import { api } from '../../contracts/client.ts'

export type TutorStatus = 'connecting' | 'listening' | 'closed' | 'error'
export interface TutorOptions {
  sessionId: string
  attemptId: string
  /** Check the active attempt, non-exam mode and stopped grading route. */
  active: () => boolean
  onStatus: (status: TutorStatus) => void
  onAction: (action: 'retry' | 'reference') => void
}
export interface Tutor {
  close(): void
}

// Start from a separate consent gesture. No shared media tracks, queued speech
// or reusable peer. Closing drops playback before releasing the old attempt.
export function startTutor(options: TutorOptions): Tutor {
  const session = { id: options.sessionId, attemptId: options.attemptId }
  let closed = false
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
  const watchdog = setTimeout(() => close(true), 25000)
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
  function close(error = false, final = false) {
    if (closed) return
    closed = true
    clearInterval(guard)
    clearTimeout(watchdog)
    clearTimeout(poll)
    document.removeEventListener('visibilitychange', visibility)
    window.removeEventListener('pagehide', leave)
    window.removeEventListener('offline', failed)
    navigator.mediaDevices?.removeEventListener('devicechange', failed)
    audio.pause()
    audio.srcObject = null
    remote?.stop()
    media?.getTracks().forEach((t) => t.stop())
    if (posted) void api.closeTutor(session).catch(() => {})
    if (!final && ready && channel?.readyState === 'open') {
      drain = setTimeout(teardown, 2000)
      // The server sideband owns session.close. Keep the data channel alive
      // for its terminal event, with the mic and speaker already disconnected.
    } else teardown()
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
    if (ready && remote && !audio.srcObject) {
      audio.srcObject = new MediaStream([remote])
      void audio.play().catch(failed)
    }
  }
  async function connect() {
    if (!current()) return close()
    options.onStatus('connecting')
    document.addEventListener('visibilitychange', visibility)
    window.addEventListener('pagehide', leave)
    window.addEventListener('offline', failed)
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 },
    })
    if (!current()) {
      stream.getTracks().forEach((t) => t.stop())
      return close()
    }
    media = stream
    navigator.mediaDevices.addEventListener('devicechange', failed)
    const pc = (peer = new RTCPeerConnection())
    pc.onconnectionstatechange = () => {
      if (['failed', 'disconnected'].includes(pc.connectionState)) close(true)
    }
    pc.ontrack = ({ track }) => {
      if (track.kind !== 'audio' || !current()) {
        track.stop()
        return close()
      }
      remote?.stop()
      remote = track
      listen()
    }
    for (const track of stream.getAudioTracks()) {
      track.enabled = false
      track.onended = track.onmute = failed
      pc.addTrack(track, stream)
    }
    const data = (channel = pc.createDataChannel('oai-events'))
    data.onclose = () => {
      clearTimeout(drain)
      if (!closed) close(true)
      pc.close()
    }
    data.onerror = failed
    data.onmessage = ({ data: raw }) => {
      try {
        const event = JSON.parse(raw)
        if (event.type === 'session.closed') {
          clearTimeout(drain)
          if (closed) teardown()
          else close(false, true)
        } else if (!current()) close()
        else if (event.type === 'error') close(true)
        else if (event.type === 'session.started' && !ready) {
          ready = true
          clearTimeout(watchdog)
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
    if (!current()) return close()
    const offer = pc.localDescription?.sdp
    if (!offer) return close(true)
    posted = true
    const { sdp } = await api.tutor(session, offer)
    if (!current()) return close()
    await pc.setRemoteDescription({ type: 'answer', sdp })
  }
  void connect().catch(failed)
  return { close: leave }
}
