// Replace the peer while exercising native MediaStream, MediaRecorder and
// Web Audio nodes. Mute the generated test tone at the final output only.
declare global {
  interface Window {
    cueTest: {
      statuses: string[]
      requests: number
      sentAudio: boolean
      played: number
      inputs: MediaStreamTrack[]
    }
  }
}
export function installVoicePeer(transcript: string) {
  const state = (window.cueTest = {
    statuses: [] as string[],
    requests: 0,
    sentAudio: false as boolean,
    played: 0,
    inputs: [] as MediaStreamTrack[],
  })
  const makePlayer = AudioContext.prototype.createBufferSource
  AudioContext.prototype.createBufferSource = function () {
    const node = makePlayer.call(this)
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
      osc.start(ctx.currentTime + 0.25)
      osc.stop(ctx.currentTime + 0.75)
      setTimeout(() => {
        const samples = new Float32Array(2048)
        monitor.getFloatTimeDomainData(samples)
        state.sentAudio ||= samples.some((n) => n !== 0)
        this.channel.onmessage({
          data: JSON.stringify({
            type: 'session.output_transcript.delta',
            delta: transcript,
          }),
        })
      }, 500)
    }
    close() {
      void this.ctx.close()
    }
  }
  Object.defineProperty(window, 'RTCPeerConnection', { value: Peer })
}
