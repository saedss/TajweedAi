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

// The output of this processor stays at zero. Post only received coach PCM,
// in 10 ms blocks, to the local transcript gate. The sample clock lets us
// reject sound queued while the voice connection was still being prepared.
const worklet = `
class CoachCapture extends AudioWorkletProcessor {
  constructor() {
    super()
    this.size = Math.round(sampleRate / 100)
    this.block = new Float32Array(this.size)
    this.offset = 0
  }
  process(inputs, outputs) {
    const input = inputs[0]?.[0]
    for (let i = 0; i < outputs[0][0].length; i++) {
      this.block[this.offset++] = input?.[i] ?? 0
      if (this.offset === this.size) {
        const frame = currentFrame + i + 1 - this.size
        this.port.postMessage({ frame, samples: this.block }, [this.block.buffer])
        this.block = new Float32Array(this.size)
        this.offset = 0
      }
    }
    return true
  }
}
registerProcessor('coach-capture', CoachCapture)
`

const pauseBlocks = 10
const combinedPauseBlocks = 50
const transcriptWaitBlocks = 180
const maxBlocks = 2200
const edgeBlocks = 2
const audible = (sample: number) => Math.abs(sample) > 0.006

/**
 * One fresh gate per attempt. Neither a transcript delta nor a quiet interval
 * alone authorizes playback. Verify each complete phrase at a real pause, or
 * keep the original PCM together and check the whole script if they overlap.
 */
export class CueAudio {
  private ctx = new AudioContext({ latencyHint: 'interactive' })
  private node?: AudioWorkletNode
  private input?: MediaStreamAudioSourceNode
  private silenceTrack?: MediaStream
  private players = new Set<AudioBufferSourceNode>()
  private outputEnd = 0
  private transcript = ''
  private phrases?: string[]
  private authorizedAt = 0
  private total = 0
  private closed = false
  private heard = false
  private played = false
  private combined = false
  private complete = false
  private draining = false
  private explanationTimer?: ReturnType<typeof setTimeout>
  private blocks: Float32Array[] = []
  private lastSound = 0
  private play: (delayMs: number) => void
  private finish: (error?: boolean) => void
  private onFirstAudio: () => void

  constructor(
    play: (delayMs: number) => void,
    finish: (error?: boolean) => void,
    onFirstAudio: () => void,
  ) {
    this.play = play
    this.finish = finish
    this.onFirstAudio = onFirstAudio
  }

  async silence() {
    const ctx = this.ctx
    const url = URL.createObjectURL(new Blob([worklet], { type: 'text/javascript' }))
    try {
      await Promise.all([ctx.resume(), ctx.audioWorklet.addModule(url)])
    } finally {
      URL.revokeObjectURL(url)
    }
    if (this.closed) throw Error('closed')
    // A separate, continuously silent outbound track. No learner input.
    const silent = ctx.createConstantSource()
    silent.offset.value = 0
    const output = ctx.createMediaStreamDestination()
    silent.connect(output)
    silent.start()
    return (this.silenceTrack = output.stream)
  }

  capture(track: MediaStreamTrack) {
    if (this.closed || this.node || track.kind !== 'audio') return this.end(true)
    const ctx = this.ctx
    const node = (this.node = new AudioWorkletNode(ctx, 'coach-capture', {
      channelCount: 1,
      channelCountMode: 'explicit',
      outputChannelCount: [1],
    }))
    node.onprocessorerror = () => this.end(true)
    node.port.onmessage = ({ data }) => this.receive(data.frame, data.samples)
    this.input = ctx.createMediaStreamSource(new MediaStream([track]))
    this.input.connect(node)
    node.connect(ctx.destination)
  }

  start(phrases: string[]) {
    if (
      this.closed ||
      this.phrases ||
      !phrases.length ||
      phrases.length > 2 ||
      phrases.some((p) => typeof p !== 'string' || !normalized(p)) ||
      phrases.join(' ').length > 300
    )
      return this.end(true)
    this.phrases = [...phrases]
    this.authorizedAt = Math.round(this.ctx.currentTime * this.ctx.sampleRate)
  }

  append(delta: string) {
    if (this.closed || this.draining) return
    if (!this.phrases || typeof delta !== 'string' || this.transcript.length + delta.length > 1024)
      return this.end(true)
    this.transcript += delta
    // A later word can invalidate an ongoing cue. Never queue any extra output.
    if (this.complete && !matchesCue(this.transcript, this.phrases.join(' '))) return this.end(true)
    this.check()
  }

