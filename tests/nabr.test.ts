import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { WebSocketServer, WebSocket } from 'ws'
import { encode, decode } from '@msgpack/msgpack'
import { createNabr, mapWord } from '../server/providers/nabr.ts'
import { assessmentEventSchema, type Session, type AssessmentEvent } from '../shared/events.ts'
import { getWords, surahs } from '../shared/content.ts'
import { wav } from '../web/src/pcm.ts'

const session: Session = {
  id: 's',
  attemptId: 'a',
  mode: 'ayah',
  language: 'ar-EG',
  surah: 1,
  from: 7,
  to: 7,
}
const w = { chapter: 1, verse: 7, word: 9 }
const start = { event: 'TILAWA_SESSION_STARTED', exit_code: 6, session_id: 'upstream' }
const result = {
  event: 'TILAWA_RESULT',
  exit_code: 6,
  websocket_id: 'upstream',
  chapter_index: 1,
  searching: false,
  confirmed_words: [],
  pending_words: [],
  tajweed_mistakes: [],
  letter_mistakes: [],
  skipped_words: [],
  substituted_words: [],
}
const last = { event: 'TILAWA_SESSION_ENDED', session_id: 'upstream' }
const audio = new Uint8Array(wav([new Int16Array(3200).fill(256)]))

async function loopback(
  t: TestContext,
  handle: (socket: WebSocket, packet: { method: string }) => void,
  context: Session & { arabicCues?: boolean } = session,
  expectedLanguage = 'ar',
) {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 })
  t.after(() => {
    for (const socket of server.clients) socket.terminate()
    server.close()
  })
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('missing local port')
  const messages: Record<string, unknown>[] = []
  const events: AssessmentEvent[] = []
  const errors: string[] = []
  let stops = 0
  server.on('connection', (socket) => {
    socket.on('error', () => {})
    socket.on('message', (data, binary) => {
      assert.ok(binary && Buffer.isBuffer(data))
      const message = decode(data) as { method: string }
      messages.push(message)
      handle(socket, message)
    })
  })
  const provider = createNabr(
    context,
    {
      apiKey: 'test-only',
      privacyConfirmed: true,
      onEvent: (e) => events.push(assessmentEventSchema.parse(e)),
      onError: (r) => errors.push(r),
      onEnded: () => {
        stops++
      },
    },
    (url) => {
      assert.equal(url.origin + url.pathname, 'wss://api.qurani.ai/v2')
      assert.equal(url.searchParams.get('api_key'), 'test-only')
      assert.equal(url.searchParams.get('lang'), expectedLanguage)
      assert.equal(url.searchParams.get('audio_format'), 'wav')
      return new WebSocket('ws://127.0.0.1:' + address.port)
    },
  )
  t.after(() => provider.dispose())
  return { provider, messages, events, errors, stops: () => stops }
}

const live = { ...session, from: 6, mode: 'live' as const, language: 'en' as const, arabicCues: true }
const sirat = { chapter: 1, verse: 6, word: 2 }
const detail = {
  ...sirat,
  letter: 0,
  error_code: 'letters_mismatch',
  message: 'لايمكن لفظ (حركة الكسر في حرف ص) في كلمة (الصِّرَاطَ) كـ (ضمة)',
  speech_like: 'ٱلصِّرَٰطَ',
}

test('English sessions request Arabic with Arabic cues and keep English otherwise', async (t) => {
  for (const arabicCues of [true, false, undefined]) {
    const { provider } = await loopback(
      t,
      (socket) => socket.send(encode(start)),
      { ...live, arabicCues },
      arabicCues ? 'ar' : 'en',
    )
    await provider.start()
  }
})

