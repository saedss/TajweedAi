import { z } from 'zod'

export type Session = {
  id: string
  attemptId: string
  mode: 'ayah' | 'live' | 'exam' | 'learn'
  language: 'ar' | 'ar-EG' | 'en'
  surah: number
  from: number
  to: number
}

const positive = z.int().positive()
const ms = z.int().nonnegative()
const id = z.string().min(1).max(128)
const code = z.string().regex(/^[a-zA-Z0-9_.-]{1,64}$/)
const location = z.strictObject({
  surah: positive.max(114),
  ayah: positive.max(286),
  word: positive.max(255),
})

// 1-based Uthmani word IDs. Phonemes are indexes in a provider's own sequence.
// The two clocks are arrival time relative to attempt start and optional audio span.
export const assessmentEventSchema = z.strictObject({
  v: z.literal(1),
  sessionId: id,
  attemptId: id,
  seq: positive,
  timeMs: ms,
  provider: z.enum(['nabr', 'example', 'learner']),
  version: code.optional(),
  location,
  phoneme: z.int().nonnegative().max(255).optional(),
  span: z.strictObject({ startMs: ms, endMs: ms }).optional(),
  observation: z.enum([
    'heard',
    'aligned',
    'finding',
    'assessed',
    'unassessed',
    'dismissed',
    'reviewed',
  ]),
  rule: code.optional(),
  pause: z.enum(['unknown', 'joined', 'stop']),
  evidence: z.strictObject({
    code,
    site: z.enum(['first-alif', 'final-ya', 'doubled-nun']).optional(),
    relativeCounts: z.number().positive().optional(),
    quality: z.enum(['clear', 'poor', 'unknown']).optional(),
    pending: z.array(location).max(128).optional(),
  }),
  confidence: z.number().min(0).max(1).optional(),
  decision: z.enum(['track', 'review', 'interrupt', 'defer', 'ignore', 'report']),
  reason: code,
})

export type AssessmentEvent = z.infer<typeof assessmentEventSchema>
export type Location = AssessmentEvent['location']