  private receive(frame: number, samples: Float32Array) {
    if (this.closed || this.draining) return
    const sound = samples.findIndex(audible)
    if (sound >= 0 && (!this.phrases || this.complete || frame + sound < this.authorizedAt))
      return this.end(true)
    if (!this.phrases || this.complete) return
    if (++this.total > maxBlocks) return this.end(true)
    // Once speech has resumed across an unverified pause, a late transcript
    // for just the first phrase can no longer describe all the buffered PCM.
    if (sound >= 0 && this.lastSound && this.blocks.length - this.lastSound >= pauseBlocks)
      this.combined = true
    this.blocks.push(samples)
    if (sound >= 0) {
      if (this.played && !this.lastSound) {
        clearTimeout(this.explanationTimer)
        this.explanationTimer = setTimeout(() => this.dropExplanation(), 8000)
      }
      this.lastSound = this.blocks.length
      if (!this.heard) {
        this.heard = true
        this.onFirstAudio()
      }
    } else if (!this.lastSound) {
      if (this.blocks.length > edgeBlocks) this.blocks.shift()
    } else this.check()
  }

  private check() {
    if (!this.phrases || !this.lastSound || this.closed || this.complete) return
    const quiet = this.blocks.length - this.lastSound
    if (quiet < pauseBlocks) return
    const whole = matchesCue(this.transcript, this.phrases.join(' '))
    const first =
      !this.combined &&
      !this.played &&
      this.phrases.length === 2 &&
      matchesCue(this.transcript, this.phrases[0])
    if ((!whole && !first) || this.lastSound < 12 + edgeBlocks) {
      if (quiet >= transcriptWaitBlocks) {
        if (this.played) this.dropExplanation()
        else this.end(true)
      }
      return
    }
    // If the second transcript led the audio, the first short pause may be
    // between the two phrases. Keep the combined reply intact for a longer gap.
    if (whole && !this.played && this.phrases.length === 2 && quiet < combinedPauseBlocks) return
    try {
      this.enqueue(whole)
    } catch {
      this.end(true)
    }
  }

  private enqueue(final: boolean) {
    const ctx = this.ctx
    const count = this.lastSound + edgeBlocks
    const size = this.blocks[0].length
    const buffer = ctx.createBuffer(1, count * size, ctx.sampleRate)
    const samples = buffer.getChannelData(0)
    for (let i = 0; i < count; i++) samples.set(this.blocks[i], i * size)
    this.blocks = []
    this.lastSound = 0
    this.complete = final
    clearTimeout(this.explanationTimer)
    if (!final) this.explanationTimer = setTimeout(() => this.dropExplanation(), 1500)
    const source = ctx.createBufferSource()
    source.buffer = buffer
    this.players.add(source)
    source.onended = () => {
      source.disconnect()
      this.players.delete(source)
      if ((this.complete || this.draining) && !this.players.size) this.end()
    }
    source.connect(ctx.destination)
    const at = Math.max(ctx.currentTime, this.outputEnd)
    if (!this.played) {
      this.played = true
      const lead = samples.findIndex(audible) / ctx.sampleRate
      this.play(1000 * (lead + (ctx.baseLatency || 0) + (ctx.outputLatency || 0)))
      if (this.closed) return
    }
    this.outputEnd = at + buffer.duration
    source.start(at)
  }

  // A missing or rejected follow-up never cuts off the approved correction
  // or holds the learner until the outer session watchdog expires.
  private dropExplanation() {
    if (this.closed || this.complete) return
    this.draining = true
    this.blocks = []
    clearTimeout(this.explanationTimer)
    if (!this.players.size) this.end()
  }

  private end(error = false) {
    if (this.closed) return
    this.close()
    this.finish(error)
  }

  close() {
    if (this.closed) return
    this.closed = true
    clearTimeout(this.explanationTimer)
    this.blocks = []
    this.phrases = undefined
    this.transcript = ''
    this.input?.disconnect()
    this.node?.port.close()
    this.node?.disconnect()
    this.silenceTrack?.getTracks().forEach((track) => track.stop())
    for (const player of this.players) {
      player.onended = null
      player.disconnect()
    }
    this.players.clear()
    void this.ctx.close().catch(() => {})
  }
}
