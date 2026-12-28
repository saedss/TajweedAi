import { config } from 'dotenv'
import { buildApp } from './app.ts'
import { createNabr } from './providers/nabr.ts'
import { TutorService } from './providers/live.ts'
import { PostgresStore } from './store.ts'

config({ quiet: true })
const env = process.env
const apiKey = env.NABR_API_KEY?.trim()
const tutorKey = env.OPENAI_API_KEY?.trim()
const privacyConfirmed = env.NABR_PRIVACY_CONFIRMED === 'true'
const port = Number(env.PORT || 8787)

try {
  const app = await buildApp({
    origin: env.PUBLIC_ORIGIN || undefined,
    store: env.DATABASE_URL ? new PostgresStore(env.DATABASE_URL) : undefined,
    assessment: apiKey
      ? (session, handlers) => createNabr(session, { ...handlers, apiKey, privacyConfirmed })
      : undefined,
    privacyConfirmed,
    tutor: tutorKey
      ? new TutorService({ apiKey: tutorKey, model: env.OPENAI_LIVE_MODEL || undefined })
      : undefined,
  })
  const address = await app.listen({ host: '127.0.0.1', port })
  console.log('Recitation API listening on ' + address)
  for (const signal of ['SIGTERM', 'SIGINT']) {
    process.once(signal, () => {
      void app.close()
    })
  }
} catch {
  console.error('API startup failed. Check PORT, PUBLIC_ORIGIN, configuration and port availability.')
  process.exitCode = 1
}
