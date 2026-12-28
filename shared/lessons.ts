import catalog from '../content/lessons.json'
import references from '../content/references.json'
import { getWords } from './content.ts'

export type RuleId = 'madd-lazim' | 'madd-arid' | 'ghunnah'
export type LessonText = Record<'en' | 'ar' | 'ar-EG', string>
export type ReviewStatus = 'draft' | 'source-checked' | 'teacher-approved'

export interface Lesson {
  id: RuleId
  revision: number
  reading: string
  path: string
  surah: number
  ayah: number
  word: number
  site: 'first-alif' | 'final-ya' | 'doubled-nun'
  context: 'stop-only' | 'stop-or-join'
  alternatives: (string | number)[]
  retry: { firstWord: number; lastWord: number }
  sources: string[]
  title: LessonText
  tip: LessonText
  why: LessonText
  status: ReviewStatus
  referenceClipId: string | null
}

export interface Reference {
  id: string
  url: string
  reciter: string
  reading: string
  path: string
  source: string
  rights: string
  surah: number
  ayah: number
  startMs: number
  endMs: number
  sha256: string
}

export function getReference(surah: number, ayah: number): Reference | undefined {
  return (references as Reference[]).find(
    (r) =>
      r.surah === surah &&
      r.ayah === ayah &&
      r.reading === catalog.reading &&
      r.path === catalog.path &&
      r.url === '/references/' + r.sha256 + '.wav' &&
      /^[a-f0-9]{64}$/.test(r.sha256),
  )
}

export const lessonVersion = catalog.version
export const lessons: Lesson[] = catalog.items.map((item) => ({
  ...item,
  reading: catalog.reading,
  path: catalog.path,
  referenceClipId: getReference(item.surah, item.ayah)?.id ?? null,
})) as Lesson[]

export function getLesson(surah: number): Lesson | undefined {
  return lessons.find((lesson) => lesson.surah === surah)
}

export function retryPhrase(lesson: Lesson): string {
  return getWords(lesson.surah, lesson.ayah)
    .slice(lesson.retry.firstWord - 1, lesson.retry.lastWord)
    .join(' ')
}

/**
 * Compare an explicit, pace-relative annotation against its own target.
 * Never derive counts from duration, provider character offsets or a transcript.
 * This checks a labeled alternative only and cannot authorize an interruption.
 */
export function checkAlternative(
  ruleId: string,
  observed: {
    surah: number
    ayah: number
    word: number
    site?: string
    pause: 'stop' | 'joined' | 'unknown'
    value?: number | string
  },
): 'allowed' | 'review' | 'unknown' {
  const lesson = lessons.find(
    (l) =>
      l.id === ruleId &&
      l.surah === observed.surah &&
      l.ayah === observed.ayah &&
      l.word === observed.word &&
      l.site === observed.site,
  )
  if (!lesson || observed.value == null || (lesson.context === 'stop-only' && observed.pause !== 'stop'))
    return 'unknown'
  if (ruleId === 'ghunnah') {
    if (observed.value === 'absent-ghunnah') return 'review'
    if (observed.value !== 'full-ghunnah') return 'unknown'
  } else if (
    typeof observed.value !== 'number' ||
    !Number.isInteger(observed.value) ||
    observed.value <= 0
  ) {
    return 'unknown'
  }
  return lesson.alternatives.includes(observed.value) ? 'allowed' : 'review'
}
