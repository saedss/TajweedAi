import { z } from 'zod'
import { assessmentEventSchema } from '../shared/events.ts'

const coordinate = z.int().positive().max(286)
const attemptId = z.uuid()
export const sessionParams = z.strictObject({ id: z.uuid() })
export const streamParams = sessionParams.extend({ attemptId })
export const startSchema = z.strictObject({
  surah: z.int().positive().max(114),
  from: coordinate,
  to: coordinate,
  mode: z.enum(['ayah', 'live', 'exam', 'learn']),
  language: z.enum(['en', 'ar', 'ar-EG']),
  consent: z.literal(true).describe('Explicit permission to stream this session to Nabr via the API'),
})
const target = z.strictObject({ attemptId })
const peeks = z.int().nonnegative().max(10000)
export const finishSchema = target.extend({ peeks: peeks.optional() })
export const retrySchema = target.extend({ ayah: coordinate })
export const disputeSchema = z.strictObject({
  seq: z.int().nonnegative(),
  action: z.enum(['flag', 'dismiss']),
})
export const tutorSchema = target.extend({
  sdp: z.string().min(1).max(64000),
  consent: z
    .literal(true)
    .describe('Separate permission to share a coaching question with OpenAI over WebRTC'),
})
export const attemptSchema = z.strictObject({
  id: attemptId,
  previousId: attemptId.nullable(),
  from: coordinate,
  startedAt: z.iso.datetime(),
  durationMs: z.int().nonnegative(),
  status: z.enum(['new', 'streaming', 'interrupted', 'ended']),
})
export const reportSchema = startSchema.extend({
  id: z.uuid(),
  attemptId,
  peeks,
  lastSeq: z.int().nonnegative(),
  startedAt: z.iso.datetime(),
  finishedAt: z.iso.datetime().nullable(),
  durationMs: z.int().nonnegative(),
  attempts: z.array(attemptSchema),
  events: z.array(assessmentEventSchema),
  disputes: z.array(disputeSchema),
})
export type Report = z.infer<typeof reportSchema>

export const capabilitiesSchema = z.strictObject({
  connected: z.boolean(),
  tutor: z.boolean(),
  reasons: z.array(z.string()),
  rules: z.array(z.string()).describe('Tentative provider categories. Review only.'),
  interruptible: z.array(z.string()).describe('Validated live interruption categories'),
})
export const passageSchema = z.strictObject({
  id: z.int(),
  ar: z.string(),
  en: z.string(),
  ayahs: z.array(z.string()),
  basmalah: z.string().optional(),
  tanzilNotice: z.string(),
})
export const tutorAnswerSchema = z.strictObject({ sdp: z.string() })
export const tutorStatusSchema = z.strictObject({
  active: z.boolean(),
  action: z.enum(['retry', 'reference']).optional(),
})
export const errorSchema = z.strictObject({ error: z.string() })

const seq = z.int().positive().max(0xffffffff)
export const controlSchema = z.union([
  z.strictObject({ type: z.literal('boundary'), seq, ayah: coordinate }),
  z.strictObject({ type: z.enum(['pause', 'resume', 'cancel']), seq }),
])
export const serverFrameSchema = z.union([
  z.strictObject({ type: z.literal('ready'), attemptId }),
  z.strictObject({ type: z.literal('event'), event: assessmentEventSchema }),
  z.strictObject({ type: z.literal('ended'), attemptId }),
  z.strictObject({ type: z.literal('lost'), reason: z.string() }),
])
