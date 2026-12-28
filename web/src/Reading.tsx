import { useEffect, type CSSProperties } from 'react'
import { Bookmark, Eye, EyeOff } from 'lucide-react'
import { getWords, splitForTypesetting } from '../../shared/content.ts'
import { digits, getSurah, type Settings, type Translate } from './preferences.ts'
import type { Location } from '../../shared/events.ts'
import { Frame, Ornament, Rosette } from './Ornaments.tsx'

export function Reading({
  s,
  t,
  current,
  onAyah,
  onMark,
  marked,
  hidden,
  peek,
  focus,
  scrollToFocus = true,
  track,
  exam,
  solo = false,
}: {
  s: Settings
  t: Translate
  current: number
  onAyah: (ayah: number) => void
  onMark?: () => void
  marked: boolean
  hidden: boolean
  peek: () => void
  focus?: Location
  scrollToFocus?: boolean
  track?: Location
  exam: boolean
  solo?: boolean
}) {
  const book = getSurah(s.surah)
  const range = book.ayahs.map((_, i) => i + 1).filter((a) => a >= s.from && a <= s.to)
  const lines: number[][] = []
  for (const n of range) {
    if (s.surah === 1 && (n === 3 || n === 5) && n > s.from) lines.at(-1)!.push(n)
    else lines.push([n])
  }
  useEffect(() => {
    if (scrollToFocus && !hidden && focus)
      document.getElementById(solo ? 'example-word' : 'focus-word')?.scrollIntoView({ block: 'nearest' })
  }, [focus?.surah, focus?.ayah, focus?.word, hidden, scrollToFocus])
  return (
    <section
      className={'reader' + (solo ? ' solo' : '')}
      aria-label={t('المصحف', 'Quran')}
      style={{ '--step': s.size } as CSSProperties}
    >
      {!solo && (
        <nav className="navigator" aria-label={t('انتقال إلى آية', 'Jump to ayah')}>
          <small>{t('الآيات', 'Ayahs')}</small>
          {range.map((n) => (
            <button
              key={n}
              aria-label={t('الآية ', 'Ayah ') + n}
              aria-current={n === current ? 'step' : undefined}
              onClick={() => onAyah(n)}
            >
              <span>{digits(n, s.lang === 'ar')}</span>
            </button>
          ))}
        </nav>
      )}
      <article className="page">
        <Frame />
        <div className="surah-heading">
          <Ornament />
          <h1 dir="rtl" lang="ar">
            سورة {book.ar}
          </h1>
          <Ornament />
        </div>
        {onMark && (
          <button
            className={'mark icon' + (marked ? ' active' : '')}
            aria-pressed={marked}
            title={
              marked
                ? t('أزل من المراجعة', 'Remove bookmark')
                : t('احفظ الآية للمراجعة', 'Bookmark this ayah')
            }
            onClick={onMark}
          >
            <Bookmark size={20} fill={marked ? 'currentColor' : 'none'} />
          </button>
        )}
        {hidden ? (
          <div className="hidden-text">
            <EyeOff size={32} />
            {t('النص مخفي', 'Text hidden')}
            <button className="outline" onClick={peek}>
              <Eye size={18} />
              {exam ? t('نظرة على النص', 'Peek at text') : t('إظهار النص', 'Show text')}
            </button>
          </div>
        ) : (
          <div className="verses" dir="rtl" lang="ar">
            {book.basmalah && s.from === 1 && <div className="preface">{book.basmalah}</div>}
            {lines.map((line) => (
              <div className="verse-line" key={line[0]}>
                {line.map((n) => (
                  <span
                    key={n}
                    className={'ayah' + (current === n ? ' current' : '')}
                    id={(solo ? 'example-ayah-' : 'ayah-') + n}
                  >
                    {getWords(s.surah, n).map((word, i, all) => {
                      const match = (target?: Location) =>
                        target?.ayah === n && target.word === i + 1 && target.surah === s.surah
                      const [first, rest] = splitForTypesetting(s.surah, n, i + 1, word)
                      return (
                        <span key={i} className={i === all.length - 1 ? 'end' : ''}>
                          {i > 0 && ' '}
                          <span
                            className={match(focus) ? 'focus-word' : match(track) ? 'tracked' : ''}
                            id={match(focus) ? (solo ? 'example-word' : 'focus-word') : undefined}
                          >
                            {first}
                            {rest && <span style={{ marginInlineStart: '0.1em' }}>{rest}</span>}
                          </span>
                          {i === all.length - 1 && <Rosette n={n} />}
                        </span>
                      )
                    })}
                  </span>
                ))}
              </div>
            ))}
          </div>
        )}
      </article>
    </section>
  )
}
