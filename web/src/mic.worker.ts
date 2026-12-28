import { Resampler } from './pcm.ts'
declare const sampleRate: number
declare abstract class AudioWorkletProcessor {
  port: MessagePort
}
declare function registerProcessor(name: string, cls: typeof AudioWorkletProcessor): void
class Microphone extends AudioWorkletProcessor {
  private sampler = new Resampler(sampleRate)
  private block = new Int16Array(320)
  private i = 0
  private emit = (sample: number) => {
    this.block[this.i++] = sample
    if (this.i === 320) {
      this.port.postMessage(this.block, [this.block.buffer])
      this.i = 0
      this.block = new Int16Array(320)
    }
  }
  process(inputs: Float32Array[][]) {
    const channel = inputs[0]?.[0]
    if (channel) this.sampler.push(channel, this.emit)
    return true
  }
}
registerProcessor('microphone', Microphone)
