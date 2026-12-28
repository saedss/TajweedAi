import { useEffect, useRef, useState } from 'react'
import { z } from 'zod'
import { Playback } from './audio.ts'
import { read, write, type Settings } from './preferences.ts'
import type { Lesson } from '../../shared/lessons.ts'
import madd from './guidance/madd.mp3?inline'
import ghunnah from './guidance/ghunnah.mp3?inline'

// Fixed English coaching prose only. No verse, attempt, or provider text is
// accepted as speech input. Vite inlines these two small clips for offline use.
const clips = {
  'madd-lazim': {
    src: madd,
    caption: 'Try again. Hold the first long vowel for six counts, because the next letter is doubled.',
  },
  ghunnah: {
    src: ghunnah,
    caption:
      'Try the opening again. Let the nasal sound of the doubled N come through clearly before you move on.',
  },
}
function clipFor(lesson: Lesson) {
  if (lesson.revision !== 1 || lesson.status === 'draft') return
  if (lesson.id === 'madd-lazim' || lesson.id === 'ghunnah') return clips[lesson.id]
}

// These are pronunciations of the two Arabic instructions in catalog v1.
// Keep the vocalization separate from Quran text and the written lesson.
const instructions = {
  'madd-lazim': 'جَرِّبْ مَرَّةً أُخْرَى. مُدَّ الأَلِفَ بَعْدَ الضَّادِ سِتَّ حَرَكَاتٍ، لِأَنَّ بَعْدَهَا لَامًا مُشَدَّدَة.',
  ghunnah: 'أَعِدْ بِدَايَةَ الآيَةِ. أَظْهِرِ الغُنَّةَ فِي النُّونِ المُشَدَّدَةِ بِرِفْقٍ قَبْلَ الاِنْتِقَالِ إِلَى الأَلِف.',
}
type Language = Settings['coach']
function arabicVoices(lang: Language) {
  if (lang === 'en' || !window.speechSynthesis || !window.SpeechSynthesisUtterance) return []
  const preferred = lang === 'ar-EG' ? /^ar-eg(?:-|$)/ : /^ar(?:-001)?$/
  const locale = (v: SpeechSynthesisVoice) => v.lang.replaceAll('_', '-').toLowerCase()
  const rank = (v: SpeechSynthesisVoice) =>
    Number(preferred.test(locale(v))) * 2 +
    Number(/premium|enhanced|natural|محسّن|ممتاز/i.test(v.name)) * 4 +
    Number(!!v.default)
  return window.speechSynthesis
    .getVoices()
    .filter((v) => v.localService && /^ar(?:-|$)/.test(locale(v)) && v.name)
    .sort((a, b) => rank(b) - rank(a) || a.name.localeCompare(b.name))
}

function key(v: SpeechSynthesisVoice) {
  return JSON.stringify([v.lang, v.name, v.voiceURI])
}

export function useExampleCue(lang: Language, lesson: Lesson) {
  const preference = 'exampleVoice.' + lang
  const [choice, choose] = useState(() => read(preference, z.string(), 'auto'))
  const [voices, refresh] = useState(() => arabicVoices(lang))
  const [talking, speaking] = useState(false)
  const [failed, setFailed] = useState(false)
  const active = useRef<(() => void) | undefined>(undefined)
  const clip = clipFor(lesson)
  const voice =
    choice === 'auto'
      ? voices.find((v) => lang !== 'ar-EG' || /^ar[-_]eg(?:[-_]|$)/i.test(v.lang))
      : voices.find((v) => key(v) === choice)
  const enabled = !!clip && choice !== 'off' && (lang === 'en' || !!voice)

  function stop() {
    const cancel = active.current
    active.current = undefined
    cancel?.()
    speaking(false)
    setFailed(false)
  }

  useEffect(() => {
    const hide = () => {
      if (document.hidden) stop()
    }
    const update = () => refresh(arabicVoices(lang))
    const synth = lang === 'en' ? undefined : window.speechSynthesis
    synth?.addEventListener('voiceschanged', update)
    update()
    document.addEventListener('visibilitychange', hide)
    window.addEventListener('pagehide', stop)
    return () => {
      synth?.removeEventListener('voiceschanged', update)
      document.removeEventListener('visibilitychange', hide)
      window.removeEventListener('pagehide', stop)
      stop()
    }
  }, [lang])

  function play() {
    if (!enabled || !clip || active.current || document.hidden) return
    setFailed(false)
    speaking(true)
    const finish = (cancel: () => void, error: boolean) => {
      if (active.current !== cancel) return
      active.current = undefined
      speaking(false)
      setFailed(error)
    }
    try {
      if (lang === 'en') {
        const player = new Playback()
        const cancel = () => player.stop()
        active.current = cancel
        player.play(clip.src, (error) => finish(cancel, error))
        return
      }
      // Never let the browser substitute its default or a network service.
      const current = voice && arabicVoices(lang).find((v) => key(v) === key(voice))
      if (!current || lesson.id === 'madd-arid') throw Error('Voice unavailable')
      const sentence = new SpeechSynthesisUtterance(
        lang === 'ar' ? instructions[lesson.id] : lesson.tip[lang],
      )
      sentence.voice = current
      sentence.lang = current.lang
      sentence.rate = 0.94
      const cancel = () => window.speechSynthesis.cancel()
      active.current = cancel
      sentence.onend = () => finish(cancel, false)
      sentence.onerror = () => finish(cancel, true)
      window.speechSynthesis.speak(sentence)
    } catch {
      stop()
      setFailed(true)
    }
  }

  return {
    talking,
    failed,
    enabled,
    stop,
    play,
    caption: lang === 'en' ? clip?.caption : undefined,
    selected: enabled ? (voice ? key(voice) : 'auto') : 'off',
    options: voices.map((v) => ({ id: key(v), name: v.name, lang: v.lang })),
    select(value: string) {
      stop()
      choose(value)
      write(preference, value)
    },
  }
}
