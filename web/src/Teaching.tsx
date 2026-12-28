import { useEffect, useState } from 'react'
import { Volume2, RotateCcw, Pause } from 'lucide-react'
import { getLesson, lessons, type Lesson } from '../../shared/lessons.ts'
import { exampleTrace, type ExampleScenario } from '../../shared/policy.ts'
import type { Settings, Translate } from './preferences.ts'
import type { Studio } from './practice.ts'
import { Reading } from './Reading.tsx'
import { ReferenceButton } from './Controls.tsx'

type LessonProps = {
  s: Settings
  t: Translate
  lesson: Lesson
  example?: boolean
  choose?: (lesson: Lesson) => void
}
export function LessonPanel({ s, t, lesson, example, choose }: LessonProps) {
  return (
    <aside className="lesson">
      {choose ? (
        <label>
          {t('حكم التدريب', 'Practice rule')}
          <select
            lang={s.coach}
            dir="auto"
            value={lesson.id}
            onChange={(e) => choose(lessons.find((l) => l.id === e.target.value)!)}
          >
            {lessons
              .filter((l) => l.status !== 'draft')
              .map((l) => (
                <option key={l.id} value={l.id}>
                  {l.title[s.coach]}
                </option>
              ))}
          </select>
        </label>
      ) : (
        <strong lang={s.coach} dir="auto">
          {lesson.title[s.coach]}
        </strong>
      )}
      <div dir="auto" lang={s.coach}>
        {example ? lesson.tip[s.coach] : lesson.why[s.coach]}
      </div>
      {example && (
        <details>
          <summary>{t('لماذا؟', 'Why?')}</summary>
          <p dir="auto" lang={s.coach}>
            {lesson.why[s.coach]}
          </p>
        </details>
      )}
      <small>
        {lesson.status === 'teacher-approved'
          ? t('راجعه معلّم', 'Teacher reviewed')
          : t('بانتظار مراجعة معلّم', 'Pending teacher review')}
      </small>
    </aside>
  )
}