test('a delayed live letter detail is bounded, independent of the phoneme index and remains a review', async (t) => {
  const { provider, events, errors } = await loopback(
    t,
    (socket, packet) => {
      if (packet.method === 'START_TILAWA_SESSION') socket.send(encode(start))
      if (packet.method !== 'CHECK_TILAWA_AUDIO') return
      socket.send(encode({ ...result, request_id: 'unconfirmed', letter_mistakes: [detail] }))
      socket.send(encode({ ...result, request_id: 'confirmed', confirmed_words: [sirat] }))
      for (const letter of [0, 244])
        socket.send(
          encode({ ...result, request_id: 'hint-' + letter, letter_mistakes: [{ ...detail, letter }] }),
        )
      const shadda = {
        ...detail,
        letter: 2,
        error_code: 'tadeef_missed',
        message: 'الحرف ص من الكلمة الصراط مشدد',
      }
      socket.send(encode({ ...result, request_id: 'shadda', letter_mistakes: [shadda] }))
    },
    live,
  )
  await provider.start()
  provider.audio(audio)
  await t.waitFor(() => assert.equal(events.length, 4))
  assert.deepEqual(
    events.map((e) => e.observation),
    ['aligned', 'finding', 'finding', 'finding'],
  )
  for (const event of events.slice(1, 3)) {
    assert.equal(event.decision, 'review')
    assert.deepEqual(event.evidence, {
      code: detail.error_code,
      quality: 'unknown',
      articulation: { target: 'sad-kasra', heard: 'damma' },
    })
  }
  assert.deepEqual(events[3].evidence.articulation, { target: 'sad-shadda', heard: 'undoubled' })
  assert.doesNotMatch(JSON.stringify(events), /[ء-ي]|speech_like|message/)
  assert.deepEqual(errors, [])
})

test('invalid hints, Tajweed entries, other words, non-live modes and reset results keep generic evidence', async (t) => {
  for (const mode of ['live', 'ayah', 'learn', 'exam'] as const) {
    const { provider, events, errors } = await loopback(
      t,
      (socket, packet) => {
        if (packet.method === 'START_TILAWA_SESSION') socket.send(encode(start))
        if (packet.method === 'CHECK_TILAWA_AUDIO') {
          const letter_mistakes = [
            { ...detail, letter: 2, message: detail.message + ' private' },
            { ...detail, letter: 3, speech_like: 'السراط' },
            { ...detail, letter: 4, message: ['bad'], speech_like: 12 },
            { ...detail, ...w, letter: 5 },
          ]
          if (mode !== 'live') letter_mistakes.push(detail)
          socket.send(
            encode({
              ...result,
              request_id: 'active',
              confirmed_words: [sirat, w],
              letter_mistakes,
              tajweed_mistakes: [{ ...detail, letter: 6 }],
            }),
          )
        }
        if (packet.method === 'RESET_TILAWA_SESSION') {
          socket.send(
            encode({ ...result, request_id: 'late', letter_mistakes: [{ ...detail, letter: 7 }] }),
          )
          socket.send(encode(last))
        }
      },
      { ...live, mode, language: 'ar', arabicCues: mode === 'live' },
    )
    await provider.start()
    provider.audio(audio)
    await t.waitFor(() => assert.equal(events.length, mode === 'live' ? 7 : 8))
    await provider.finish()
    assert.equal(events.at(-1)?.decision, 'report')
    assert.ok(events.every((e) => e.evidence.articulation === undefined))
    assert.doesNotMatch(JSON.stringify(events), /private|[ء-ي]|speech_like|message/)
    assert.deepEqual(errors, [])
  }
})

test('word IDs cover each numbered ayah and exclude unnumbered preludes', () => {
  let words = 0
  for (const s of surahs) {
    const context = { ...session, surah: s.id, from: 1, to: s.ayahs.length }
    for (let verse = 1; verse <= s.ayahs.length; verse++) {
      const count = getWords(s.id, verse).length
      for (let word = 1; word <= count; word++) {
        assert.deepEqual(mapWord(context, { chapter: s.id, verse, word }), {
          surah: s.id,
          ayah: verse,
          word,
        })
        words++
      }
      assert.equal(mapWord(context, { chapter: s.id, verse, word: count + 1 }), undefined)
    }
  }
  assert.equal(words, 97)
  assert.equal(getWords(1, 1).length, 4)
  assert.equal(getWords(108, 1).length, 3)
  assert.equal(mapWord(session, { chapter: 1, verse: 6, word: 1 }), undefined)
})

