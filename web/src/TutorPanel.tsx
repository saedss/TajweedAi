import { useLayoutEffect, useRef, useState } from 'react'
import { Mic, RotateCcw, Square } from 'lucide-react'
import type { ReviewChoice } from '../../shared/tutor-review.ts'
import { getWords } from '../../shared/content.ts'
import { lessons } from '../../shared/lessons.ts'
import { ReferenceButton } from './Controls.tsx'
import { startTutor, type Tutor, type TutorStatus } from './live.ts'
import type { Studio } from './practice.ts'
import { digits, type Translate } from './preferences.ts'

type Props = { p: Studio; t: Translate; close: () => void; choices: ReviewChoice[]; initialSeq?: number }

export function TutorPanel({ p, t, close, choices, initialSeq }: Props) {
  // Pin the user's selection. An invalidated report must never cause a
  // different word or a general lesson to take its place mid-call.
  const [findingSeq, select] = useState(initialSeq)
  const review = choices.find((item) => item.seq === findingSeq)?.review
  const [checking, setChecking] = useState(false)
  const pending = useRef(0)
  const [status, setStatus] = useState<TutorStatus | 'idle'>('idle')
  const [request, setRequest] = useState<'retry' | 'reference'>()
  const call = useRef<Tutor | undefined>(undefined)
  const mounted = useRef(false)
  const { r, phase } = p
  const { session } = r
  const lesson =
    findingSeq === undefined && session
      ? lessons.find(
          (l) =>
            l.status !== 'draft' &&
            l.surah === session.surah &&
            l.ayah >= session.attempts.at(-1)!.from &&
            l.ayah <= session.to,
        )
      : undefined
  const target = review?.location ?? lesson
  const available =
    (phase === 'paused' || phase === 'boundary') &&
    !!session &&
    r.online &&
    !r.mic &&
    !session.finishedAt &&
    session.mode !== 'exam' &&
    !!target
  const { id, attemptId } = session ?? {}
  useLayoutEffect(() => {
    mounted.current = available
    return () => {
      mounted.current = false
      pending.current++
      call.current?.close()
      call.current = undefined
    }
  }, [available, id, attemptId, findingSeq])

  if (!available || !target || !id || !attemptId)
    return (
      <>
        <p>
          {findingSeq !== undefined
            ? t(
                'لم تعد الملاحظة المحددة متاحة بعد المراجعة. عُدْ إلى التدريب لاختيار ملاحظة أخرى أو إعادة الآية.',
                'That finding is no longer available. Return to practice to choose another finding or retry the ayah.',
              )
            : t(
                'لا يتوفر شرح صوتي لهذا المقطع الآن.',
                'Voice guidance is unavailable for this passage.',
              )}
        </p>
        <button className="outline" onClick={close}>
          {t('العودة للتدريب', 'Back to practice')}
        </button>
      </>
    )
  const busy = checking || status === 'listening' || status === 'connecting'
  const listen = async () => {
    if (!mounted.current || busy || call.current) return
    p.silence()
    setRequest(undefined)
    const token = ++pending.current
    setChecking(true)
    const valid = await p.closeRoute(findingSeq).catch(() => false)
    if (!mounted.current || token !== pending.current) return
    setChecking(false)
    if (!valid || document.hidden) return setStatus('error')
    call.current = startTutor({
      sessionId: id,
      findingSeq,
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
  const number = digits(target.ayah, r.options.lang === 'ar')
  const loc = (ayah: number, word: number) =>
    t('آية', 'Ayah') +
    ' ' +
    digits(ayah, r.options.lang === 'ar') +
    ' · ' +
    t('كلمة', 'Word') +
    ' ' +
    digits(word, r.options.lang === 'ar')
  return (
    <>
      {review && (
        <>
          {choices.length > 1 && !busy && (
            <label>
              {t('اختر الملاحظة', 'Choose a finding')}
              <select
                value={findingSeq}
                onChange={(e) => {
                  select(Number(e.target.value))
                  setRequest(undefined)
                  setStatus('idle')
                }}
              >
                {choices.map(({ seq, review: { location, category } }) => (
                  <option key={seq} value={seq}>
                    {loc(location.ayah, location.word)} · {category}
                  </option>
                ))}
              </select>
            </label>
          )}
          <aside className="voice-feedback">
            <div className="cue-location">
              <span>
                {review.previous && t('المحاولة السابقة · ', 'Previous attempt · ')}
                {loc(target.ayah, target.word)}
              </span>
              <bdi className="target" lang="ar" dir="rtl">
                {getWords(target.surah, target.ayah)[target.word - 1]}
              </bdi>
            </div>
            <strong lang="ar" dir="rtl">
              {review.category}
            </strong>
            {review.detail && (
              <div className="cue-detail" dir="rtl" lang="ar">
                {review.detail}
              </div>
            )}
            <p lang="ar" dir="rtl">
              {review.guidance}
            </p>
          </aside>
        </>
      )}
      {lesson && (
        <strong dir="auto" lang={lang}>
          {lesson.title[lang]}
        </strong>
      )}
      {!busy && (
        <>
          <p>
            {review
              ? t(
                  'بعد موافقتك، يشرح المرشد ملاحظة نَبْر أولًا ثم يجيب عن سؤالك. يتلقّى OpenAI موضع الملاحظة والإرشاد، ويتلقّى مع خادم التطبيق صوت سؤالك. لا نرسل تسجيل تلاوتك. قد تُحفَظ بيانات المحادثة.',
                  'The tutor will explain this possible issue first. OpenAI receives the location and guidance. OpenAI and the app server receive your question audio. Your recorded attempts stay out of this call. Retention policies may apply.',
                )
              : t(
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
        {checking && t('جارٍ التحقّق من الملاحظة…', 'Checking the selected finding…')}
        {!checking && status === 'connecting' && t('جارٍ الاتصال بـ OpenAI…', 'Connecting to OpenAI…')}
        {status === 'listening' && (
          <>
            <Mic size={18} />
            {t('يستمع OpenAI إلى سؤالك', 'OpenAI is listening to your question')}
          </>
        )}
        {status === 'closed' && t('انتهت المحادثة الصوتية.', 'Voice call ended.')}
        {status === 'error' &&
          (review
            ? t(
                'تعذّر بدء المحادثة. يمكنك مراجعة الإرشاد أعلاه.',
                'Voice unavailable. Review the tip above.',
              )
            : t(
                'تعذّر الاتصال بالمرشد. يمكنك قراءة الشرح أدناه.',
                'Voice unavailable. You can read the explanation below.',
              ))}
      </div>
      {checking ? (
        <button className="outline" onClick={dismiss}>
          {t('إلغاء', 'Cancel')}
        </button>
      ) : busy ? (
        <>
          <p>
            {review
              ? t(
                  'يمكنك أن تسأل «أين موضع الخطأ؟ وكيف أصحّحه؟»',
                  'Try asking “Where was the issue and how do I correct it?”',
                )
              : lesson?.id === 'madd-lazim'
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
          {lesson && (
            <details open={status === 'error'}>
              <summary>{t('اقرأ الشرح', 'Read the explanation')}</summary>
              <p dir="auto" lang={lang}>
                {lesson.why[lang]}
              </p>
              {lesson.status !== 'teacher-approved' && (
                <small>{t('بانتظار مراجعة معلّم', 'Pending teacher review')}</small>
              )}
            </details>
          )}
          {request === 'reference' && (
            <ReferenceButton surah={target.surah} ayah={target.ayah} p={p} t={t} reason />
          )}
          <div className="rows">
            {request === 'retry' && (
              <button className="primary" onClick={() => repeat(target.ayah)}>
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
