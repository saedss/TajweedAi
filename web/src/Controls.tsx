import { LastResponse } from './ResponseTimes.tsx'
import { useEffect, useRef, type ReactNode } from 'react'
import {
  CirclePlay,
  Mic,
  Pause,
  Square,
  RotateCcw,
  ShieldCheck,
  X,
  Check,
  Play,
  Headphones,
} from 'lucide-react'
import { Wave } from './Ornaments.tsx'
import { digits, formatTime, type Translate } from './preferences.ts'
import type { Studio, Issue } from './practice.ts'
import { getReference } from '../../shared/lessons.ts'
export function Modal({
  title,
  close,
  children,
}: {
  title: string
  close: () => void
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return (
    <dialog
      ref={ref}
      aria-labelledby="modal-title"
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      <div className="modal">
        <header>
          <h2 id="modal-title">{title}</h2>
          <button
            className="icon"
            title={document.documentElement.lang === 'ar' ? 'إغلاق' : 'Close'}
            onClick={close}
          >
            <X />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  )
}
export function message(issue: Issue, t: Translate) {
  switch (issue) {
    case 'quiet':
      return t('الصوت ضعيف. اقترب من الميكروفون.', 'Low signal. Move closer to the microphone.')
    case 'mic':
      return t(
        'تعذّر تشغيل الميكروفون. تحقّق من الإذن والجهاز، أو تابع القراءة وجرّب المثال.',
        'Microphone unavailable. Check permission and input, or keep reading and try the example.',
      )
    case 'lost':
      return t(
        'توقّف الميكروفون. تحقّق من جهاز الصوت قبل المتابعة.',
        'Microphone stopped. Check your audio device before continuing.',
      )
    case 'network':
      return t(
        'انقطع التقييم. الفترة المتأثرة غير مقيّمة. يمكنك التدريب محليًا.',
        'Assessment unavailable. This interval is unassessed. You can practice locally.',
      )
    case 'limit':
      return t(
        'وصلت إلى حدّ الجلسة. ابدأ جلسة أخرى للمتابعة.',
        'Session limit reached. Start another session to continue.',
      )
    case 'playback':
      return t(
        'تعذّر تشغيل الصوت. تحقّق من مخرج الصوت.',
        'Could not play audio. Check your output device.',
      )
    case 'unsupported':
      return t(
        'استخدم متصفحًا حديثًا مع اتصال آمن لتشغيل الميكروفون.',
        'Use a current browser over a secure connection to record.',
      )
    case 'expired':
      return t('حُذفت المقاطع المؤقتة.', 'Temporary clips cleared.')
    case 'withdrawn':
      return t('توقفت مشاركة الصوت.', 'Audio sharing stopped.')
  }
}
export function Idle({
  connected,
  start,
  example,
  t,
  reference,
}: {
  connected: boolean
  start: () => void
  example: () => void
  t: Translate
  reference?: ReactNode
}) {
  return (
    <section className="idle">
      <div className="start">
        <Wave />
        <button className="primary begin" onClick={start}>
          <Mic size={24} />
          {t('ابدأ التلاوة', 'Start reciting')}
        </button>
        <Wave />
      </div>
      <div className="disclaimer">
        <span>
          <ShieldCheck size={16} />
          {connected
            ? t('تدريب ذاتي أو تقييم عبر Nabr', 'Self-practice or Nabr assessment')
            : t('تدريب ذاتي · بلا تقييم آلي', 'Self-practice · no AI assessment')}
        </span>
        <i />
        <button className="link" onClick={example}>
          <CirclePlay size={17} />
          {t('جرّب مثالًا', 'Try an example')}
        </button>
        {reference}
      </div>
    </section>
  )
}
export function ReferenceButton({
  surah,
  ayah,
  p,
  t,
  reason = false,
}: {
  surah: number
  ayah: number
  p: Studio
  t: Translate
  reason?: boolean
}) {
  const ref = getReference(surah, ayah)
  if (!ref)
    return reason ? (
      <small>{t('لم يُضف تسجيل مرخّص للقارئ بعد.', 'No licensed reciter audio is available yet.')}</small>
    ) : null
  return (
    <button className="link" onClick={() => p.play(ref.url)}>
      <Headphones size={17} />
      {p.playing === ref.url
        ? t('أوقف التشغيل', 'Stop playback')
        : t('استمع إلى القارئ', 'Hear the reciter')}{' '}
      · {ref.reciter}
    </button>
  )
}
export function Replay({ p, t }: { p: Studio; t: Translate }) {
  return (
    <div className="rows">
      {p.r.audio.map(
        (part, i) =>
          part.length > 0 && (
            <button className="outline" key={i} onClick={() => p.play(i)}>
              {p.playing === String(i) ? <Square size={16} /> : <Play size={16} />}
              {p.playing === String(i)
                ? t('أوقف التشغيل', 'Stop playback')
                : t('استمع لمحاولتي', 'Hear my attempt')}{' '}
              {i + 1} · <bdi>{formatTime(p.r.takes[i].ms)}</bdi>
            </button>
          ),
      )}
    </div>
  )
}
export function Transport({
  p,
  t,
  onPeek,
  hidden,
}: {
  p: Studio
  t: Translate
  onPeek: () => void
  hidden: boolean
}) {
  const { r, phase, energy } = p
  const on = phase === 'recording',
    wait = ['opening', 'connecting', 'finalizing'].includes(phase),
    check = phase === 'check'
  const { mode, to, lang } = r.options
  const next = phase === 'boundary' && r.ayah < to
  const local = phase === 'coaching' && r.fastCues
  const label = local
    ? t('الميكروفون محلّي فقط', 'Local mic only')
    : check
      ? t('اختبار الصوت', 'Sound check')
      : phase === 'opening'
        ? t('تشغيل الميكروفون…', 'Opening microphone…')
        : phase === 'connecting'
          ? t('جارٍ الاتصال…', 'Connecting…')
          : phase === 'finalizing'
            ? t('تحليل ما أُرسل…', 'Finalizing…')
            : on
              ? t('جارٍ التسجيل', 'Recording')
              : phase === 'boundary'
                ? t('نهاية الآية', 'Ayah complete')
                : t('متوقّف مؤقتًا', 'Paused')
  return (
    <section className="transport">
      <div className="meter">
        {(on || check || local) && (
          <>
            <span className="arc">
              <svg viewBox="0 0 50 50">
                <circle
                  cx="25"
                  cy="25"
                  r="22"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={3}
                  strokeDasharray={Math.round(energy * 138) + ' 140'}
                />
              </svg>
              <Mic size={19} />
            </span>
            <meter min={0} max={1} value={energy} aria-label={t('مستوى الصوت', 'Input level')} />
          </>
        )}
        <strong role="status">{label}</strong>
        {!check && (
          <>
            <bdi>{formatTime(r.ms)}</bdi> · {t('آية', 'Ayah')} {digits(r.ayah, lang === 'ar')}
          </>
        )}
      </div>
      {phase === 'coaching' ? (
        <div className="rows actions">
          {local && r.cue?.status === 'speaking' && (
            <button className="primary" onClick={p.repeat}>
              {t('أعيد الآن', 'Repeat now')}
            </button>
          )}
          <button className={local ? 'outline' : 'primary'} onClick={p.skipCue}>
            {local ? t('تخطّ وتوقّف', 'Skip and pause') : t('تخطّ الإرشاد', 'Skip cue')}
          </button>
          <button className="outline" onClick={() => void p.finish()}>
            <Square />
            {t('إنهاء', 'Finish')}
          </button>
        </div>
      ) : check ? (
        <div className="rows">
          <span>
            {t(
              'تكلّم لتفقد المستوى. لا يُحفظ هذا الاختبار ولا يُرسل.',
              'Speak to test the level. This check stays local and is discarded.',
            )}
          </span>
          <button className="primary" onClick={() => void p.checked()}>
            {t('ابدأ الآن', 'Start now')}
          </button>
          <button className="link" onClick={p.reset}>
            {t('إلغاء', 'Cancel')}
          </button>
        </div>
      ) : wait ? (
        phase !== 'finalizing' && (
          <button className="outline" onClick={() => void p.finish()}>
            {t('إلغاء', 'Cancel')}
          </button>
        )
      ) : (
        <div className="rows actions">
          {on ? (
            <button className="outline" onClick={() => p.pause()}>
              <Pause />
              {t('إيقاف مؤقت', 'Pause')}
            </button>
          ) : (
            <button className="primary" onClick={() => p.resume(next, next ? r.ayah + 1 : r.ayah)}>
              <Mic />
              {next ? t('الآية التالية', 'Next ayah') : t('متابعة', 'Resume')}
            </button>
          )}
          <button
            className="outline"
            aria-keyshortcuts="R"
            title={t('أعد الآية (R)', 'Repeat ayah (R)')}
            onClick={() => p.resume(true)}
          >
            <RotateCcw />
            {t('أعد الآية', 'Repeat ayah')}
          </button>
          {on && mode === 'ayah' && (
            <button className="primary" onClick={() => p.pause(true)}>
              <Check />
              {t('نهاية الآية', 'End ayah')}
            </button>
          )}
          {hidden && (
            <button className="outline" onClick={onPeek}>
              {t('نظرة', 'Peek')}
            </button>
          )}
          <button className="finish outline" onClick={() => void p.finish()}>
            <Square />
            {t('إنهاء', 'Finish')}
          </button>
        </div>
      )}
      {!r.online && <small>{t('تدريب ذاتي · بلا تقييم آلي', 'Self-practice · no AI assessment')}</small>}
      {r.online && (
        <small>
          {on && r.fastCues ? (
            <>
              {r.voice === 'ready'
                ? t('نَبْر · المرشد جاهز', 'Nabr · Coach ready')
                : r.voice === 'unavailable'
                  ? t('نَبْر · إرشاد مكتوب فقط', 'Nabr · Text only')
                  : t('نَبْر · جارٍ توصيل المرشد…', 'Nabr · Connecting coach…')}
              <LastResponse timing={r.timings.at(-1)} t={t} />
            </>
          ) : r.arabicCues ? (
            t('Nabr · تصحيح بالفصحى من GPT-Live', 'Nabr · Standard Arabic tips with GPT-Live')
          ) : (
            'Nabr · ' + t('تقييم متصل', 'Connected practice')
          )}{' '}
          <button className="link" onClick={p.withdraw}>
            {t('أوقف مشاركة الصوت', 'Stop sharing audio')}
          </button>
        </small>
      )}
    </section>
  )
}
