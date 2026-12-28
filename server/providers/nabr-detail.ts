import { getWords } from '../../shared/content.ts'
import type { Articulation, Location } from '../../shared/events.ts'

type Mistake = { message?: unknown; speech_like?: unknown }

// In a v2 Mistake, speech_like is the vocalized *expected* word, unlike
// SubstitutedWord.speech_like. Allow conventional and Uthmani spelling and
// omitted marks, but every supplied mark has to agree with this one site.
// NFC sorts the kasra before the shadda.
function matchesWord(value: unknown) {
  return (
    typeof value === 'string' &&
    value.length <= 24 &&
    /^[ٱا]َ?لصِ?ّ?رَ?(?:ا|ـ?ٰ)طَ?$/.test(value.normalize('NFC'))
  )
}

// A letter name (الصَّادِ) may be inflected. A vowel written directly on a
// single letter (صِ) describes the sound and must agree with the site. Keep
// all marks in the candidate word for the stricter source check below.
function plainName(token: string) {
  const plain = token.replace(/[ً-ْ]/g, '')
  if (!plain || matchesWord(plain)) return token
  if (/^(?:كـ?)?[صس]$/.test(plain) && !/^(?:كـ?)?[صس]ِ?ّ?$/.test(token)) return token
  if (/^(?:كـ?)?[طتر]$/.test(plain) && !/^(?:كـ?)?[طتر]َ?$/.test(token)) return token
  return plain
}

function unquote(value: string) {
  return value.replace(/^\(([^()]+)\)$/, '$1').trim()
}

function letter(value: string) {
  return value.replace(/^(?:ال)?حرف /, '').replace(/^ال(?=صاد|سين|طاء|تاء|راء)/, '')
}

function vowel(value: string): Articulation['heard'] {
  const name = value
    .replace(/^حركة /, '')
    .replace(/^ال/, '')
    .replace(/ المدية$/, ' مدية')
  switch (name) {
    case 'فتح':
    case 'فتحة':
      return 'fatha'
    case 'كسر':
    case 'كسرة':
      return 'kasra'
    case 'ضم':
    case 'ضمة':
      return 'damma'
    case 'ألف مدية':
      return 'long-a'
    case 'ياء مدية':
      return 'long-i'
    case 'واو مدية':
      return 'long-u'
    case 'سكون':
      return 'sukun'
  }
}

// Match whole phrases, never isolated letter names somewhere inside prose.
// A phoneme index is opaque and is deliberately absent from this interface.
function mismatch(expected: string, replacement: string): Articulation | undefined {
  if (/^(ص|صاد)$/.test(letter(expected)) && /^(س|سين)$/.test(letter(replacement)))
    return { target: 'sad', heard: 'sin' }
  if (/^(ط|طاء)$/.test(letter(expected)) && /^(ت|تاء)$/.test(letter(replacement)))
    return { target: 'ta', heard: 'taa' }

  const heard = vowel(replacement)
  if (!heard) return
  const short = /^(?:حركة )?(?:ال)?(كسر|كسرة|فتح|فتحة) (?:(?:في|على) )?(.+)$/.exec(expected)
  if (short) {
    const consonant = letter(short[2])
    if (
      short[1].startsWith('كسر') &&
      /^(ص|صاد)$/.test(consonant) &&
      ['fatha', 'damma', 'long-i', 'sukun'].includes(heard)
    )
      return { target: 'sad-kasra', heard }
    if (
      short[1].startsWith('فتح') &&
      /^(ر|راء)$/.test(consonant) &&
      (heard === 'kasra' || heard === 'damma')
    )
      return { target: 'ra', heard }
    if (
      short[1].startsWith('فتح') &&
      /^(ط|طاء)$/.test(consonant) &&
      ['kasra', 'damma', 'long-a'].includes(heard)
    )
      return { target: 'ta-fatha', heard }
  }
  // The only long vowel in this word is the alif after ra.
  if (
    /^(?:ال)?ألف (?:ال)?مدية(?: (?:بعد|في) (?:حرف )?(?:ر|الراء))?$/.test(expected) &&
    (heard === 'fatha' || heard === 'long-i' || heard === 'long-u')
  )
    return { target: 'ra-alif', heard }
}

export function nabrDetail(
  location: Location,
  code: string,
  { message, speech_like }: Mistake,
): Articulation | undefined {
  if (
    location.surah !== 1 ||
    location.ayah !== 6 ||
    location.word !== 2 ||
    getWords(1, 6)[1] !== 'ٱلصِّرَٰطَ' ||
    typeof message !== 'string' ||
    message.length > 192 ||
    !/^[ء-يً-ْٰٱ ().]+$/.test(message) ||
    (speech_like !== undefined && !matchesWord(speech_like))
  )
    return
  const tip = message
    .normalize('NFC')
    .trim()
    .replace(/ +/g, ' ')
    .replace(/\.$/, '')
    .replace(/[ء-يً-ْٰٱ]+/g, plainName)
  if (code === 'tadeef_missed') {
    const match =
      /^(?:ال)?حرف (\([^() ]+\)|[^() ]+)(?: (?:من|في) (?:ال)?كلمة (\([^() ]+\)|[^() ]+))? مشدد$/.exec(
        tip,
      )
    if (!match || !/^(ص|صاد|الصاد)$/.test(unquote(match[1]))) return
    if (match[2] ? !matchesWord(unquote(match[2])) : speech_like === undefined) return
    return { target: 'sad-shadda', heard: 'undoubled' }
  }
  if (code !== 'letters_mismatch') return
  const match =
    /^لا ?يمكن (?:لفظ|نطق) (\([^()]+\)|[^()]+?)(?: في (?:ال)?كلمة (\([^() ]+\)|[^() ]+))? كـ? ?(\([^()]+\)|[^()]+)$/.exec(
      tip,
    )
  if (!match || (match[2] ? !matchesWord(unquote(match[2])) : speech_like === undefined)) return
  return mismatch(unquote(match[1]), unquote(match[3]))
}
