import type { Translate } from './preferences.ts'
import type { CoachTiming } from './coach-turn.ts'

function seconds(ms: number, t: Translate) {
  return (
    <bdi>
      {(ms / 1000).toFixed(2)} {t('ث', 's')}
    </bdi>
  )
}

export function LastResponse({ timing, t }: { timing?: CoachTiming; t: Translate }) {
  const value = timing?.elapsed.playback
  if (value === undefined) return null
  return (
    <span className="response-time" data-met={value <= 2000}>
      {t('بدأ التصحيح بعد', 'Correction after')} {seconds(value, t)}
    </span>
  )
}

export function ResponseTimes({ timings, t }: { timings: CoachTiming[]; t: Translate }) {
  if (!timings.length) return null
  const eligible = timings.filter((v) => !v.cancelled)
  const fast = eligible.filter((v) => v.elapsed.playback !== undefined && v.elapsed.playback <= 2000)
  return (
    <section className="response-times">
      <strong>{t('سرعة التصحيح', 'Correction speed')}</strong>
      <p>
        {eligible.length ? (
          <>
            {t('بدأ الصوت خلال ثانيتين', 'Voice started within 2 seconds')} ·{' '}
            <bdi>
              {fast.length} / {eligible.length}
            </bdi>
          </>
        ) : (
          t('لم تُستكمل أيّ محاولة تصحيح.', 'All corrections were cancelled.')
        )}
      </p>
      <small>
        {t(
          'من وصول تنبيه نَبْر إلى بدء تشغيل الإرشاد على الجهاز، بالتقريب. لا يشمل وقت اكتشاف الخطأ أو صوت التنبيه.',
          'Approximate time from receiving a Nabr alert to playing the checked voice. Excludes detection time and the tap.',
        )}
      </small>
      {timings.map(({ ayah, word, ready, elapsed, cancelled }, i) => (
        <details key={i}>
          <summary>
            {t('آية', 'Ayah')} {ayah} · {t('كلمة', 'Word')} {word} ·{' '}
            {cancelled
              ? t('أُلغي التصحيح', 'Cancelled')
              : elapsed.playback === undefined
                ? t('لم يُشغّل الصوت', 'No playback')
                : seconds(elapsed.playback, t)}
          </summary>
          <small>
            {ready
              ? t('الاتصال كان جاهزًا', 'Voice ready at alert')
              : t('الاتصال لم يكن جاهزًا', 'Voice not ready at alert')}
            {elapsed.pause !== undefined && (
              <>
                {' '}
                · {t('توقّف الإرسال', 'Grading paused')} {seconds(elapsed.pause, t)}
              </>
            )}
            {elapsed.request !== undefined && (
              <>
                {' '}
                · {t('طلب الصوت', 'Voice requested')} {seconds(elapsed.request, t)}
              </>
            )}
            {elapsed.audio !== undefined && (
              <>
                {' '}
                · {t('وصول الصوت', 'First audio received')} {seconds(elapsed.audio, t)}
              </>
            )}
          </small>
        </details>
      ))}
    </section>
  )
}
