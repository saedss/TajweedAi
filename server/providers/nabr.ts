import { validWav } from '../../shared/wav.ts'
import { WebSocket } from 'ws'
import { decode, encode } from '@msgpack/msgpack'
import { z } from 'zod'
import { getWords } from '../../shared/content.ts'
import { CorrectionPolicy, inRange, type Observation } from '../../shared/policy.ts'
import type { AssessmentEvent, Location, Session } from '../../shared/events.ts'
import { nabrDetail } from './nabr-detail.ts'

const identifier = z.string().min(1).max(256)
const word = z.object({
  chapter: z.int().positive(),
  verse: z.int().positive(),
  word: z.int().positive(),
})
const mistake = word.extend({
  letter: z.int().min(0).max(255),
  error_code: z.string().max(128).nullish(),
})
const letterMistake = mistake.extend({
  // Optional hints are untrusted. An unsupported shape must leave the
  // structured finding usable without forwarding any provider copy.
  message: z.unknown().optional(),
  speech_like: z.unknown().optional(),
})
const exitCode = z.int().min(0).max(9)
const packet = z.discriminatedUnion('event', [
  z.object({ event: z.literal('QRC_CLIENT_CONNECTED'), websocket_id: identifier }),
  z.object({ event: z.literal('TILAWA_SESSION_STARTED'), session_id: identifier, exit_code: exitCode }),
  z.object({ event: z.literal('TILAWA_SESSION_ENDED'), session_id: identifier }),
  z.object({ event: z.literal('KEEP_ALIVE'), websocket_id: identifier }),
  z.object({ event: z.literal('QRC_ERROR'), code: identifier }),
  z.object({
    event: z.literal('TILAWA_RESULT'),
    exit_code: exitCode,
    websocket_id: identifier,
    request_id: identifier,
    chapter_index: z.int(),
    searching: z.literal(false),
    pending_words: z.array(word).max(128),
    confirmed_words: z.array(word).max(128),
    substituted_words: z.array(word).max(128),
    skipped_words: z.array(word).max(128),
    tajweed_mistakes: z.array(mistake).max(128),
    letter_mistakes: z.array(letterMistake).max(128),
  }),
])
type Result = Extract<z.infer<typeof packet>, { event: 'TILAWA_RESULT' }>
type Word = z.infer<typeof word>

// Codes describe reports, not validated ability to assess the category.
// A phoneme index alone cannot disambiguate the two elongations at 1:7.
const categories = new Map<string, string>([
  ['ghunna_extra', 'ghunnah'],
  ['ghunna_missed', 'ghunnah'],
  ['qalqala_extra', 'qalqalah'],
  ['qalqala_missed', 'qalqalah'],
  ['iqlab_missed', 'iqlab'],
  ['idgham_missed', 'idgham'],
  ['ikhfa_extra', 'ikhfa'],
  ['ikhfa_missed', 'ikhfa'],
  ['tafkhem_extra', 'heavy-light'],
  ['tafkhem_missed', 'heavy-light'],
  ['madd_extra', 'madd'],
  ['madd_missed_02', 'madd'],
  ['madd_12_02', 'madd'],
  ['madd_missed_12', 'madd'],
  ['madd_02_12', 'madd'],
  ['letters_mismatch', 'letter-or-vowel'],
  ['letters_extra', 'letter-or-vowel'],
  ['letters_missed', 'letter-or-vowel'],
  ['tadeef_extra', 'shaddah'],
  ['tadeef_missed', 'shaddah'],
])

export function mapWord(session: Session, { chapter, verse, word }: Word): Location | undefined {
  const location = { surah: chapter, ayah: verse, word }
  if (inRange(session, location) && getWords(chapter, verse)[word - 1]) return location
}

export interface NabrOptions {
  apiKey: string
  privacyConfirmed: boolean
  onEvent(event: AssessmentEvent): void
  onError(reason: string): void
  onEnded(): void
}
export interface RecitationProvider {
  start(): Promise<void>
  audio(wav: Uint8Array): void
  boundary(ayah: number): void
  finish(): Promise<void>
  dispose(): void
}

const position = (word: Location) => word.ayah * 1000 + word.word

