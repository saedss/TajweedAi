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
  arabicCues: z
    .literal(true)
    .optional()
    .describe('Opt in to experimental immediate formal Arabic voice prompts during this live session'),
  fastCues: z
    .literal(true)
    .optional()
    .describe(
      'With arabicCues in live mode, opt in to a billable silent WebRTC connection during each attempt',
    ),
  consent: z.literal(true).describe('Explicit permission to stream this session to Nabr via the API'),
})
const target = z.strictObject({ attemptId })
const peeks = z.int().nonnegative().max(10000)
const findingSeq = z
  .int()
  .positive()
  .optional()
  .describe('Select a tentative Nabr review for a separately consented conversation')
export const parkSchema = target.extend({ findingSeq })
export const finishSchema = target.extend({ peeks: peeks.optional() })
export const retrySchema = target.extend({ ayah: coordinate })
export const disputeSchema = z.strictObject({
  seq: z.int().nonnegative(),
  action: z.enum(['flag', 'dismiss']),
})
export const tutorSchema = target.extend({
  findingSeq,
  cueSeq: z
    .int()
    .positive()
    .optional()
    .describe(
      'With prior Arabic review consent, speak this pending Nabr event once instead of starting Q&A',
    ),
  sdp: z.string().min(1).max(64000),
  consent: z
    .literal(true)
    .describe('Permission for an OpenAI voice session for a question or a preauthorized one-way prompt'),
})
export const prepareTutorSchema = tutorSchema.omit({ cueSeq: true, findingSeq: true })
export const speakTutorSchema = target.extend({ cueSeq: z.int().positive() })
export const attemptSchema = z.strictObject({
  id: attemptId,
  previousId: attemptId.nullable(),
  cueSeq: z.int().positive().optional(),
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
  localSettings: z.literal(true).optional(),
  arabicCues: z.literal(true).optional(),
  fastCues: z.literal(true).optional(),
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
  z.strictObject({
    type: z.literal('event'),
    event: assessmentEventSchema,
    reportedAtMs: z.int().nonnegative().optional(),
  }),
  z.strictObject({ type: z.literal('ended'), attemptId }),
  z.strictObject({ type: z.literal('lost'), reason: z.string() }),
])
