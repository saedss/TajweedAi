import { config } from 'dotenv'
import { buildApp } from './app.ts'
import { readCoachVoice, type CoachVoice } from './coach-voice.ts'
import { createNabr } from './providers/nabr.ts'
import { TutorService } from './providers/live.ts'
import { PostgresStore } from './store.ts'
import { readLocalSettings, type LocalSettings } from './local-settings.ts'
import type { AssessmentFactory } from './stream.ts'

const local = process.env.RIWAQ_MAC_LOCAL === '1'
if (!local) config({ quiet: true })
const env = process.env
const port = Number(env.PORT || 8787)
function providers({ nabr, openai, privacy }: LocalSettings, coachVoice?: CoachVoice) {
  const assessment: AssessmentFactory | undefined = nabr
    ? (session, handlers) =>
        createNabr(session, { ...handlers, apiKey: nabr, privacyConfirmed: privacy })
    : undefined
  return {
    assessment,
    privacyConfirmed: privacy,
    tutor: openai
      ? new TutorService({ apiKey: openai, model: env.OPENAI_LIVE_MODEL || undefined, coachVoice })
      : undefined,
  }
}

try {
  if (
    local &&
    (port !== 8788 || env.PUBLIC_ORIGIN !== 'http://127.0.0.1:8788' || process.platform !== 'darwin')
  )
    throw Error()
  const coachVoice = local ? await readCoachVoice() : undefined
  const configure = (settings: LocalSettings) => providers(settings, coachVoice)
  const settings = local
    ? await readLocalSettings()
    : {
        nabr: env.NABR_API_KEY?.trim(),
        openai: env.OPENAI_API_KEY?.trim(),
        privacy: env.NABR_PRIVACY_CONFIRMED === 'true',
      }
  const app = await buildApp({
    origin: env.PUBLIC_ORIGIN || undefined,
    store: env.DATABASE_URL ? new PostgresStore(env.DATABASE_URL) : undefined,
    ...configure(settings),
    configureLocal: local ? configure : undefined,
    experimentalCues: local,
  })
  const address = await app.listen({ host: '127.0.0.1', port })
  console.log('Recitation API listening on ' + address)
  for (const signal of ['SIGTERM', 'SIGINT']) {
    process.once(signal, () => {
      void app.close()
    })
  }
} catch {
  console.error(
    local
      ? 'Local startup failed. Check Keychain access, voice configuration, the database and port 8788.'
      : 'API startup failed. Check PORT, PUBLIC_ORIGIN, configuration and port availability.',
  )
  process.exitCode = 1
}
