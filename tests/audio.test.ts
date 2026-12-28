import test from 'node:test'
import assert from 'node:assert/strict'
import { Resampler, wav } from '../web/src/pcm.ts'
function tone(rate: number, hz: number) {
  const sampler = new Resampler(rate)
  const out: number[] = []
  const signal = Float32Array.from({ length: rate * 2 }, (_, n) =>
    Math.sin((2 * Math.PI * hz * n) / rate),
  )
  for (let n = 0; n < signal.length; n += 128)
    sampler.push(signal.subarray(n, n + 128), (s) => out.push(s))
  return Int16Array.from(out)
}
for (const rate of [16000, 44100, 48000, 96000])
  test('PCM resampling at ' + rate, () => {
    const out = tone(rate, 440)
    assert.equal(out.length, 32000)
    assert.ok(Math.abs(out.reduce((n, x, i) => n + Number(x > 0 && out[i - 1] <= 0), 0) - 880) < 5)
    if (rate > 16000) assert.ok(Math.max(...tone(rate, 12000).slice(100)) < 100)
    const v = new DataView(wav([out.slice(0, 3200)]))
    assert.equal(v.byteLength, 6444)
    assert.equal(v.getUint16(22, true), 1)
    assert.equal(v.getUint32(24, true), 16000)
    assert.equal(v.getUint16(34, true), 16)
    assert.equal(v.getUint32(40, true), 6400)
    assert.equal(v.getInt16(244, true), out[100])
  })
