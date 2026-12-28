import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { lstat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'

const host = '127.0.0.1:8788'
const origin = 'http://' + host
const path = '/api/v1/local-settings'
const key = z
  .string()
  .trim()
  .max(2048)
  .regex(/^[!-~]*$/)
const stored = z.strictObject({
  nabr: key.min(1).optional(),
  openai: key.min(1).optional(),
  privacy: z.boolean(),
})
const edit = z.strictObject({
  nabr: key.optional(),
  openai: key.optional(),
  privacy: z.boolean().optional(),
  clear: z.boolean().optional(),
})
export type LocalSettings = z.infer<typeof stored>
export interface SettingsStore {
  read(): Promise<LocalSettings>
  write(settings: LocalSettings): Promise<void>
  clear(): Promise<void>
}
type Apply = (settings: LocalSettings) => void | Promise<void>

const unavailable = () => new Error('local-settings-unavailable')

// All arguments are fixed. The helper reads JSON on a pipe, and only a read
// returns secret bytes. Never propagate child errors or its streams to callers.
function keychain(executable: string, testID?: string): SettingsStore {
  async function run(operation: 'read' | 'write' | 'delete', settings?: LocalSettings) {
    if (process.platform !== 'darwin') throw unavailable()
    const [dir, file] = await Promise.all([lstat(dirname(executable)), lstat(executable)])
    const owner = process.getuid!()
    if (
      !dir.isDirectory() ||
      !file.isFile() ||
      dir.uid !== owner ||
      file.uid !== owner ||
      dir.mode & 0o077 ||
      file.mode & 0o077 ||
      !(file.mode & 0o100)
    )
      throw unavailable()
    return new Promise<LocalSettings>((resolve, reject) => {
      const child = execFile(
        executable,
        [],
        {
          encoding: 'buffer',
          cwd: '/',
          env: { HOME: homedir(), PATH: '/usr/bin:/bin' },
          maxBuffer: 16384,
          timeout: 30000,
        },
        (error, stdout, stderr) => {
          try {
            if (error) throw unavailable()
            if (operation === 'read') resolve(stored.parse(JSON.parse(stdout.toString('utf8'))))
            else resolve({ privacy: false })
          } catch {
            reject(unavailable())
          } finally {
            stdout.fill(0)
            stderr.fill(0)
          }
        },
      )
      const payload = Buffer.from(JSON.stringify({ operation, testID, ...settings }), 'utf8')
      child.stdin!.on('error', () => reject(unavailable()))
      child.stdin!.end(payload, () => payload.fill(0))
    })
  }
  return {
    read: () => run('read'),
    async write(settings) {
      await run('write', stored.parse(settings))
    },
    async clear() {
      await run('delete')
    },
  }
}

const vault = keychain(join(homedir(), '.riwaq', 'bin', 'riwaq-keychain'))
export const readLocalSettings = (): Promise<LocalSettings> => vault.read()

// Explicitly isolated fixture factory, never selected by an HTTP request.
export const disposableKeychain = (helper: string): SettingsStore => keychain(helper, randomUUID())

function status(settings: LocalSettings) {
  return {
    nabr: !!settings.nabr,
    tutor: !!settings.openai,
    privacy: !!settings.nabr && settings.privacy,
  }
}

function trusted(req: FastifyRequest) {
  const { socket, headers } = req.raw
  return (
    req.raw.url === path &&
    socket.remoteAddress === '127.0.0.1' &&
    socket.localAddress === '127.0.0.1' &&
    socket.localPort === 8788 &&
    headers.host === host &&
    headers['x-riwaq-settings'] === '1' &&
    headers['sec-fetch-site'] === 'same-origin' &&
    (!headers['sec-fetch-dest'] || headers['sec-fetch-dest'] === 'empty') &&
    (headers.origin === origin || (req.method === 'GET' && headers.origin === undefined)) &&
    !Object.keys(headers).some((k) =>
      /^(?:forwarded|via|x-forwarded(?:-.*)?|x-real-ip|x-original-host|x-proxy-user|upgrade|content-encoding)$/i.test(
        k,
      ),
    )
  )
}

/** Only registered by the opt-in Mac launcher, never on the ordinary API or a public host. */
export function registerLocalSettings(
  app: FastifyInstance,
  onChange: Apply,
  store: SettingsStore = vault,
): void {
  let pending = Promise.resolve()
  let queued = 0
  let windowStart = 0
  let count = 0
  app.addHook('onRequest', async (_req, reply) => {
    reply
      .header('X-Frame-Options', 'DENY')
      .header('Cross-Origin-Resource-Policy', 'same-origin')
      .header('Cross-Origin-Opener-Policy', 'same-origin')
      .header(
        'Content-Security-Policy',
        [
          "default-src 'self'",
          "frame-ancestors 'none'",
          "object-src 'none'",
          "base-uri 'none'",
          "form-action 'none'",
          "font-src 'self' data:",
          "img-src 'self' data:",
          "media-src 'self' blob: data:",
          "script-src 'self' blob:",
          "script-src-attr 'none'",
          "worker-src 'self' blob:",
          "style-src 'self' 'unsafe-inline'",
          "connect-src 'self' ws://127.0.0.1:8788",
        ].join('; '),
      )
  })
  app.route({
    method: ['GET', 'POST'],
    url: path,
    exposeHeadRoute: false,
    bodyLimit: 8192,
    onRequest: async (req, reply) => {
      reply.header('Cache-Control', 'no-store').header('Pragma', 'no-cache')
      if (!trusted(req)) return reply.code(403).send({ error: 'origin' })
      if (
        req.method === 'POST' &&
        !/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers['content-type'] ?? '')
      ) {
        return reply.code(415).send({ error: 'invalid-request' })
      }
      const now = Date.now()
      if (now - windowStart > 60000) {
        windowStart = now
        count = 0
      }
      if (++count > 30 || queued >= 4) return reply.code(429).send({ error: 'rate-limit' })
    },
    // The default framework error text may contain excerpts from invalid JSON.
    errorHandler: (_error, _req, reply) => reply.code(400).send({ error: 'invalid-request' }),
    handler: async (req, reply) => {
      const parsed = req.method === 'POST' ? edit.safeParse(req.body) : undefined
      req.body = undefined
      if (parsed && !parsed.success) return reply.code(400).send({ error: 'invalid-request' })
      const data = parsed?.data
      if (
        data &&
        ((data.nabr && data.privacy !== true) ||
          (data.clear && (data.nabr || data.openai || data.privacy)))
      ) {
        return reply.code(400).send({ error: 'invalid-request' })
      }
      // Serialize read/modify/write so a second tab cannot silently erase a key.
      if (queued >= 4) return reply.code(429).send({ error: 'rate-limit' })
      queued++
      const next = pending.then(async () => {
        if (data?.clear) {
          await store.clear()
          await onChange({ privacy: false })
          return status({ privacy: false })
        }
        const current = await store.read()
        if (!data || (!data.nabr && !data.openai && data.privacy === undefined)) return status(current)
        const nabr = data.nabr || current.nabr
        const openai = data.openai || current.openai
        const updated: LocalSettings = {
          ...(nabr ? { nabr } : {}),
          ...(openai ? { openai } : {}),
          privacy: nabr ? (data.privacy ?? current.privacy) : false,
        }
        if (nabr || openai) await store.write(updated)
        await onChange(updated)
        return status(updated)
      })
      pending = next.then(
        () => {},
        () => {},
      )
      try {
        return await next
      } catch {
        return reply.code(503).send({ error: 'unavailable' })
      } finally {
        queued--
      }
    },
  })
}
