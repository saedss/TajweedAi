import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import Fastify, { type FastifyRequest } from 'fastify'
import cookie from '@fastify/cookie'
import rateLimit from '@fastify/rate-limit'
import staticFiles from '@fastify/static'
import websocket from '@fastify/websocket'
import { z } from 'zod'
import { surahs, tanzilNotice } from '../shared/content.ts'
import { Service, Problem, guestTTL, type Dependencies } from './service.ts'
import { registerLocalSettings, type LocalSettings } from './local-settings.ts'
import * as schema from './schema.ts'

const prefix = '/api/v1'
const key = 'riwaq_guest'
const sessionId = (request: FastifyRequest) => schema.sessionParams.parse(request.params).id
const localHosts = new Set(['127.0.0.1', 'localhost', '[::1]'])
const routeLimit = { config: { rateLimit: { max: 12, timeWindow: '1 minute' } } }

export async function buildApp(
  options: Dependencies & {
    origin?: string
    staticRoot?: string | false
    configureLocal?: (
      keys: LocalSettings,
    ) => Pick<Dependencies, 'assessment' | 'tutor' | 'privacyConfirmed'>
  } = {},
) {
  const url = options.origin ? new URL(options.origin) : undefined
  const secure = url?.protocol === 'https:'
  if (
    url &&
    (url.origin !== options.origin ||
      (!secure && (url.protocol !== 'http:' || !localHosts.has(url.hostname))))
  ) {
    throw new Error('PUBLIC_ORIGIN must be a canonical HTTPS origin, or HTTP on loopback.')
  }
  const app = Fastify({
    logger: false,
    bodyLimit: 80_000,
    requestTimeout: 15_000,
    trustProxy: secure ? 'loopback' : false,
  })
  if (
    options.configureLocal &&
    (url?.origin !== 'http://127.0.0.1:8788' || process.platform !== 'darwin')
  )
    throw Error('Local settings require the dedicated Mac launcher.')
  const service = new Service({ ...options, localSettings: !!options.configureLocal })
  await app.register(cookie)
  await app.register(websocket, { options: { maxPayload: 6448, perMessageDeflate: false } })
  app.addHook('onClose', async () => service.shutdown())

  app.addHook('onRequest', async (req, reply) => {
    reply
      .header('X-Content-Type-Options', 'nosniff')
      .header('Referrer-Policy', 'no-referrer')
      .header('Permissions-Policy', 'microphone=(self), camera=()')
      .header('Content-Security-Policy', "frame-ancestors 'none'; base-uri 'self'; object-src 'none'")
    if (secure) reply.header('Strict-Transport-Security', 'max-age=31536000')
    // The external reverse proxy must replace all incoming forwarding headers.
    if (
      (secure && req.protocol !== 'https') ||
      (url && req.host !== url.host) ||
      (!url && !localHosts.has(req.hostname))
    )
      throw new Problem(403, 'origin')
  })
  app.setErrorHandler((error, _, reply) => {
    if (error instanceof Problem) return reply.code(error.status).send({ error: error.message })
    if (error instanceof z.ZodError) return reply.code(400).send({ error: 'invalid-request' })
    if (
      error instanceof Error &&
      'statusCode' in error &&
      typeof error.statusCode === 'number' &&
      error.statusCode >= 400 &&
      error.statusCode < 500
    ) {
      return reply
        .code(error.statusCode)
        .send({ error: error.statusCode === 429 ? 'rate-limit' : 'invalid-request' })
    }
    // Never surface upstream URLs, keys, SDP, SQL, request bodies or stack traces.
    return reply.code(503).send({ error: 'unavailable' })
  })
  async function guest(req: FastifyRequest) {
    const auth = await service.guest(req.cookies[key])
    if (!auth) throw new Problem(401, 'guest-expired')
    return auth
  }
  const cookieOptions = { path: prefix, httpOnly: true, sameSite: 'strict' as const, secure }
  await app.register(
    async (api) => {
      await api.register(rateLimit, { max: 120, timeWindow: '1 minute' })
      api.addHook('onRequest', async (req, reply) => {
        reply.header('Cache-Control', 'no-store')
        const origin = req.headers.origin
        const isUpgrade = req.headers.upgrade?.toLowerCase() === 'websocket'
        if ((isUpgrade || !['GET', 'HEAD'].includes(req.method)) && !origin)
          throw new Problem(403, 'origin')
        if (origin && origin !== (url?.origin ?? 'http://' + req.host)) throw new Problem(403, 'origin')
        if (req.url.includes('?')) throw new Problem(400, 'unexpected-query')
      })
      api.get('/capabilities', async () => service.capabilities())
      api.get('/passages/:surah', async (req) => {
        const { surah } = z.object({ surah: z.string().regex(/^[1-9][0-9]{0,2}$/) }).parse(req.params)
        const passage = surahs.find((s) => s.id === Number(surah))
        if (!passage) throw new Problem(404, 'not-found')
        return { ...passage, tanzilNotice }
      })
      api.post('/sessions', routeLimit, async (req, reply) => {
        const { report, cookie } = await service.start(
          schema.startSchema.parse(req.body),
          req.cookies[key],
        )
        if (cookie) reply.setCookie(key, cookie, { ...cookieOptions, maxAge: guestTTL / 1000 })
        return report
      })
      api.get('/sessions', async (req) => {
        const auth = await service.guest(req.cookies[key])
        return auth ? service.history(auth.owner) : []
      })
      api.get('/sessions/:id', async (req) => service.get((await guest(req)).owner, sessionId(req)))
      api.post('/sessions/:id/retry', async (req) => {
        const { attemptId, ayah } = schema.retrySchema.parse(req.body)
        return service.transition((await guest(req)).owner, sessionId(req), attemptId, ayah)
      })
      api.post('/sessions/:id/park', async (req) => {
        const { attemptId, findingSeq } = schema.parkSchema.parse(req.body)
        return service.park((await guest(req)).owner, sessionId(req), attemptId, findingSeq)
      })
      api.post('/sessions/:id/finish', async (req) => {
        const { attemptId, peeks } = schema.finishSchema.parse(req.body)
        return service.transition((await guest(req)).owner, sessionId(req), attemptId, undefined, peeks)
      })
      api.post('/sessions/:id/dispute', async (req) =>
        service.dispute((await guest(req)).owner, sessionId(req), schema.disputeSchema.parse(req.body)),
      )
      api.delete('/sessions/:id', async (req, reply) => {
        await service.remove((await guest(req)).owner, sessionId(req))
        return reply.code(204).send()
      })
      api.delete('/guest', async (req, reply) => {
        const auth = await service.guest(req.cookies[key])
        if (auth) await service.logout(auth.owner)
        return reply.clearCookie(key, cookieOptions).code(204).send()
      })
      api.post('/sessions/:id/tutor', routeLimit, async (req) => {
        const { attemptId, sdp, cueSeq, findingSeq } = schema.tutorSchema.parse(req.body)
        const auth = await guest(req)
        return service.startTutor(
          auth.owner,
          auth.expires,
          sessionId(req),
          attemptId,
          sdp,
          cueSeq,
          findingSeq,
        )
      })
      api.get('/sessions/:id/tutor', async (req) =>
        service.tutorStatus((await guest(req)).owner, sessionId(req)),
      )
      api.delete('/sessions/:id/tutor', async (req, reply) => {
        await service.closeTutor((await guest(req)).owner, sessionId(req))
        return reply.code(204).send()
      })
      api.post('/sessions/:id/tutor/prepare', routeLimit, async (req) => {
        const { attemptId, sdp } = schema.prepareTutorSchema.parse(req.body)
        const auth = await guest(req)
        return service.prepareTutor(auth.owner, auth.expires, sessionId(req), attemptId, sdp)
      })
      api.post('/sessions/:id/tutor/speak', routeLimit, async (req, reply) => {
        const { attemptId, cueSeq } = schema.speakTutorSchema.parse(req.body)
        await service.speakTutor((await guest(req)).owner, sessionId(req), attemptId, cueSeq)
        return reply.code(204).send()
      })
      api.delete('/sessions/:id/tutor/prepared/:attemptId', async (req, reply) => {
        const { id, attemptId } = schema.streamParams.parse(req.params)
        await service.closePreparedTutor((await guest(req)).owner, id, attemptId)
        return reply.code(204).send()
      })

      api.get(
        '/sessions/:id/stream/:attemptId',
        {
          websocket: true,
          preValidation: async (req) => {
            const { id, attemptId } = schema.streamParams.parse(req.params)
            const report = await service.get((await guest(req)).owner, id)
            if (
              report.finishedAt ||
              report.attemptId !== attemptId ||
              report.attempts.at(-1)?.status !== 'new'
            ) {
              throw new Problem(409, 'stale-attempt')
            }
          },
        },
        (socket, req) => {
          socket.on('error', () => socket.terminate())
          socket.pause()
          const { id, attemptId } = schema.streamParams.parse(req.params)
          void guest(req)
            .then(({ owner, expires }) => service.join(owner, expires, id, attemptId, socket))
            .catch(() => {
              socket.resume()
              socket.close(1008, 'unavailable')
            })
        },
      )
    },
    { prefix },
  )

  const configure = options.configureLocal
  if (configure) registerLocalSettings(app, (keys) => service.replaceProviders(configure(keys)))
  const root = options.staticRoot ?? fileURLToPath(new URL('../dist', import.meta.url))
  if (root && existsSync(root)) {
    await app.register(staticFiles, { root })
    app.setNotFoundHandler((req, reply) => {
      if (
        req.method === 'GET' &&
        !req.url.startsWith('/api/') &&
        req.headers.accept?.includes('text/html')
      ) {
        return reply.sendFile('index.html')
      }
      return reply.code(404).send({ error: 'not-found' })
    })
  } else {
    app.setNotFoundHandler((_, reply) => reply.code(404).send({ error: 'not-found' }))
  }
  return app
}
