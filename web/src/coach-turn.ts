// The Mac pilot runs the API and UI on the same clock. Keep only elapsed
// times in the studio. Never include a prompt or an identifier in User Timing.
export type Stage = 'pause' | 'request' | 'audio' | 'playback'

export function receipt(reportedAtMs?: number) {
  const now = performance.now()
  const age = reportedAtMs === undefined ? 0 : Date.now() - reportedAtMs
  return now - (Number.isFinite(age) && age > 0 && age <= now ? age : 0)
}

export class CoachTiming {
  cancelled = false
  readonly elapsed: Partial<Record<Stage, number>> = {}
  constructor(
    private readonly start: number,
    readonly ayah: number,
    readonly word: number,
    readonly ready: boolean,
  ) {}
  cancel() {
    if (this.elapsed.playback === undefined) this.cancelled = true
  }
  mark(stage: Stage, outputDelayMs = 0) {
    if (this.cancelled || this.elapsed[stage] !== undefined) return
    const end = performance.now() + outputDelayMs
    this.elapsed[stage] = Math.max(0, end - this.start)
    const name = 'riwaq:live-finding-to-' + stage
    performance.clearMeasures(name)
    performance.measure(name, { start: this.start, end })
  }
}

// Local-only onset detector for an already open echo-cancelled mic. No audio
// leaves this function. Require a quiet gap before accepting a fresh onset,
// so continuous recitation, a click or the stop signal can't dismiss a cue.
export class RepeatDetector {
  private quiet = 0
  private loud = 0
  private armed = false
  private floor = 0
  private started = 0
  private blocks = 0
  get refreshMeter() {
    return this.blocks % 5 === 0
  }

  observe(power: number, playing: boolean) {
    this.blocks++
    if (!playing || this.started++ < 4) {
      if (power < 0.2) {
        this.floor = this.floor * 0.9 + power * 0.1
        this.quiet++
      } else this.quiet = 0
      this.armed = this.quiet >= 4
      return false
    }
    if (power < Math.max(0.2, this.floor + 0.09)) {
      if (++this.quiet >= 4) this.armed = true
      this.loud = 0
    } else {
      this.quiet = 0
      if (power > Math.max(0.32, this.floor + 0.22) && this.armed) this.loud++
      else this.loud = 0
    }
    return this.loud >= 5
  }
}