test('binary v2 waits for acknowledgment, maps pending snapshots, delays grades and drains reset', async (t) => {
  const { provider, messages, events, errors, stops } = await loopback(t, (socket, packet) => {
    if (packet.method === 'START_TILAWA_SESSION') socket.send(encode(start))
    if (packet.method === 'CHECK_TILAWA_AUDIO') {
      socket.send(encode({ ...result, request_id: '1', pending_words: [w] }))
      socket.send(encode({ ...result, request_id: '2', confirmed_words: [w] }))
    }
    if (packet.method === 'RESET_TILAWA_SESSION') {
      const m = {
        ...w,
        letter: 4,
        error_code: 'madd_02_12',
        speech_like: 'private',
        message: 'do not trust',
      }
      for (const id of ['3', '4'])
        socket.send(encode({ ...result, request_id: id, tajweed_mistakes: [m] }))
      socket.send(
        encode({ ...result, request_id: '5', letter_mistakes: [{ ...m, error_code: 'future_case' }] }),
      )
      socket.send(encode(last))
    }
  })
  const ready = provider.start()
  provider.audio(audio)
  await ready
  assert.deepEqual(messages.slice(), [
    {
      method: 'START_TILAWA_SESSION',
      chapter_index: 1,
      verse_index: 7,
      word_index: 1,
      hafz_level: 1,
      tajweed_level: 1,
    },
  ])
  provider.audio(audio)
  await t.waitFor(() => assert.equal(events.length, 3))
  assert.deepEqual(
    events.map((e) => e.observation),
    ['heard', 'aligned', 'heard'],
  )
  assert.deepEqual(events.at(-1)?.evidence.pending, [])
  const done = provider.finish()
  provider.audio(audio)
  await done
  assert.deepEqual(
    messages.map((m) => m.method),
    ['START_TILAWA_SESSION', 'CHECK_TILAWA_AUDIO', 'RESET_TILAWA_SESSION'],
  )
  assert.deepEqual(messages[1].audio, Buffer.from(audio))
  assert.equal(events.length, 5)
  assert.equal(events[3].decision, 'report')
  assert.equal(events[3].rule, 'madd')
  assert.equal(events[3].phoneme, 4)
  assert.equal(events[3].confidence, undefined)
  assert.equal(events[4].rule, 'unknown')
  assert.ok(!JSON.stringify(events).includes('private'))
  assert.equal(stops(), 1)
  assert.deepEqual(errors, [])
})

test('matched words alone stay ungraded, a delayed recognized phonetic code creates only one review', async (t) => {
  const { provider, events } = await loopback(t, (socket, p) => {
    if (p.method === 'START_TILAWA_SESSION') socket.send(encode(start))
    if (p.method === 'CHECK_TILAWA_AUDIO') {
      const m = { ...w, letter: 1, error_code: 'tadeef_missed' }
      socket.send(encode({ ...result, request_id: 'one', confirmed_words: [w] }))
      for (const id of ['same', 'same', 'other'])
        socket.send(encode({ ...result, request_id: id, letter_mistakes: [m] }))
      socket.send(encode({ ...result, request_id: 'earlier', confirmed_words: [{ ...w, word: 8 }] }))
      socket.send(encode({ ...result, request_id: 'lost', exit_code: 7 }))
    }
  })
  await provider.start()
  provider.audio(audio)
  await t.waitFor(() => assert.equal(events.length, 5))
  assert.deepEqual(
    events.map((e) => e.observation),
    ['aligned', 'finding', 'dismissed', 'aligned', 'unassessed'],
  )
  assert.equal(events[1].rule, 'shaddah')
  assert.equal(events[1].decision, 'review')
  assert.equal(events[2].reason, 'restart')
})

test('invalid acknowledgments, malformed binary, stale identity and quota fail closed', async (t) => {
  for (const payload of [
    encode({ ...start, exit_code: 5 }),
    new Uint8Array([193]),
    encode({ event: 'QRC_ERROR', code: 'quota', message: 'test-only' }),
    encode(last),
  ]) {
    const { provider, errors, events } = await loopback(t, (socket) => socket.send(payload))
    await assert.rejects(provider.start(), /nabr-unavailable/)
    assert.equal(errors.length, 1)
    assert.ok(!errors[0].includes('test-only'))
    assert.deepEqual(events, [])
  }
})
test('network loss, malformed audio and unconfirmed privacy never continue grading', async (t) => {
  for (const invalid of [true, false]) {
    const { provider, errors, events } = await loopback(t, (socket, p) => {
      if (p.method === 'START_TILAWA_SESSION') socket.send(encode(start))
      else socket.terminate()
    })
    await provider.start()
    provider.audio(invalid ? new Uint8Array(6444) : audio)
    await t.waitFor(() => assert.ok(errors.length))
    assert.deepEqual(events, [])
    assert.deepEqual(errors, [invalid ? 'invalid-audio' : 'provider-disconnected'])
  }
  for (const privacyConfirmed of [true, false]) {
    let calls = 0
    const p = createNabr(
      session,
      {
        apiKey: privacyConfirmed ? '' : 'fake',
        privacyConfirmed,
        onEvent: () => {},
        onError: () => {},
        onEnded: () => {},
      },
      () => {
        calls++
        throw Error()
      },
    )
    await assert.rejects(p.start(), /nabr-unavailable/)
    assert.equal(calls, 0)
  }
})
