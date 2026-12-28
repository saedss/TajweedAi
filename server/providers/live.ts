import { randomUUID } from 'node:crypto'
import { WebSocket } from 'ws'
import { z } from 'zod'
import type { AssessmentEvent, Session } from '../../shared/events.ts'
import type { CoachVoice } from '../coach-voice.ts'
import {
  contextFor,
  cueSession,
  intent,
  runTutorTool,
  questionSession,
  type TutorAction,
  type TutorContext,
} from './tutor.ts'

const endpoint = 'https://api.openai.com/v1/live/sessions'
const responseSchema = z.object({
  session: z.object({ id: z.string().min(1).max(256) }),
  transport: z.object({ type: z.literal('webrtc'), sdp: z.string().min(1).max(64000) }),
})
const eventSchema = z.object({
  type: z.string().max(128),
  event_id: z.string().max(256).optional(),
  delta: z.string().optional(),
  delegation: z.object({ id: z.string().min(1).max(256), target: z.string() }).optional(),
})

type Usage = { ms: number; calls: number }
type Connection = {
  context: TutorContext
  allowance: Usage
  socket?: WebSocket
  idle?: NodeJS.Timeout
  limit?: NodeJS.Timeout
  drain?: NodeJS.Timeout
  action?: TutorAction
  started: number
  transcript: string
  seen: Set<string>
}
type Config = { apiKey: string; model?: string; coachVoice?: CoachVoice }
type Transport = { post: typeof fetch; attach: (url: URL, authorization: string) => WebSocket }
const network: Transport = {
  post: fetch,
  attach: (url, authorization) =>
    new WebSocket(url, {
      headers: { Authorization: authorization },
      maxPayload: 512 * 1024,
      handshakeTimeout: 5000,
      perMessageDeflate: false,
    }),
}
const idleMs = 25000
const manualLimits = { maxCalls: 3, callMs: 90_000, budgetMs: 180_000 }
const cueLimits = { maxCalls: 30, callMs: 22_000, budgetMs: 30 * 22_000 }
const reason = 'tutor-unavailable'

export class TutorService {
  private connections = new Map<string, Connection>()
  private usage = new Map<string, { manual: Usage; cues: Usage }>()
  private config: Config
  private transport: Transport
  constructor(config: Config, transport: Transport = network) {
    this.config = config
    this.transport = transport
  }
  active(id: string) {
    return this.connections.has(id)
  }
  status(id: string) {
    const call = this.connections.get(id)
    return { active: !!call, ...(call?.action ? { action: call.action } : {}) }
  }

