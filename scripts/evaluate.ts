import { readFile, realpath } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { z } from 'zod'
import { lessons, lessonVersion } from '../shared/lessons.ts'
import { readClip, wavInfo } from './import-reference.ts'

const tag = z.string().regex(/^[A-Za-z0-9_-][A-Za-z0-9_.-]{0,63}$/)
const split = z.enum(['calibration', 'evaluation'])
const positive = z.int().positive()
const teacher = z.strictObject({
  reviewer: tag,
  label: z.enum(['issue', 'clear', 'uncertain']),
})
const target = z.strictObject({
  rule: tag,
  site: tag,
  surah: positive,
  ayah: positive,
  word: positive,
  context: z.enum(['stop', 'joined']),
  acceptable: z.array(z.union([tag, positive])),
  completedMs: positive,
  teachers: z.array(teacher).min(1),
  result: z.union([
    z.strictObject({ decision: z.enum(['silent', 'abstain']) }),
    z.strictObject({
      decision: z.literal('interrupt'),
      feedbackMs: z.array(z.int().nonnegative()).min(1),
    }),
  ]),
})
const recording = z.strictObject({
  id: tag,
  speaker: tag,
  split,
  consentRecord: tag,
  pairId: tag.optional(),
  file: z.string().regex(/^[A-Za-z0-9_-]{1,80}\.wav$/),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  durationMs: positive,
  voice: tag,
  accent: tag,
  speed: tag,
  microphone: tag,
  targets: z.array(target).min(1),
})
const manifest = z.strictObject({
  version: z.literal(1),
  consentVerified: z.literal(true),
  qualifiedTeachersVerified: z.literal(true),
  lessonVersion: z.literal(lessonVersion),
  provider: z.literal('nabr'),
  providerVersion: tag,
  configuration: tag,
  recordings: z.array(recording).min(1),
})
type RecordRow = z.infer<typeof recording>
type Target = z.infer<typeof target>
const labels = (t: Target) => new Set(t.teachers.map((y) => y.label))
const consensus = (t: Target) => (labels(t).size === 1 ? t.teachers[0].label : 'uncertain')
const key = (t: Target) => [t.surah, t.ayah, t.word, t.site, t.rule, t.context].join(':')

function validateTargets(r: RecordRow) {
  const rules = new Set<string>()
  for (const t of r.targets) {
    if (rules.has(t.rule)) throw Error('Use one target per rule per recording')
    rules.add(t.rule)
    const lesson = lessons.find(
      (l) =>
        l.id === t.rule &&
        l.site === t.site &&
        l.surah === t.surah &&
        l.ayah === t.ayah &&
        l.word === t.word,
    )
    if (!lesson || t.completedMs > r.durationMs) throw Error('Target outside recording or lesson')
    const applicable = lesson.context !== 'stop-only' || t.context === 'stop'
    const expected = applicable ? lesson.alternatives : []
    if (
      JSON.stringify(t.acceptable) !== JSON.stringify(expected) ||
      (!applicable && t.teachers.some((x) => x.label === 'issue'))
    )
      throw Error('Check expected alternatives or stop context')
    if (new Set(t.teachers.map((x) => x.reviewer)).size !== t.teachers.length)
      throw Error('Reviewer duplicated')
  }
}

function validatePair(rows: RecordRow[]) {
  const [first, second] = rows
  if (
    rows.length !== 2 ||
    first.speaker !== second.speaker ||
    first.microphone !== second.microphone ||
    first.speed !== second.speed ||
    first.targets.length !== second.targets.length
  )
    throw Error('Pair requires two matched readings')
  let changes = 0
  for (const t of first.targets) {
    const other = second.targets.find((x) => key(x) === key(t))
    if (!other) throw Error('Pair location or context mismatch')
    if (consensus(t) !== consensus(other)) changes++
  }
  if (changes !== 1) throw Error('Expected one targeted change in a pair')
}

export function validateStudy(input: unknown) {
  const study = manifest.parse(input)
  const hashes = new Set<string>()
  const ids = new Set<string>()
  const speakers = new Map<string, string>()
  const pairs = new Map<string, RecordRow[]>()
  for (const r of study.recordings) {
    if (hashes.has(r.sha256) || ids.has(r.id)) throw Error('Duplicate audio or recording ID')
    hashes.add(r.sha256)
    ids.add(r.id)
    if (speakers.has(r.speaker) && speakers.get(r.speaker) !== r.split)
      throw Error('Speaker overlaps calibration and evaluation')
    speakers.set(r.speaker, r.split)
    validateTargets(r)
    if (r.pairId) pairs.set(r.pairId, [...(pairs.get(r.pairId) ?? []), r])
  }
  for (const pair of pairs.values()) validatePair(pair)
  return study
}

