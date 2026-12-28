import { useLayoutEffect, useRef, useState } from 'react'
import { Mic, RotateCcw, Square } from 'lucide-react'
import { lessons } from '../../shared/lessons.ts'
import { ReferenceButton } from './Controls.tsx'
import { startTutor, type Tutor, type TutorStatus } from './live.ts'
import type { Studio } from './practice.ts'
import { digits, type Translate } from './preferences.ts'

type Props = { p: Studio; t: Translate; close: () => void }

export function TutorPanel({ p, t, close }: Props) {
  const [status, setStatus] = useState<TutorStatus | 'idle'>('idle')
  const [request, setRequest] = useState<'retry' | 'reference'>()
  const call = useRef<Tutor | undefined>(undefined)
  const mounted = useRef(false)
  const { r, phase } = p
  const { session } = r
  const lesson =
    session &&
    lessons.find(
      (l) =>
        l.status !== 'draft' &&
        l.surah === session.surah &&
        l.ayah >= session.from &&
        l.ayah <= session.to,
    )
  const available =
    (phase === 'paused' || phase === 'boundary') &&
    !!session &&
    r.online &&
    !r.mic &&
    !session.finishedAt &&
    session.mode !== 'exam' &&
    !!lesson
  const { id, attemptId } = session ?? {}
  useLayoutEffect(() => {
    mounted.current = available
    return () => {
      mounted.current = false
      call.current?.close()
      call.current = undefined
    }
  }, [available, id, attemptId])

  if (!available || !lesson || !id || !attemptId)
    return (
      <>
        <p>
          {t('لا يتوفر شرح صوتي لهذا المقطع الآن.', 'Voice guidance is unavailable for this passage.')}
        </p>
        <button className="outline" onClick={close}>
          {t('العودة للتدريب', 'Back to practice')}
        </button>
      </>
    )
  const busy = status === 'listening' || status === 'connecting'
  const listen = () => {
    if (!mounted.current || busy || call.current) return
    p.silence()
    p.closeRoute()
    setRequest(undefined)
    call.current = startTutor({
      sessionId: id,
      attemptId,
      active: () => mounted.current && !r.mic && !r.socket && r.session?.attemptId === attemptId,
      onStatus: (next) => {
        if (!mounted.current) return
        if (next === 'closed' || next === 'error') call.current = undefined
        setStatus(next)
      },
      onAction: (action) => {
        if (mounted.current) setRequest(action)
      },
    })
  }
  const dismiss = () => {
    call.current?.close()
    p.silence()
    close()
  }
  function repeat(ayah: number) {
    dismiss()
    p.resume(true, ayah)
  }
  const lang = r.options.coach
  const number = digits(lesson.ayah, r.options.lang === 'ar')
  return (
    <>
      <strong dir="auto" lang={lang}>
        {lesson.title[lang]}
      </strong>
      {!busy && (
        <>
          <p>
            {t(
              'لشرح هذا الحكم، يتلقّى OpenAI وخادم التطبيق صوت سؤالك. يُرسَل سياق الدرس إلى OpenAI وقد تُطبّق سياسات الاحتفاظ بالبيانات. لا تُرسل تسجيلات محاولاتك إلى المرشد.',
              'OpenAI and the app server receive your question audio to explain this rule. OpenAI also receives the lesson context. Its retention policies may apply. Your recorded attempts stay out of this call.',
            )}
          </p>
          <small>
            {t(
              'يتوقّف التقييم أثناء المحادثة. يبدأ تسجيل التلاوة مجددًا بطلبك فقط.',
              'Assessment stops during the call. Recitation restarts only when you choose.',
            )}
          </small>
        </>
      )}
      <div role="status" className="status">
        {status === 'connecting' && t('جارٍ الاتصال بـ OpenAI…', 'Connecting to OpenAI…')}
        {status === 'listening' && (
          <>
            <Mic size={18} />
            {t('يستمع OpenAI إلى سؤالك', 'OpenAI is listening to your question')}
          </>
        )}
        {status === 'closed' && t('انتهت المحادثة الصوتية.', 'Voice call ended.')}
        {status === 'error' &&
          t(
            'تعذّر الاتصال بالمرشد. يمكنك قراءة الشرح أدناه.',
            'Voice unavailable. You can read the explanation below.',
          )}
      </div>
      {busy ? (
        <>
          <p>
            {lesson.id === 'madd-lazim'
              ? t('يمكنك أن تسأل «ليه هنا مد لازم؟»', 'Try asking “Why is this madd required?”')
              : t('يمكنك أن تسأل «لماذا نُظهر الغنّة هنا؟»', 'Try asking “Why use ghunnah here?”')}
          </p>
          <button className="outline" onClick={() => call.current?.close()}>
            <Square size={16} />
            {t('إنهاء المحادثة', 'End voice call')}
          </button>
        </>
      ) : (
        <>
          <details open={status === 'error'}>
            <summary>{t('اقرأ الشرح', 'Read the explanation')}</summary>
            <p dir="auto" lang={lang}>
              {lesson.why[lang]}
            </p>
            {lesson.status !== 'teacher-approved' && (
              <small>{t('بانتظار مراجعة معلّم', 'Pending teacher review')}</small>
            )}
          </details>
          {request === 'reference' && (
            <ReferenceButton surah={lesson.surah} ayah={lesson.ayah} p={p} t={t} reason />
          )}
          <div className="rows">
            {request === 'retry' && (
              <button className="primary" onClick={() => repeat(lesson.ayah)}>
                <RotateCcw size={16} />
                {t('أعد الآية', 'Retry ayah')} {number}
              </button>
            )}
            {!request && (
              <button className="primary" onClick={listen}>
                <Mic />
                {t('أوافق وأبدأ المحادثة', 'Agree and start voice call')}
              </button>
            )}
            <button className="outline" onClick={dismiss}>
              {t('العودة للتدريب', 'Back to practice')}
            </button>
          </div>
        </>
      )}
    </>
  )
}
