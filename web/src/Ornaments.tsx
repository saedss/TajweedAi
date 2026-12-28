import { digits } from './preferences.ts'
const petals = Array.from({ length: 8 }, (_, i) => i * 45)
export function Rosette({ n }: { n: number }) {
  return (
    <span className="rosette">
      <svg aria-hidden="true" viewBox="-22 -22 44 44" fill="none" stroke="currentColor">
        {petals.map((a) => (
          <g key={a} transform={'rotate(' + a + ')'}>
            <path d="M -6 -15 Q -1 -16 0 -21 Q 1 -16 6 -15" strokeWidth="1.2" />
            <circle cy="-16.7" r=".9" fill="currentColor" stroke="none" />
          </g>
        ))}
        <circle r="14.7" strokeWidth="1.05" />
        <circle r="12.8" strokeWidth=".6" />
      </svg>
      <b>{digits(n)}</b>
    </span>
  )
}

function Corner() {
  return (
    <svg aria-hidden="true" viewBox="0 0 88 88" fill="none" stroke="currentColor" strokeWidth=".9">
      <path d="M0 88V0H88 M4 65V28L15 17L17 15L28 4H65 M10 44V29L29 10H44" />
      <path d="M1 51L10 42L4 36L11 29L18 36L10 44L4 38L1 42M51 1L42 10L36 4L29 11L36 18L44 10L38 4L42 1" />
      <path d="M6 6H22V22H6Z M14 2.69L25.31 14L14 25.31L2.69 14Z" />
      <path d="M14 7Q14 14 21 14Q14 14 14 21Q14 14 7 14Q14 14 14 7" fill="currentColor" />
      <path d="M25 22L31 31L22 25ZM1 66L4 60L7 66L4 72Z M66 1L60 4L66 7L72 4Z" fill="currentColor" />
    </svg>
  )
}
export function Ornament() {
  return (
    <span className="ornament" aria-hidden="true">
      <svg viewBox="0 0 132 34" stroke="currentColor" fill="none" strokeWidth=".95">
        <path d="M1 17H82L93 11L102 17L93 23L82 17 M35 17L62 14L74 17L62 20Z" />
        <path d="M126 17C114 17 109 7 117 6S125 14 113 17Q106 19 100 13Q89 4 81 12C77 5 90 4 95 9L109 22C117 32 124 26 117 20L111 17" />
        <path
          d="M99 17C105 17 106 12 109 5Q113 17 119 17Q113 17 109 29Q105 17 99 17Z"
          fill="currentColor"
        />
        <path d="M70 17L76 13L82 17L76 21Z M124 17L128 14L132 17L128 20Z" fill="currentColor" />
        <circle cx="93" cy="17" r="1.55" fill="currentColor" />
      </svg>
    </span>
  )
}
export function Frame() {
  return (
    <div aria-hidden="true" className="frame">
      <Corner />
      <Corner />
      <Corner />
      <Corner />
      <svg className="seal" viewBox="-62 -12 124 24" fill="none" stroke="currentColor">
        <path d="M-62 0H-30L-24 -3L-18 0H-10L0 -10L10 0H18L24 3L30 0H62 M-30 0L-24 3L-18 0 M-10 0L0 10L10 0 M18 0L24 -3L30 0M-7 -7H7V7H-7Z" />
        <path fill="currentColor" d="M-4 0L0 -4L4 0L0 4Z" />
      </svg>
    </div>
  )
}
export function Wave({ energy = 0 }: { energy?: number }) {
  return (
    <svg
      className="wave"
      aria-hidden="true"
      viewBox="0 0 200 65"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeWidth="2.1"
    >
      {Array.from({ length: 42 }, (_, n) => {
        const envelope = Math.pow(Math.sin((n / 42) * Math.PI), 1.4)
        const y =
          1 +
          (13 + energy * 16) *
            envelope *
            (0.14 + 0.86 * Math.sin(n * 0.94) ** 2) *
            (0.62 + 0.38 * Math.sin(n * 0.39))
        return (
          <path
            key={n}
            d={'M' + (n * 4.75 + 2) + ' ' + (32.5 - y) + 'v' + 2 * y}
            opacity={0.2 + envelope * 0.8}
          />
        )
      })}
    </svg>
  )
}
