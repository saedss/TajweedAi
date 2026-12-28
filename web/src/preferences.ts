import { surahs } from '../../shared/content.ts'
import type { Session } from '../../shared/events.ts'
import { z } from 'zod'

export const brand = { ar: 'رِوَاق', en: 'Riwaq' }
export const modes = ['ayah', 'live', 'exam', 'learn'] as const
export type Mode = Session['mode']
export type Lang = Session['language']
const passage = z.object({
  surah: z.number().int(),
  from: z.number().int().min(1),
  to: z.number().int().min(1),
  mode: z.enum(modes),
})
const preferences = passage.extend({
  rule: z.enum(['madd-lazim', 'madd-arid', 'ghunnah']).optional(),
  lang: z.enum(['ar', 'en']),
  coach: z.enum(['ar', 'ar-EG', 'en']),
  paper: z.boolean(),
  hidden: z.boolean(),
  size: z.number().int().min(-2).max(5),
})
export type Settings = z.infer<typeof preferences>
export const initial: Settings = {
  surah: 1,
  from: 1,
  to: 7,
  mode: 'ayah',
  lang: 'ar',
  coach: 'ar',
  paper: false,
  hidden: false,
  size: 0,
}
export function read<T>(key: string, schema: z.ZodType<T>, fallback: T) {
  try {
    return schema.parse(JSON.parse(localStorage.getItem('riwaq.1.' + key) || 'null'))
  } catch {
    return fallback
  }
}
export function write(key: string, data: unknown) {
  try {
    localStorage.setItem('riwaq.1.' + key, JSON.stringify(data))
    return true
  } catch {
    return false
  }
}
export function getSettings() {
  const s = read('preferences', preferences, initial)
  return surahs.some(
    (v) =>
      s.surah === v.id &&
      s.to <= v.ayahs.length &&
      s.from <= s.to &&
      (s.mode !== 'learn' || [1, 108].includes(v.id)),
  )
    ? s
    : initial
}
export const takeSchema = z.object({
  id: z.string(),
  parent: z.string().optional(),
  ayah: z.number(),
  ms: z.number(),
  through: z.number(),
})
export type Take = z.infer<typeof takeSchema>
export const recordSchema = passage.extend({
  id: z.string(),
  date: z.number(),
  takes: z.array(takeSchema),
  peeks: z.number(),
  parent: z.string().optional(),
})
export type Practice = z.infer<typeof recordSchema>
export const marks = z.array(
  z.object({ surah: z.number(), ayah: z.number(), id: z.string(), parent: z.string().optional() }),
)
export type Mark = z.infer<typeof marks>[number]
export const historySchema = z.array(recordSchema)
export const getSurah = (id: number) => surahs.find((s) => s.id === id) ?? surahs[0]
export const formatTime = (ms: number) =>
  [Math.floor(ms / 60000), Math.floor(ms / 1000) % 60].map((n) => String(n).padStart(2, '0')).join(':')
export const digits = (n: number, ar = true) =>
  ar ? String(n).replace(/[0-9]/g, (c) => '٠١٢٣٤٥٦٧٨٩'[+c]) : String(n)
export const modeLabels = {
  ayah: ['آية بآية', 'Ayah practice'],
  live: ['التصحيح المباشر', 'Live coach'],
  exam: ['اختبار', 'Exam'],
  learn: ['تعلّم', 'Learn'],
}
export const modeInfo = {
  ayah: [
    'حدّد نهاية كل آية للاستماع إلى محاولتك ومراجعتها.',
    'Mark each ayah boundary to listen back and review.',
  ],
  live: [
    'اقرأ وتوقّف قليلًا عند نهاية كل آية. الإرشاد الصوتي التجريبي اختياري عند توفّره.',
    'Pause briefly at each ayah ending. Experimental voice tips are optional when available.',
  ],
  exam: [
    'لا تلميحات حتى الإنهاء. تُسجّل كل نظرة إلى النص المخفي.',
    'No hints until Finish. Each peek at hidden text is logged.',
  ],
  learn: ['تدرّب على حكم واحد وقارن تسجيلاتك.', 'Practice one rule and compare your attempts.'],
}
export type Translate = (ar: string, en: string) => string
