import source from '../content/tanzil.json'

export const tanzilNotice = source.notice
export const edition = source.edition
export const sourceUrl = source.source

export interface Surah {
  id: number
  ar: string
  en: string
  ayahs: string[]
  /** Unnumbered preface only. In Al-Fatihah the basmalah itself is 1:1. */
  basmalah?: string
}

const names: [number, string, string, number][] = [
  [1, 'الفاتحة', 'Al-Fatihah', 7],
  [108, 'الكوثر', 'Al-Kawthar', 3],
  [112, 'الإخلاص', 'Al-Ikhlas', 4],
  [113, 'الفلق', 'Al-Falaq', 5],
  [114, 'الناس', 'An-Nas', 6],
]

const basmalah = source.rows[0].split('|')[2]
export const surahs: Surah[] = names.map(([id, ar, en, count]) => {
  const rows = source.rows.filter((row) => row.startsWith(id + '|'))
  if (rows.length !== count) throw Error('Incomplete surah')
  const ayahs = rows.map((row, i) => {
    const [, number, text] = row.split('|')
    if (Number(number) !== i + 1 || !text) throw Error('Missing ayah')
    if (i !== 0 || id === 1) return text
    // Split only on the exact source boundary. Never normalize Arabic text or diacritics.
    if (!text.startsWith(basmalah + ' ')) throw Error('Unexpected opening')
    return text.slice(basmalah.length + 1)
  })
  return id === 1 ? { id, ar, en, ayahs } : { id, ar, en, ayahs, basmalah }
})

/** Locations are 1-based. This array contains only the numbered verse's words. */
export function getWords(surah: number, ayah: number): string[] {
  const text = surahs.find((s) => s.id === surah)?.ayahs[ayah - 1]
  return text?.split(' ') ?? []
}

/**
 * Amiri Quran 1.003's maddah overlaps the next shadda here. The alif never
 * joins the following lam. Expose that one boundary for optical spacing,
 * preserving both grapheme clusters, the source string and one word ID.
 */
export function splitForTypesetting(
  surah: number,
  ayah: number,
  word: number,
  token: string,
): [string, string?] {
  if (surah === 1 && ayah === 7 && word === 9) {
    const parts = /^(.*\u0627\u0653)(\u0644\u0651.*)$/u.exec(token)
    if (parts) return [parts[1], parts[2]]
  }
  return [token]
}
