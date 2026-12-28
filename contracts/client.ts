import type { components } from './generated.ts'

type Schemas = components['schemas']
export type Session = Schemas['Session']
export type Attempt = Schemas['Attempt']
export type Observation = Schemas['Observation']
export type Capabilities = Schemas['Capabilities']
export type Start = Schemas['Start']

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    code: string,
  ) {
    super(code)
  }
}

const prefix = '/api/v1'
async function request<T>(path: string, method = 'GET', body?: object): Promise<T> {
  const response = await fetch(prefix + path, {
    method,
    credentials: 'same-origin',
    cache: 'no-store',
    ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(
      path.endsWith('/tutor') || path.endsWith('/tutor/prepare') ? 20_000 : 10_000,
    ),
    keepalive: method === 'DELETE',
  })
  if (!response.ok) {
    const problem: Schemas['Error'] | null = await response.json().catch(() => null)
    throw new ApiError(response.status, problem?.error || 'unavailable')
  }
  return response.status === 204 ? (undefined as T) : await response.json()
}

type Handlers = {
  ready: () => void
  event: (event: Observation, reportedAtMs?: number) => void
  lost: () => void
  ended?: () => void
}
function stream({ id, attemptId }: Session, handlers: Handlers) {
  const url = new URL(prefix + '/sessions/' + id + '/stream/' + attemptId, location.origin)
  url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
  const socket = new WebSocket(url)
  let seq = 0
  let ready = false
  let paused = false
  let closed = false
  const timeout = setTimeout(() => end(true), 15_000)
  function end(lost: boolean) {
    if (closed) return
    closed = true
    clearTimeout(timeout)
    socket.close()
    if (lost) handlers.lost()
  }
  socket.onclose = (event) => end(event.code !== 1000)
  socket.onerror = () => end(true)
  socket.onmessage = (message) => {
    if (closed) return
    let frame: Schemas['ServerFrame']
    try {
      frame = JSON.parse(message.data)
    } catch {
      return end(true)
    }
    if (frame.type === 'ready' && frame.attemptId === attemptId && !ready) {
      clearTimeout(timeout)
      ready = true
      handlers.ready()
    } else if (frame.type === 'ended' && frame.attemptId === attemptId) {
      end(false)
      if (handlers.ended) handlers.ended()
      else handlers.lost()
    } else if (
      frame.type === 'event' &&
      frame.event.sessionId === id &&
      frame.event.attemptId === attemptId
    ) {
      handlers.event(frame.event, frame.reportedAtMs)
    } else {
      end(true)
    }
  }
  function control(frame: Schemas['Control']) {
    if (!closed && socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(frame))
  }
  return {
    send(wav: ArrayBuffer) {
      if (closed || paused || !ready) return
      if (
        socket.readyState !== WebSocket.OPEN ||
        socket.bufferedAmount > 3 * 6448 ||
        wav.byteLength !== 6444
      ) {
        return end(true)
      }
      const packet = new Uint8Array(wav.byteLength + 4)
      new DataView(packet.buffer).setUint32(0, ++seq)
      packet.set(new Uint8Array(wav), 4)
      socket.send(packet)
    },
    pause() {
      if (ready && !paused) control({ type: 'pause', seq: ++seq })
      paused = true
    },
    resume() {
      if (ready && paused) control({ type: 'resume', seq: ++seq })
      paused = false
    },
    boundary(ayah: number) {
      if (ready) control({ type: 'boundary', seq: ++seq, ayah })
    },
    close() {
      control({ type: 'cancel', seq: ++seq })
      end(false)
    },
  }
}

const pathFor = (id: string) => '/sessions/' + encodeURIComponent(id)
export const api = {
  capabilities: () => request<Capabilities>('/capabilities'),
  passage: (surah: number) => request<Schemas['Passage']>('/passages/' + surah),
  start: (input: Start) => request<Session>('/sessions', 'POST', input),
  history: () => request<Session[]>('/sessions'),
  report: (id: string) => request<Session>(pathFor(id)),
  retry: ({ id, attemptId }: Session, ayah: number) =>
    request<Session>(pathFor(id) + '/retry', 'POST', { attemptId, ayah } satisfies Schemas['Retry']),
  park: ({ id, attemptId }: Session, findingSeq?: number) =>
    request<Session>(pathFor(id) + '/park', 'POST', { attemptId, findingSeq } satisfies Schemas['Park']),
  finish: ({ id, attemptId }: Session, peeks = 0) =>
    request<Session>(pathFor(id) + '/finish', 'POST', { attemptId, peeks } satisfies Schemas['Finish']),
  dispute: ({ id }: Session, seq: number, action: 'dismiss' | 'flag') =>
    request<Session>(pathFor(id) + '/dispute', 'POST', { seq, action } satisfies Schemas['Dispute']),
  delete: (id: string) => request<void>(pathFor(id), 'DELETE'),
  logout: () => request<void>('/guest', 'DELETE'),
  tutor: (
    { id, attemptId }: Pick<Session, 'id' | 'attemptId'>,
    sdp: string,
    cueSeq?: number,
    findingSeq?: number,
  ) =>
    request<Schemas['TutorAnswer']>(pathFor(id) + '/tutor', 'POST', {
      attemptId,
      sdp,
      cueSeq,
      findingSeq,
      consent: true,
    } satisfies Schemas['Tutor']),
  tutorStatus: ({ id }: Pick<Session, 'id'>) => request<Schemas['TutorStatus']>(pathFor(id) + '/tutor'),
  closeTutor: ({ id }: Pick<Session, 'id'>) => request<void>(pathFor(id) + '/tutor', 'DELETE'),
  prepareTutor: ({ id, attemptId }: Pick<Session, 'id' | 'attemptId'>, sdp: string) =>
    request<Schemas['TutorAnswer']>(pathFor(id) + '/tutor/prepare', 'POST', {
      attemptId,
      sdp,
      consent: true,
    } satisfies Schemas['PrepareTutor']),
  speakTutor: ({ id, attemptId }: Pick<Session, 'id' | 'attemptId'>, cueSeq: number) =>
    request<void>(pathFor(id) + '/tutor/speak', 'POST', {
      attemptId,
      cueSeq,
    } satisfies Schemas['SpeakTutor']),
  closePreparedTutor: ({ id, attemptId }: Pick<Session, 'id' | 'attemptId'>) =>
    request<void>(pathFor(id) + '/tutor/prepared/' + encodeURIComponent(attemptId), 'DELETE'),
  stream,
}
