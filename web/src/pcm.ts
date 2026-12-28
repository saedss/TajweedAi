// A windowed-sinc low-pass filter with fractional phases. The sample clock
// spans input buffers, including 44.1 kHz where the ratio isn't integral.
export class Resampler {
  private ring = new Float32Array(128)
  private phase: Float32Array[] = []
  private read = 0
  private written = 0
  constructor(private rate: number) {
    if (!Number.isFinite(rate) || rate < 8000 || rate > 192000) throw Error('Sample rate')
    const cutoff = Math.min(0.95, 14400 / rate)
    for (let p = 0; p < 128; p++) {
      const coefficients = new Float32Array(64)
      let norm = 0
      for (let i = 0; i < 64; i++) {
        const x = i - 31 - p / 128
        const sinc = x === 0 ? cutoff : Math.sin(Math.PI * x * cutoff) / (Math.PI * x)
        norm += coefficients[i] = sinc * (0.5 + 0.5 * Math.cos((Math.PI * x) / 32))
      }
      this.phase.push(coefficients.map((x) => x / norm))
    }
  }
  push(samples: Float32Array, emit: (sample: number) => void) {
    if (this.rate === 16000) {
      for (const s of samples) emit(Math.max(-32768, Math.min(32767, Math.round(s * 32768))))
      return
    }
    for (const sample of samples) {
      this.ring[this.written++ & 127] = sample
      while (this.read < this.written * 16000) {
        const pos = Math.floor(this.read / 16000)
        const coefficients = this.phase[Math.floor((this.read % 16000) / 125)]
        let filtered = 0
        for (let i = 0; i < 64; i++) filtered += this.ring[(pos - 63 + i) & 127] * coefficients[i]
        emit(Math.max(-32768, Math.min(32767, Math.round(filtered * 32768))))
        this.read += this.rate
      }
    }
  }
}

export function wav(chunks: Int16Array[]) {
  const length = chunks.reduce((total, part) => total + part.byteLength, 0)
  const data = new ArrayBuffer(44 + length)
  const v = new DataView(data)
  const ascii = (at: number, s: string) =>
    [...s].forEach((letter, i) => v.setUint8(at + i, letter.charCodeAt(0)))
  ascii(0, 'RIFF')
  v.setUint32(4, 36 + length, true)
  ascii(8, 'WAVEfmt ')
  v.setUint32(16, 16, true)
  v.setUint16(20, 1, true)
  v.setUint16(22, 1, true)
  v.setUint32(24, 16000, true)
  v.setUint32(28, 32000, true)
  v.setUint16(32, 2, true)
  v.setUint16(34, 16, true)
  ascii(36, 'data')
  v.setUint32(40, length, true)
  let offset = 44
  for (const chunk of chunks)
    for (const sample of chunk) {
      v.setInt16(offset, sample, true)
      offset += 2
    }
  return data
}
