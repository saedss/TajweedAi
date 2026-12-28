import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { CueAudio } from '../web/src/cue-audio.ts'

const tips = ['اِكْسِرِ الصَّادَ.', 'لَا تَفْتَحْهَا.']

// Drive the gate at the same 10 ms cadence as its worklet, with a virtual
// output clock and no real devices. The loopback test covers real Web Audio.
function fixture(t: TestContext) {
  const starts: number[] = []
  const finishes: boolean[] = []
  const firstAudio: number[] = []
  const players: Source[] = []
  const rate = 48000,
    size = rate / 100
  let frame = 0
  class Source {
    buffer!: { duration: number; getChannelData(): Float32Array }
    onended?: () => void
    scheduled?: number
    connected = false
    connect() {
      this.connected = true
    }
    disconnect() {
      this.connected = false
    }
    start(at: number) {
      this.scheduled = at
    }
  }
  class Context {
    sampleRate = rate
    get currentTime() {
      return frame / rate
    }
    baseLatency = 0.005
    outputLatency = 0.01
    createMediaStreamSource() {
      return { connect() {}, disconnect() {} }
    }
    createBuffer(_: number, length: number) {
      const pcm = new Float32Array(length)
      return { duration: length / rate, getChannelData: () => pcm }
    }
    createBufferSource() {
      const source = new Source()
      players.push(source)
      return source
    }
    async close() {}
  }
  let port!: Port
  class Port {
    onmessage!: (event: { data: { frame: number; samples: Float32Array } }) => void
    close() {}
  }
  class Worklet {
    port = (port = new Port())
    connect() {}
    disconnect() {}
  }
  for (const [name, value] of Object.entries({
    AudioContext: Context,
    AudioWorkletNode: Worklet,
    MediaStream: class {},
  })) {
    const before = Object.getOwnPropertyDescriptor(globalThis, name)
    Object.defineProperty(globalThis, name, { value, configurable: true })
    t.after(() => {
      if (before) Object.defineProperty(globalThis, name, before)
      else Reflect.deleteProperty(globalThis, name)
    })
  }
  const cue = new CueAudio(
    (delay) => starts.push(delay),
    (error) => finishes.push(!!error),
    () => firstAudio.push(frame / rate),
  )
  t.after(() => cue.close())
  cue.capture({ kind: 'audio' } as MediaStreamTrack)
  function send(blocks: number, loud = false, lag = 0) {
    const samples = new Float32Array(size).fill(loud ? 0.1 : 0)
    for (let i = 0; i < blocks; i++) {
      port.onmessage({ data: { frame: frame - lag * size, samples } })
      frame += size
    }
  }
  return { cue, starts, finishes, firstAudio, players, send }
}

test('only an entire checked phrase plays after silence, including a delayed transcript', (t) => {
  const { cue, send, firstAudio, players, starts, finishes } = fixture(t)
  send(50)
  cue.start([tips[0]])
  send(10)
  send(30, true)
  cue.append('اكسر')
  send(15)
  assert.deepEqual(firstAudio, [0.6])
  assert.equal(players.length, 0)
  cue.append(' الصاد')
  assert.equal(players.length, 1)
  assert.equal(players[0].buffer.duration, 0.34)
  assert.deepEqual(starts, [35]) // 20 ms preserved PCM + 15 ms output latency
  assert.deepEqual(finishes, [])
  players[0].onended!()
  assert.deepEqual(finishes, [false])
})

test('release a verified first phrase immediately and serialize the checked explanation', (t) => {
  const { cue, send, firstAudio, players, starts, finishes } = fixture(t)
  cue.start(tips)
  send(60, true)
  cue.append(tips[0])
  send(9)
  assert.equal(players.length, 0)
  send(1)
  assert.equal(players.length, 1)
  send(22, true)
  cue.append(' لا تفتحها')
  send(10)
  assert.equal(players.length, 2)
  assert.equal(starts.length, 1)
  assert.equal(firstAudio.length, 1)
  assert.ok(players[1].scheduled! >= players[0].scheduled! + players[0].buffer.duration)
  players[0].onended!()
  assert.deepEqual(finishes, [])
  players[1].onended!()
  assert.deepEqual(finishes, [false])
})

test('if a transcript crosses a pause, verify and play only the combined script', (t) => {
  const { cue, send, players } = fixture(t)
  cue.start(tips)
  send(22, true)
  send(18)
  send(24, true)
  cue.append(tips[0])
  send(15)
  assert.equal(players.length, 0)
  cue.append(' ' + tips[1])
  send(35)
  assert.equal(players.length, 1)
  assert.equal(players[0].buffer.duration, 0.66)
})

test('a transcript ahead of both phrases does not split PCM at the first pause', (t) => {
  const { cue, send, players } = fixture(t)
  cue.start(tips)
  cue.append(tips.join(' '))
  send(30, true)
  send(20)
  assert.equal(players.length, 0)
  send(30, true)
  send(50)
  assert.equal(players.length, 1)
  assert.equal(players[0].buffer.duration, 0.82)
})

test('a wrong second phrase never plays, even after the first one ends', (t) => {
  const { cue, send, players, finishes } = fixture(t)
  cue.start(tips)
  cue.append(tips[0])
  send(30, true)
  send(10)
  players[0].onended!()
  send(30, true)
  cue.append(' نص مختلف')
  send(180)
  assert.equal(players.length, 1)
  assert.deepEqual(finishes, [false])
})

test('a missing explanation releases the attempt without cutting off the approved correction', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { cue, send, players, finishes } = fixture(t)
  cue.start(tips)
  cue.append(tips[0])
  send(180, true)
  send(10)
  t.mock.timers.tick(1500)
  cue.append(tips[1])
  send(30, true)
  send(10)
  assert.equal(players.length, 1)
  assert.equal(players[0].connected, true)
  assert.deepEqual(finishes, [])
  players[0].onended!()
  assert.deepEqual(finishes, [false])
})

test('the gate closes promptly when a short primary correction is the only response', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { cue, send, players, finishes } = fixture(t)
  cue.start(tips)
  cue.append(tips[0])
  send(30, true)
  send(10)
  players[0].onended!()
  t.mock.timers.tick(1499)
  assert.deepEqual(finishes, [])
  t.mock.timers.tick(1)
  assert.deepEqual(finishes, [false])
})

test('barge-in drops currently playing and queued PCM and late events', (t) => {
  const { cue, send, players, finishes } = fixture(t)
  cue.start(tips)
  for (const phrase of tips) {
    cue.append(phrase)
    send(30, true)
    send(10)
  }
  assert.equal(players.length, 2)
  cue.close()
  cue.append('late')
  send(300, true)
  assert.ok(players.every((p) => !p.connected && !p.onended))
  assert.deepEqual(finishes, [])
})

for (const kind of [
  'early audio',
  'queued audio',
  'early transcript',
  'oversized transcript',
  'missing transcript',
  'extra words',
  'continued audio',
] as const)
  test('discard unapproved coach output: ' + kind, (t) => {
    const { cue, send, players, finishes } = fixture(t)
    send(10)
    if (kind === 'early audio') send(1, true)
    if (kind === 'early transcript') cue.append(tips[0])
    cue.start([tips[0]])
    if (kind === 'queued audio') send(1, true, 5)
    if (kind === 'oversized transcript') cue.append('ا'.repeat(1025))
    if (kind === 'extra words') cue.append(tips[0] + ' نص مختلف')
    send(kind === 'continued audio' ? 2201 : 30, true)
    send(180)
    cue.append(tips[0])
    assert.deepEqual(finishes, [true])
    assert.equal(players.length, 0)
  })