  async open(session: Session, sdp: string, finding?: AssessmentEvent, cue?: string) {
    const { id } = session
    const oneShot = cue !== undefined
    const { apiKey, model = 'gpt-live-1.2', coachVoice } = this.config
    if (
      this.active(id) ||
      session.mode === 'exam' ||
      (oneShot && session.mode !== 'live') ||
      !apiKey.trim() ||
      !['gpt-live-1.2', 'gpt-live-1.1'].includes(model) ||
      sdp.length > 64000 ||
      !/^v=0\r?\n/.test(sdp) ||
      !/^m=audio /m.test(sdp) ||
      !/^m=application /m.test(sdp) ||
      /^m=(?!audio |application )/m.test(sdp)
    )
      throw new Error(reason)
    const prompt = oneShot ? cueSession(cue, coachVoice) : undefined
    const events = ['session.started', 'session.closed', 'error']
    if (oneShot) events.push('session.output_transcript.delta')
    // A cue is already scoped to one opted-in attempt by the session service.
    // Keep a separate allowance for voluntary questions across all retries.
    let usage = this.usage.get(id)
    if (!usage) {
      usage = { manual: { ms: 0, calls: 0 }, cues: { ms: 0, calls: 0 } }
      this.usage.set(id, usage)
      setTimeout(() => this.usage.delete(id), 24 * 3600_000).unref()
    }
    const allowance = oneShot ? usage.cues : usage.manual
    const { maxCalls, callMs, budgetMs } = oneShot ? cueLimits : manualLimits
    if (allowance.calls >= maxCalls || allowance.ms >= budgetMs) throw new Error('tutor-limit')
    allowance.calls++
    const call: Connection = {
      context: oneShot ? { session } : contextFor({ ...session }, finding),
      allowance,
      started: Date.now(),
      transcript: '',
      seen: new Set(),
    }
    this.connections.set(id, call)
    const current = () => this.connections.get(id) === call
    const stop = () => {
      if (current()) this.close(id)
    }
    const resetIdle = () => {
      clearTimeout(call.idle)
      call.idle = setTimeout(stop, idleMs).unref()
    }
    call.limit = setTimeout(stop, Math.min(callMs, budgetMs - allowance.ms)).unref()
    resetIdle()
    try {
      const authorization = 'Bearer ' + apiKey
      const response = await this.transport.post(endpoint, {
        method: 'POST',
        headers: { Authorization: authorization, 'Content-Type': 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
        body: JSON.stringify({
          session: {
            model,
            store: false,
            speech_eagerness: oneShot ? 'high' : 'low',
            ...(prompt ?? questionSession(call.context, coachVoice)),
            delegation: { type: 'client' },
            client: {
              data_channel: {
                allowed_client_events: ['session.close'],
                allowed_server_events: events.map((type) => ({
                  type,
                })),
              },
            },
          },
          transport: { type: 'webrtc', sdp },
        }),
      })
      if (!response.ok) throw new Error(reason)
      const result = responseSchema.parse(await response.json())
      const url = new URL(
        'wss://api.openai.com/v1/live/sessions/' + encodeURIComponent(result.session.id) + '/attach',
      )
      const socket = (call.socket = this.transport.attach(url, authorization))
      // Install listeners before admitting the frontend. Sideband reflects raw
      // media too. Discard it immediately and never copy it to the grader.
      socket.on('message', (bytes, binary) => {
        try {
          if (binary) return stop()
          const event = eventSchema.parse(JSON.parse(bytes.toString()))
          if (event.type === 'session.closed') {
            clearTimeout(call.drain)
            socket.close()
            stop()
            return
          }
          if (!current()) return
          if (event.type === 'error') return stop()
          if (oneShot) {
            // No delegation or learner speech is permitted in this route.
            if (
              event.type === 'session.delegation.created' ||
              (event.type === 'session.input_transcript.delta' && event.delta?.trim())
            )
              stop()
            return
          }
          if (event.type === 'session.input_transcript.delta' && event.delta) {
            resetIdle()
            call.transcript = (call.transcript + event.delta).slice(-512)
          }
          if (
            event.type !== 'session.delegation.created' ||
            !event.delegation ||
            event.delegation.target !== 'client' ||
            call.action
          )
            return
          const delegationId = event.delegation.id
          if (call.seen.has(delegationId)) return
          if (call.seen.size >= 16 || socket.bufferedAmount > 16000) return stop()
          call.seen.add(delegationId)
          const { message, action } = runTutorTool(call.context, {
            sessionId: id,
            attemptId: session.attemptId,
            action: intent(call.transcript),
          })
          call.transcript = ''
          call.action = action
          socket.send(
            JSON.stringify({
              type: action ? 'session.thinking.append' : 'session.commentary.append',
              event_id: randomUUID(),
              delegation_id: delegationId,
              content: message,
            }),
          )
        } catch {
          stop()
        }
      })
      socket.once('error', stop)
      socket.once('close', () => {
        clearTimeout(call.drain)
        stop()
      })
      await new Promise<void>((resolve, reject) => {
        socket.once('open', resolve)
        socket.once('error', reject)
        socket.once('close', () => reject(new Error(reason)))
      })
      if (!current()) {
        this.drain(call)
        throw new Error(reason)
      }
      return { sdp: result.transport.sdp }
    } catch {
      stop()
      throw new Error(reason)
    }
  }

  private drain(call: Connection) {
    const socket = call.socket
    if (socket?.readyState !== WebSocket.OPEN || call.drain) return
    call.drain = setTimeout(() => socket.terminate(), 2000).unref()
    socket.send(JSON.stringify({ type: 'session.close' }))
  }
  close(id: string) {
    const call = this.connections.get(id)
    if (!call) return
    this.connections.delete(id)
    call.allowance.ms += Math.max(0, Date.now() - call.started)
    clearTimeout(call.limit)
    clearTimeout(call.idle)
    call.transcript = ''
    this.drain(call)
  }
}