// One upstream socket per attempt. Resuming after loss requires a new attempt.
// No retransmission buffer or transparent reconnection across a consent boundary.
export function createNabr(
  input: Session & { arabicCues?: boolean },
  options: NabrOptions,
  connect = (url: URL) =>
    new WebSocket(url, { maxPayload: 128 * 1024, perMessageDeflate: false, handshakeTimeout: 8000 }),
): RecitationProvider {
  const session = { ...input }
  const policy = new CorrectionPolicy(session)
  let state: 'idle' | 'starting' | 'ready' | 'ending' | 'ended' = 'idle'
  let socket: WebSocket | undefined
  let startedAt = 0
  let connectionId: string | undefined
  let upstreamId: string | undefined
  let current: Location = { surah: session.surah, ayah: session.from, word: 1 }
  let pending = ''
  let lastPosition = 0
  let stalledFrames = 0
  let noisyFrames = 0
  let totalFrames = 0
  let activeFrames = 0
  let nextSend = 0
  let timeout: ReturnType<typeof setTimeout>
  let resolveReady: () => void
  let rejectReady: (e: Error) => void
  let resolveFinal: () => void
  const finished = new Promise<void>((resolve) => {
    resolveFinal = resolve
  })
  const confirmations = new Set<number>()
  const requests = new Set<string>()
  const now = () => Math.max(0, Math.round(performance.now() - startedAt))

  function end(reason?: string, cancelled = false) {
    if (state === 'ended') return
    const connecting = state === 'starting'
    state = 'ended'
    clearTimeout(timeout)
    if (socket?.readyState === WebSocket.OPEN) socket.close()
    else if (socket?.readyState === WebSocket.CONNECTING) socket.terminate()
    if (connecting) rejectReady(new Error('nabr-unavailable'))
    resolveFinal()
    if (cancelled) return
    if (reason) options.onError(reason)
    else options.onEnded()
  }
  function deadline(ms: number) {
    clearTimeout(timeout)
    timeout = setTimeout(() => end('provider-timeout'), ms)
  }
  function send(payload: Record<string, unknown>) {
    if (!socket || socket.readyState !== WebSocket.OPEN || socket.bufferedAmount > 3 * 6600)
      return end('provider-backpressure')
    socket.send(encode(payload), (error) => {
      if (error) end('provider-unavailable')
    })
  }
  function publish(e?: AssessmentEvent) {
    if (state !== 'ended' && e) options.onEvent(e)
  }
  function observe(
    location: Location,
    observation: Observation['observation'],
    code: string,
    extra: Partial<Pick<Observation, 'phoneme' | 'rule' | 'evidence'>> = {},
  ) {
    const e: Observation = {
      sessionId: session.id,
      attemptId: session.attemptId,
      provider: 'nabr',
      version: 'v2',
      location,
      observation,
      pause: 'unknown',
      evidence: { code },
      ...extra,
    }
    publish(policy.submit(e, now(), state === 'ending'))
  }
  function result(r: Result) {
    if (
      r.chapter_index !== session.surah ||
      (r.websocket_id !== upstreamId && r.websocket_id !== connectionId)
    )
      return end('provider-mismatch')
    if (requests.has(r.request_id)) return
    if (requests.size >= 256) requests.delete(requests.values().next().value!)
    requests.add(r.request_id)
    if (r.exit_code === 7) {
      pending = ''
      return observe(current, 'unassessed', 'no-match')
    }
    if (r.exit_code !== 6 && r.exit_code !== 8) return end('provider-rejected')
    const mapped = (w: Word) => mapWord(session, w)
    for (const w of r.confirmed_words) {
      const location = mapped(w)
      if (!location) continue
      const pos = position(location)
      if (pos < lastPosition) {
        observe(location, 'dismissed', 'restart')
        for (const n of confirmations) if (n >= pos) confirmations.delete(n)
      }
      if (!confirmations.has(pos)) {
        confirmations.add(pos)
        current = location
        lastPosition = pos
        stalledFrames = 0
        observe(location, 'aligned', 'confirmed')
      }
    }
    // Pending words are snapshots. Empty clears any previous pending overlay.
    const words = r.pending_words.map(mapped).filter((w): w is Location => !!w)
    const next = words.map(position).join(',')
    if (next !== pending) {
      pending = next
      const target = words.at(-1) ?? current
      observe(target, 'heard', 'pending', { evidence: { code: 'pending', pending: words } })
    }
    for (const [items, rule] of [
      [r.skipped_words, 'omission'],
      [r.substituted_words, 'substitution'],
    ] as const) {
      for (const w of items) {
        const location = mapped(w)
        if (location && (rule === 'omission' || confirmations.has(position(location))))
          observe(location, 'finding', rule, { rule })
      }
    }
    for (const items of [r.tajweed_mistakes, r.letter_mistakes]) {
      for (const m of items) {
        const location = mapped(m)
        if (!location || !confirmations.has(position(location))) continue
        const code = m.error_code && /^[a-z0-9_]{1,64}$/.test(m.error_code) ? m.error_code : 'unknown'
        const rule = categories.get(code) ?? 'unknown'
        const letter = rule === 'shaddah' || rule === 'letter-or-vowel'
        const quality =
          totalFrames && (!activeFrames || noisyFrames > totalFrames / 2) ? 'poor' : 'unknown'
        const articulation =
          session.mode === 'live' &&
          state === 'ready' &&
          quality !== 'poor' &&
          items === r.letter_mistakes &&
          'message' in m
            ? nabrDetail(location, code, m)
            : undefined
        observe(location, 'finding', code, {
          rule: letter === (items === r.letter_mistakes) ? rule : 'unknown',
          phoneme: m.letter,
          evidence: {
            code,
            quality,
            ...(articulation ? { articulation } : {}),
          },
        })
      }
    }
    // 8 is final for the surah. Selection end can precede the actual surah end.
    if (r.exit_code === 8) return end()
    if (r.confirmed_words.some((w) => w.chapter === session.surah && w.verse > session.to)) void finish()
  }

  function receive(bytes: Uint8Array) {
    const message = packet.parse(
      decode(bytes, {
        maxArrayLength: 256,
        maxMapLength: 64,
        maxStrLength: 8192,
        maxBinLength: 8192,
        maxExtLength: 0,
      }),
    )
    if (message.event === 'QRC_ERROR') {
      return end(message.code === 'backpressure' ? 'provider-backpressure' : 'provider-rejected')
    }
    if (message.event === 'QRC_CLIENT_CONNECTED') {
      connectionId = message.websocket_id
      return
    }
    if (message.event === 'KEEP_ALIVE') {
      if (state === 'ready') deadline(35000)
      return
    }
    if (message.event === 'TILAWA_SESSION_STARTED') {
      if (state !== 'starting' || message.exit_code !== 6) return end('provider-rejected')
      upstreamId = message.session_id
      state = 'ready'
      startedAt = performance.now()
      deadline(35000)
      resolveReady()
      return
    }
    if (state !== 'ready' && state !== 'ending') return end('provider-protocol')
    if (message.event === 'TILAWA_SESSION_ENDED') {
      if (message.session_id !== upstreamId) return end('provider-mismatch')
      return end()
    }
    if (state === 'ready') deadline(35000)
    result(message)
  }

  function start() {
    if (
      state !== 'idle' ||
      !options.apiKey.trim() ||
      !options.privacyConfirmed ||
      !inRange(session, current) ||
      !inRange(session, { ...current, ayah: session.to })
    )
      return Promise.reject(new Error('nabr-unavailable'))
    const ready = new Promise<void>((resolve, reject) => {
      resolveReady = resolve
      rejectReady = reject
    })
    state = 'starting'
    deadline(10000)
    try {
      const url = new URL('wss://api.qurani.ai/v2')
      url.search = new URLSearchParams({
        api_key: options.apiKey,
        lang: session.language === 'en' && !session.arabicCues ? 'en' : 'ar',
        audio_format: 'wav',
      }).toString()
      socket = connect(url)
      socket.once('error', () => end('provider-unavailable'))
      socket.once('close', () => end('provider-disconnected'))
      socket.on('message', (bytes, binary) => {
        if (state === 'ended') return
        if (!binary || !(bytes instanceof Uint8Array) || bytes.byteLength > 128 * 1024)
          return end('provider-protocol')
        try {
          receive(bytes)
        } catch {
          end('provider-protocol')
        }
      })
      socket.once('open', () =>
        send({
          method: 'START_TILAWA_SESSION',
          chapter_index: session.surah,
          verse_index: session.from,
          word_index: 1,
          hafz_level: 1,
          tajweed_level: 1,
        }),
      )
    } catch {
      end('provider-unavailable')
    }
    return ready
  }
  function audio(wav: Uint8Array) {
    if (state !== 'ready') return
    if (!validWav(wav)) return end('invalid-audio')
    const clock = performance.now()
    if (nextSend - clock > 400) return end('provider-backpressure')
    nextSend = Math.max(nextSend, clock) + 200
    const frame = new DataView(wav.buffer, wav.byteOffset + 44, 6400)
    let clipped = 0
    let peak = 0
    for (let i = 0; i < 6400; i += 2) {
      const sample = Math.abs(frame.getInt16(i, true))
      if (sample >= 32760) clipped++
      peak = Math.max(peak, sample)
    }
    totalFrames++
    if (clipped > 320) noisyFrames++
    if (peak > 128) activeFrames++
    if (++stalledFrames === 60) observe(current, 'unassessed', 'alignment-stalled')
    send({ method: 'CHECK_TILAWA_AUDIO', audio: wav, client_sent_at_ms: Date.now() })
  }
  function boundary(ayah: number) {
    if (state !== 'ready' || ayah !== current.ayah || !lastPosition) return
    publish(
      policy.pause(
        { kind: 'manual-ayah', location: current, soundComplete: true, quiet: true, playback: false },
        now(),
      ),
    )
  }
  function finish() {
    if (state === 'starting' || state === 'idle') end(undefined, true)
    if (state === 'ready') {
      state = 'ending'
      policy.finish(now())
      deadline(2000)
      send({ method: 'RESET_TILAWA_SESSION' })
    }
    return finished
  }
  return { start, audio, finish, boundary, dispose: () => end(undefined, true) }
}