function proportion(hits: number, n: number) {
  if (!n) return { estimate: null, wilson95: null }
  const p = hits / n
  const z = 1.959963984540054
  const d = 1 + (z * z) / n
  const center = (p + (z * z) / (2 * n)) / d
  const half = (z * Math.sqrt((p * (1 - p) + (z * z) / (4 * n)) / n)) / d
  return { estimate: p, wilson95: [Math.max(0, center - half), Math.min(1, center + half)] }
}

function byRule(rows: RecordRow[], rule: string) {
  const relevant = rows.filter((r) => r.targets.some((t) => t.rule === rule))
  let scoredMs = 0,
    hits = 0,
    missed = 0,
    correctSilences = 0,
    falseAlerts = 0
  let uncertain = 0,
    disputed = 0,
    abstentions = 0,
    unresolvedAlerts = 0,
    earlyAlerts = 0
  const delays: number[] = []
  for (const row of relevant) {
    const t = row.targets.find((t) => t.rule === rule)!
    const truth = consensus(t)
    const alerts = t.result.decision === 'interrupt' ? t.result.feedbackMs.toSorted((a, b) => a - b) : []
    if (t.result.decision === 'abstain') abstentions++
    if (labels(t).size > 1) disputed++
    if (truth === 'uncertain') {
      uncertain++
      unresolvedAlerts += alerts.length
      continue
    }
    scoredMs += row.durationMs
    earlyAlerts += alerts.filter((at) => at < t.completedMs).length
    const first = alerts.find((at) => at >= t.completedMs)
    if (truth === 'issue' && first !== undefined) {
      hits++
      delays.push(first - t.completedMs)
      falseAlerts += alerts.length - 1
    } else {
      if (truth === 'issue') missed++
      if (truth === 'clear' && !alerts.length) correctSilences++
      falseAlerts += alerts.length
    }
  }
  delays.sort((a, b) => a - b)
  const percentile = (q: number) => delays[Math.ceil(delays.length * q) - 1] ?? null
  const distinct = (field: 'speaker' | 'speed' | 'voice' | 'accent' | 'microphone') =>
    new Set(relevant.map((r) => r[field])).size
  return {
    rule,
    targets: relevant.length,
    scoredMs,
    hits,
    missed,
    correctSilences,
    falseAlerts,
    earlyAlerts,
    uncertain,
    disputed,
    abstentions,
    unresolvedAlerts,
    speakers: distinct('speaker'),
    voices: distinct('voice'),
    accents: distinct('accent'),
    speeds: distinct('speed'),
    microphones: distinct('microphone'),
    precision: proportion(hits, hits + falseAlerts),
    recall: proportion(hits, hits + missed),
    falseInterruptionsPerTenMinutes: scoredMs ? (falseAlerts * 600000) / scoredMs : null,
    completedSoundToFeedbackMs: { n: delays.length, p50: percentile(0.5), p95: percentile(0.95) },
  }
}

/** Arithmetic is separated from disk access for deterministic metric tests. */
export function aggregate(study: ReturnType<typeof validateStudy>, partition: z.infer<typeof split>) {
  const { recordings, ...settings } = study
  const rows = recordings.filter((row) => row.split === partition)
  if (!rows.length) throw Error('Requested partition is empty')
  return {
    ...settings,
    partition,
    recordings: rows.length,
    pairs: new Set(rows.map((r) => r.pairId).filter(Boolean)).size,
    rules: lessons.map((l) => byRule(rows, l.id)),
  }
}

export async function evaluate(path: string, partition = 'evaluation') {
  const file = await realpath(path)
  const study = validateStudy(JSON.parse(await readFile(file, 'utf8')))
  for (const r of study.recordings) {
    const audio = await realpath(join(dirname(file), r.file))
    if (dirname(audio) !== dirname(file)) throw Error('Keep clips inside the manifest directory')
    const clip = wavInfo(await readClip(audio))
    if (clip.durationMs !== r.durationMs || clip.sha256 !== r.sha256)
      throw Error('Reviewed audio or duration differs from the manifest')
  }
  return aggregate(study, split.parse(partition))
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [, , file, partition] = process.argv
  if (!file) throw Error('Usage: tsx scripts/evaluate.ts manifest.json [evaluation|calibration]')
  try {
    console.log(JSON.stringify(await evaluate(file, partition), null, 2))
  } catch (error) {
    // Never echo raw metadata, local paths or voice identifiers in a CI report.
    console.error(
      error instanceof z.ZodError
        ? error.issues.map((issue) => issue.path.join('.'))
        : error instanceof Error && !('code' in error) && !(error instanceof SyntaxError)
          ? error.message
          : 'Check private manifest and WAV files',
    )
    process.exitCode = 1
  }
}