function localVoice(language: string) {
  return window.speechSynthesis?.getVoices().find(
    (v) =>
      v.localService &&
      v.lang
        .replace('_', '-')
        .toLowerCase()
        .startsWith(language === 'ar-EG' ? 'ar-eg' : language),
  )
}
const scenarios = {
  madd: ['المد اللازم', 'Short madd'],
  ghunnah: ['الغنّة', 'Ghunnah'],
  corrected: ['تصحيح ذاتي', 'Self-correction'],
  exam: ['اختبار صامت', 'Silent exam'],
  uncertain: ['صوت غير واضح', 'Unclear audio'],
  retry: ['إعادة وتجاهل حدث قديم', 'Retry and stale event'],
}
export function Example({ s, t, p, done }: { s: Settings; t: Translate; p: Studio; done: () => void }) {
  const [scenario, setScenario] = useState<ExampleScenario>('madd')
  const [step, setStep] = useState(0)
  const [attempt, retry] = useState(0)
  const [speed, changeSpeed] = useState(1)
  const [talking, speaking] = useState(false)
  const [voice, setVoice] = useState(() => localVoice(s.coach))
  const lesson = getLesson(scenario === 'ghunnah' ? 108 : 1)!
  const trace = exampleTrace(scenario)
  const event = trace[step - 1]
  const cue = event?.decision === 'interrupt'
  const exam = scenario === 'exam'
  const stopped = step === trace.length
  function stop() {
    if (talking) window.speechSynthesis?.cancel()
    speaking(false)
  }
  function say() {
    const v = localVoice(s.coach)
    if (!v || exam || document.hidden) return
    // Only the catalog's explanatory prose. No source tokens, user input or transcript.
    const sentence = new SpeechSynthesisUtterance(lesson.tip[s.coach])
    sentence.voice = v
    sentence.lang = v.lang
    sentence.onend = sentence.onerror = () => speaking(false)
    speaking(true)
    window.speechSynthesis.speak(sentence)
  }
  useEffect(() => {
    const update = () => setVoice(localVoice(s.coach))
    window.speechSynthesis?.addEventListener('voiceschanged', update)
    const hide = () => {
      if (document.hidden) {
        window.speechSynthesis?.cancel()
        speaking(false)
      }
    }
    document.addEventListener('visibilitychange', hide)
    const timers = trace.map((e, i) =>
      setTimeout(() => {
        setStep(i + 1)
        if (e.decision === 'interrupt') say()
        if (e.attemptId === 'retry') {
          window.speechSynthesis?.cancel()
          speaking(false)
        }
      }, e.timeMs / speed),
    )
    return () => {
      timers.forEach(clearTimeout)
      window.speechSynthesis?.cancel()
      window.speechSynthesis?.removeEventListener('voiceschanged', update)
      document.removeEventListener('visibilitychange', hide)
      p.silence()
    }
  }, [attempt, scenario, speed])
  return (
    <div className="example">
      <small>
        {t('محاكاة بدون ميكروفون أو إرسال صوت أو حفظ نتائج.', 'No mic, uploads or saved results.')}
      </small>
      <div className="example-options">
        <select
          aria-label={t('سيناريو المثال', 'Example scenario')}
          value={scenario}
          onChange={(e) => {
            setStep(0)
            stop()
            retry(0)
            setScenario(e.target.value as ExampleScenario)
          }}
        >
          {Object.entries(scenarios).map(([key, labels]) => (
            <option value={key} key={key}>
              {t(labels[0], labels[1])}
            </option>
          ))}
        </select>
        <select
          aria-label={t('سرعة الأحداث', 'Event speed')}
          value={speed}
          onChange={(e) => {
            setStep(0)
            stop()
            changeSpeed(+e.target.value)
          }}
        >
          <option value="1">{t('عادي', '1× events')}</option>
          <option value="2">{t('أحداث ×٢', '2× events')}</option>
          <option value="4">{t('أحداث ×٤', '4× events')}</option>
        </select>
      </div>
      <Reading
        s={{ ...s, surah: lesson.surah, from: lesson.ayah, to: lesson.ayah }}
        t={t}
        current={lesson.ayah}
        exam={exam}
        solo
        onAyah={() => {}}
        marked={false}
        hidden={false}
        peek={() => {}}
        focus={cue ? lesson : undefined}
        track={!exam && !cue && !stopped && step >= 2 ? event.location : undefined}
      />
      <div role="status">
        {!stopped && !cue
          ? exam
            ? t('جارٍ الاختبار…', 'Exam in progress…')
            : step < 2
              ? t('في انتظار تحديد الكلمة…', 'Waiting for word alignment…')
              : t('تحددت الكلمة. ننتظر نهاية التلاوة…', 'Word located. Waiting for a pause…')
          : cue
            ? scenario === 'ghunnah'
              ? t(
                  'مثال على غنّة غير واضحة عند النون المشدّدة.',
                  'Example finding · unclear ghunnah at the doubled nūn.',
                )
              : t('مثال على قصر مدّ الألف الأولى.', 'Example finding · the first alif was shortened.')
            : exam
              ? t('انتهى الاختبار دون مقاطعة.', 'Exam ended without interruption.')
              : scenario === 'corrected'
                ? t(
                    'صحّح القارئ بنفسه قبل الوقف. لا مقاطعة.',
                    'The reader self-corrected before the pause. No interruption.',
                  )
                : scenario === 'retry'
                  ? t(
                      'محاولة جديدة. تم تجاهل الملاحظة القديمة.',
                      'New attempt. The old finding was ignored.',
                    )
                  : t(
                      'لم أسمع هذا الموضع بوضوح. هل نعيده؟',
                      'I could not hear this part clearly. Shall we try again?',
                    )}
      </div>
      {cue && (
        <>
          <LessonPanel example s={s} t={t} lesson={lesson} />
          <div className="rows">
            {voice && !p.playing && (
              <button className="link" onClick={() => (talking ? stop() : say())}>
                {talking ? <Pause size={16} /> : <Volume2 size={16} />}
                {talking ? t('أوقف الإرشاد', 'Stop cue') : t('استمع للإرشاد', 'Hear cue')}
              </button>
            )}
            {(!talking || !lesson.referenceClipId) && (
              <ReferenceButton p={p} t={t} surah={lesson.surah} ayah={lesson.ayah} reason />
            )}
          </div>
        </>
      )}
      {stopped && (
        <details>
          <summary>{t('تسلسل الأحداث', 'Event sequence')}</summary>
          <ol dir="ltr">
            {trace.map((e) => (
              <li key={e.seq}>
                <bdi>
                  {e.timeMs} ms · {e.observation} → {e.decision} · {e.reason}
                </bdi>
              </li>
            ))}
          </ol>
        </details>
      )}
      <div className="rows">
        {(stopped || cue) && (
          <button
            className="primary"
            onClick={() => {
              setStep(0)
              stop()
              retry((a) => a + 1)
            }}
          >
            <RotateCcw size={16} />
            {t('جرّب مجددًا', 'Try again')}
          </button>
        )}
        <button className="outline" onClick={done}>
          {attempt >= 2 ? t('راجعها لاحقًا', 'Revisit later') : t('متابعة', 'Continue')}
        </button>
      </div>
    </div>
  )
}
