import { Resampler } from './pcm.ts'
import worklet from 'virtual:mic-source'
export interface Capture {
  open(): Promise<void>
  stop(): void
}
export class Microphone implements Capture {
  private ctx?: AudioContext
  private node?: AudioWorkletNode | ScriptProcessorNode
  private stream?: MediaStream
  private done = false
  constructor(
    private input: (samples: Int16Array) => void,
    private lost: () => void,
  ) {}
  async open() {
    if (!navigator.mediaDevices?.getUserMedia || !window.AudioContext || !window.AudioWorkletNode)
      throw Error('unsupported')
    const ctx = (this.ctx = new AudioContext({ latencyHint: 'interactive' }))
    try {
      await ctx.resume()
      if (this.done) return
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: false,
        },
      })
      if (this.done) {
        stream.getTracks().forEach((t) => t.stop())
        return
      }
      this.stream = stream
      stream.getTracks().forEach((t) => {
        t.onended = t.onmute = this.lost
      })
      if (!navigator.onLine && ctx.createScriptProcessor) {
        // Offline WebKit can stall loading even a local Blob worklet. This
        // path is only for local replay. Connected runs always use the worklet.
        const sampler = new Resampler(ctx.sampleRate)
        let block = new Int16Array(320),
          i = 0
        const fallback = (this.node = ctx.createScriptProcessor(1024, 1, 1))
        fallback.onaudioprocess = (e) => {
          if (this.done) return
          sampler.push(e.inputBuffer.getChannelData(0), (sample) => {
            block[i++] = sample
            if (i === 320) {
              this.input(block)
              block = new Int16Array(320)
              i = 0
            }
          })
        }
      } else {
        const moduleUrl = URL.createObjectURL(new Blob([worklet], { type: 'text/javascript' }))
        try {
          await ctx.audioWorklet.addModule(moduleUrl)
        } finally {
          URL.revokeObjectURL(moduleUrl)
        }
        if (this.done) return
        const node = (this.node = new AudioWorkletNode(ctx, 'microphone', {
          channelCount: 1,
          channelCountMode: 'explicit',
        }))
        node.port.onmessage = (e) => {
          if (!this.done) this.input(e.data)
        }
        node.onprocessorerror = this.lost
      }
      const node = this.node
      ctx.onstatechange = () => {
        if (!this.done && ctx.state !== 'running') this.lost()
      }
      ctx.createMediaStreamSource(stream).connect(node)
      // A silent output keeps the render graph active on Safari.
      node.connect(ctx.destination)
      navigator.mediaDevices.addEventListener('devicechange', this.lost)
    } catch (e) {
      this.stop()
      throw e
    }
  }
  stop() {
    this.done = true
    navigator.mediaDevices?.removeEventListener('devicechange', this.lost)
    this.stream?.getTracks().forEach((t) => {
      t.onmute = t.onended = null
      t.stop()
    })
    this.stream = undefined
    if (this.node) {
      if ('port' in this.node) this.node.port.close()
      else this.node.onaudioprocess = null
      this.node.disconnect()
      this.node = undefined
    }
    if (this.ctx) {
      this.ctx.onstatechange = null
      void this.ctx.close().catch(() => {})
      this.ctx = undefined
    }
  }
}

// A single quiet tap makes the pause audible even on a slow network. It
// never uses a microphone, a speech service or the recitation replay path.
export function signalPause() {
  let ctx: AudioContext | undefined
  let timeout: number | undefined
  const stop = () => {
    clearTimeout(timeout)
    const current = ctx
    ctx = undefined
    if (current) void current.close().catch(() => {})
  }
  try {
    const audio = (ctx = new AudioContext({ latencyHint: 'interactive' }))
    timeout = window.setTimeout(stop, 480)
    void audio
      .resume()
      .then(() => {
        if (ctx !== audio) return
        const source = audio.createOscillator()
        const volume = audio.createGain()
        const at = audio.currentTime
        source.frequency.setValueAtTime(720, at)
        source.frequency.exponentialRampToValueAtTime(460, at + 0.1)
        volume.gain.setValueAtTime(0, at)
        volume.gain.linearRampToValueAtTime(0.085, at + 0.007)
        volume.gain.exponentialRampToValueAtTime(0.0001, at + 0.14)
        source.connect(volume).connect(audio.destination)
        source.onended = stop
        source.start(at)
        source.stop(at + 0.15)
      })
      .catch(stop)
  } catch {
    stop()
  }
  return stop
}

export function level(block: Int16Array) {
  const rms = Math.sqrt(block.reduce((n, s) => n + s * s, 0) / block.length) / 32768
  return Math.min(1, Math.max(0, (20 * Math.log10(rms) + 58) / 49))
}
export class Playback {
  private element?: HTMLAudioElement
  private replay?: AudioContext
  private node?: AudioBufferSourceNode
  private token = 0
  private lastOutput = 0
  get drainTime() {
    return this.element || this.node ? performance.now() + 200 : this.lastOutput
  }
  stop() {
    this.lastOutput = this.drainTime
    this.token++
    if (this.element) {
      this.element.onended = this.element.onerror = null
      this.element.pause()
      this.element.removeAttribute('src')
      this.element.load()
      this.element = undefined
    }
    if (this.node) {
      this.node.onended = null
      this.node.disconnect()
      this.node = undefined
    }
    if (this.replay) {
      void this.replay.close().catch(() => {})
      this.replay = undefined
    }
  }
  play(source: Int16Array[] | string, done: (error: boolean) => void) {
    this.stop()
    const token = this.token
    const end = (error: boolean) => {
      if (this.token === token) {
        this.stop()
        done(error)
      }
    }
    // The captured samples already have a known rate. Native buffers avoid
    // loading a media URL, even when WebKit is explicitly offline.
    if (typeof source !== 'string') {
      try {
        const ctx = (this.replay = new AudioContext())
        const buffer = ctx.createBuffer(
          1,
          source.reduce((n, s) => n + s.length, 0),
          16000,
        )
        const channel = buffer.getChannelData(0)
        let i = 0
        for (const block of source) for (const sample of block) channel[i++] = sample / 32768
        const node = (this.node = ctx.createBufferSource())
        node.buffer = buffer
        node.onended = () => end(false)
        node.connect(ctx.destination)
        void ctx
          .resume()
          .then(() => {
            if (token === this.token) node.start()
          })
          .catch(() => end(true))
      } catch {
        end(true)
      }
      return
    }
    const a = (this.element = new Audio(source))
    a.onended = () => end(false)
    a.onerror = () => end(true)
    void a.play().catch(() => end(true))
  }
}
