// Replace the peer while exercising native MediaStream, AudioWorklet and
// Web Audio nodes. Mute the generated test tone at the final output only.
declare global {
  interface Window {
    cueTest: {
      statuses: string[]
      requests: number
      sentAudio: boolean
      played: number
      inputs: MediaStreamTrack[]
      stopped: number
      speak?: (duration?: number, override?: string) => void
    }
  }
}
export function installVoicePeer(transcript: string | null) {
  const state = (window.cueTest = {
    statuses: [] as string[],
    requests: 0,
    sentAudio: false as boolean,
    played: 0,
    stopped: 0,
    inputs: [] as MediaStreamTrack[],
  })
  const makePlayer = AudioContext.prototype.createBufferSource
  AudioContext.prototype.createBufferSource = function () {
    const node = makePlayer.call(this)
    const disconnect = node.disconnect.bind(node)
    node.disconnect = (() => {
      if (node.onended === null) state.stopped++
      disconnect()
    }) as typeof node.disconnect
    const connect = node.connect.bind(node)
    node.connect = (() => {
      state.played++
      const muted = this.createGain()
      muted.gain.value = 0
      muted.connect(this.destination)
      return connect(muted)
    }) as typeof node.connect
    return node
  }
  class Peer {
    localDescription = { sdp: 'fake-offer' }
    iceGatheringState = 'complete'
    channel = { readyState: 'open', close() {}, onmessage: (_e: { data: string }) => {} }
    ontrack = (_event: { track: MediaStreamTrack }) => {}
    input?: MediaStream
    ctx = new AudioContext()
    addTrack(track: MediaStreamTrack, stream: MediaStream) {
      this.input = stream
      state.inputs.push(track)
    }
    createDataChannel() {
      return this.channel
    }
    async createOffer() {}
    async setLocalDescription() {}
    async setRemoteDescription() {
      const ctx = this.ctx
      await ctx.resume()
      const monitor = ctx.createAnalyser()
      const mute = ctx.createGain()
      mute.gain.value = 0
      ctx.createMediaStreamSource(this.input!).connect(monitor).connect(mute).connect(ctx.destination)
      const osc = ctx.createOscillator()
      const target = ctx.createMediaStreamDestination()
      osc.connect(target)
      this.ontrack({ track: target.stream.getAudioTracks()[0] })
      this.channel.onmessage({ data: JSON.stringify({ type: 'session.started' }) })
      const speak = (duration = 0.5, override?: string) => {
        osc.start(ctx.currentTime + 0.12)
        osc.stop(ctx.currentTime + 0.12 + duration)
        setTimeout(() => {
          const samples = new Float32Array(2048)
          monitor.getFloatTimeDomainData(samples)
          state.sentAudio ||= samples.some((n) => n !== 0)
          this.channel.onmessage({
            data: JSON.stringify({
              type: 'session.output_transcript.delta',
              delta: override ?? transcript,
            }),
          })
        }, 300)
      }
      if (transcript === null) window.cueTest.speak = speak
      else speak()
    }
    close() {
      void this.ctx.close()
    }
  }
  Object.defineProperty(window, 'RTCPeerConnection', { value: Peer })
}
