import { useEffect, useState } from 'react'
import { Trash2, RotateCcw, Flag } from 'lucide-react'
import { api, type Session, type Observation } from '../../contracts/client.ts'
import { getWords } from '../../shared/content.ts'
import { lessons } from '../../shared/lessons.ts'
import { digits, formatTime, getSurah, type Mark, type Translate, type Settings } from './preferences.ts'

const names: Record<string, [string, string]> = {
  omission: ['كلمة متروكة', 'Omission'],
  substitution: ['استبدال كلمة', 'Substitution'],
  'letter-or-vowel': ['حرف أو حركة', 'Letter or vowel'],
  shaddah: ['تشديد', 'Shaddah'],
  madd: ['مدّ', 'Madd'],
  ghunnah: ['غنّة', 'Ghunnah'],
  qalqalah: ['قلقلة', 'Qalqalah'],
  ikhfa: ['إخفاء', 'Ikhfa'],
  idgham: ['إدغام', 'Idgham'],
  iqlab: ['إقلاب', 'Iqlab'],
  'heavy-light': ['تفخيم أو ترقيق', 'Heavy or light sound'],
  unknown: ['للمراجعة مع معلّم', 'Teacher review'],
}
const name = (rule: string | undefined, t: Translate) =>
  t(...(names[rule ?? 'unknown'] ?? names.unknown))
type Drill = (surah: number, ayah: number, parent: string) => void
export function findings(events: Observation[], session: Session) {
  return events.filter(
    (e) =>
      e.observation === 'finding' &&
      e.decision !== 'ignore' &&
      !session.disputes.some((d) => d.seq === e.seq && d.action === 'dismiss') &&
      !events.some(
        (d) =>
          d.attemptId === e.attemptId &&
          d.seq > e.seq &&
          d.observation === 'dismissed' &&
          (d.reason === 'restart'
            ? d.location.ayah * 1000 + d.location.word <= e.location.ayah * 1000 + e.location.word
            : d.location.ayah === e.location.ayah && d.location.word === e.location.word),
      ),
  )
}
export function Findings({
  session,
  events = session.events,
  t,
  drill,
  update,
  only,
  preferredSeq,
  previous,
  filter,
}: {
  session: Session
  events?: Observation[]
  t: Translate
  drill: Drill
  update: (data: Session) => void
  only?: 'paused' | 'review'
  preferredSeq?: number
  previous?: boolean
  filter?: string
}) {
  const [failed, setFailed] = useState(false)
  const list = findings(events, session).filter(
    (e) =>
      (only !== 'paused' || e.attemptId === session.attemptId || (previous && e.seq === preferredSeq)) &&
      (!filter || filter === e.rule),
  )
  if (preferredSeq !== undefined)
    list.sort((a, b) => Number(b.seq === preferredSeq) - Number(a.seq === preferredSeq))
  const assessed = events.filter((e) => e.observation === 'assessed')
  const gap =
    events.some((e) => e.observation === 'unassessed') ||
    session.attempts.some((a) => a.status === 'interrupted')
  async function dispute(e: Observation, action: 'flag' | 'dismiss') {
    setFailed(false)
    try {
      update(await api.dispute(session, e.seq, action))
    } catch {
      setFailed(true)
    }
  }
  return (
    <div className="findings">
      {!only && (
        <>
          <strong>
            Nabr · {t('ملاحظات محتملة', 'Possible issues')} ({list.length})
          </strong>
          <p>
            {t('مواضع قيّمها المزوّد صراحةً', 'Explicitly assessed locations')} · {assessed.length}.{' '}
            {t(
              'بقية المواضع غير مقيّمة. تحديد الكلمة لا يثبت صحة الأداء.',
              'Other locations are unassessed. Word alignment alone cannot establish correctness.',
            )}
          </p>
          {gap && (
            <small>
              {t(
                'بعض الصوت لم يُقيّم بسبب انقطاع أو غموض.',
                'Some audio was unclear or interrupted and remains unassessed.',
              )}
            </small>
          )}
        </>
      )}
      {only === 'paused' && !list.length && (
        <p>
          {t(
            'لا ملاحظات مؤكدة. لم تُعتمد دقّة التقييم بعد.',
            'No validated feedback. Assessment is tentative.',
          )}
        </p>
      )}
      {list.slice(0, only === 'paused' ? 1 : undefined).map((e) => {
        const { surah, ayah, word } = e.location
        const flagged = session.disputes.some((d) => d.seq === e.seq && d.action === 'flag')
        return (
          <div className="finding" key={e.seq}>
            <strong>
              {previous && e.seq === preferredSeq && t('المحاولة السابقة · ', 'Previous attempt · ')}
              {name(e.rule, t)} ·{' '}
              <bdi>
                {surah}:{ayah}
              </bdi>
            </strong>
            <bdi className="target" dir="rtl" lang="ar">
              {getWords(surah, ayah)[word - 1]}
            </bdi>
            <small>
              {t('ملاحظة محتملة تحتاج إلى مراجعة معلّم.', 'Tentative finding for teacher review.')}
            </small>
            <div className="rows">
              <button className="link" onClick={() => drill(surah, ayah, e.attemptId)}>
                <RotateCcw size={16} />
                {t('تدرّب مجددًا', 'Practice this again')}
              </button>
              <button className="link" disabled={flagged} onClick={() => void dispute(e, 'flag')}>
                <Flag size={16} />
                {flagged ? t('تم الإبلاغ', 'Flagged') : t('إبلاغ', 'Flag')}
              </button>
              <button className="link" onClick={() => void dispute(e, 'dismiss')}>
                {t('تجاهل', 'Dismiss')}
              </button>
            </div>
          </div>
        )
      })}
      {failed && (
        <span role="alert">
          {t('تعذّر حفظ التغيير. حاول مجددًا.', 'Unable to save that change. Please retry.')}
        </span>
      )}
    </div>
  )
}

type LibraryProps = {
  s: Settings
  t: Translate
  queue: Mark[]
  remove: (m: Mark) => void
  drill: Drill
  review: boolean
  fetchHistory: boolean
}
export function Library({ s, t, queue, remove, drill, review, fetchHistory }: LibraryProps) {
  const [sessions, setSessions] = useState<Session[]>([])
  const [filter, choose] = useState('')
  const [failed, warn] = useState(false)
  const [selected, expand] = useState<string>()
  const [clear, confirm] = useState(false)
  useEffect(() => {
    let current = true
    if (fetchHistory)
      void api
        .history()
        .then((list) => {
          if (current) setSessions(list)
        })
        .catch(() => {
          if (current) warn(true)
        })
    return () => {
      current = false
    }
  }, [fetchHistory])
  async function destroy(id?: string) {
    warn(false)
    try {
      if (id) await api.delete(id)
      else await api.logout()
      setSessions((v) => (id ? v.filter((x) => x.id !== id) : []))
    } catch {
      warn(true)
    }
  }
  const update = (session: Session) =>
    setSessions((v) => v.map((x) => (x.id === session.id ? session : x)))
  const rules = (m: Mark) => lessons.filter((l) => l.surah === m.surah && l.ayah === m.ayah)
  const all = sessions.flatMap((h) => findings(h.events, h))
  const items = queue.filter(
    (m) => !filter || filter === 'bookmarks' || rules(m).some((l) => filter === l.id),
  )
  const remote = all.filter((e) => !filter || filter === e.rule)
  const label = (id: string) => lessons.find((l) => l.id === id)?.title[s.coach] ?? name(id, t)
  return (
    <>
      {failed && (
        <p role="alert">{t('تعذّر تحديث السجل المتصل.', 'Could not update connected history.')}</p>
      )}
      {review ? (
        <>
          <label>
            {t('عناصر المراجعة', 'Review items')} · {items.length + remote.length}
            <select value={filter} onChange={(e) => choose(e.target.value)}>
              <option value="">{t('كل الأحكام', 'All rules')}</option>
              <option value="bookmarks">{t('الآيات المحفوظة', 'Bookmarks')}</option>
              {[
                ...new Set([
                  ...queue.flatMap((m) => rules(m).map((l) => l.id)),
                  ...all.map((e) => e.rule ?? 'unknown'),
                ]),
              ].map((id) => (
                <option key={id} value={id}>
                  {label(id)}
                </option>
              ))}
            </select>
          </label>
          {!items.length && !remote.length && (
            <p>
              {t(
                'احفظ آية من علامة الحفظ في المصحف لتراجعها هنا.',
                'Use the bookmark on the page to save an ayah here.',
              )}
            </p>
          )}
          {items.map((m) => (
            <div className="item" key={m.id}>
              <button onClick={() => drill(m.surah, m.ayah, m.parent ?? m.id)}>
                <span>
                  {getSurah(m.surah)[s.lang]} · {digits(m.ayah, s.lang === 'ar')}
                  <small>{t('تدرّب مجددًا', 'Practice this again')}</small>
                </span>
              </button>
              <button
                className="icon"
                title={t('أزل من المراجعة', 'Remove bookmark')}
                onClick={() => remove(m)}
              >
                <Trash2 />
              </button>
            </div>
          ))}
          {sessions
            .filter((h) => remote.some((e) => e.sessionId === h.id))
            .map((h) => (
              <Findings
                key={h.id}
                session={h}
                t={t}
                drill={drill}
                update={update}
                filter={filter}
                only="review"
              />
            ))}
        </>
      ) : (
        sessions.length > 0 && (
          <>
            <small>
              {t(
                'جلسات متصلة · صلاحية الضيف ٢٤ ساعة',
                'Connected sessions · guest access lasts 24 hours',
              )}
            </small>
            {sessions.map((h) => (
              <div key={h.id}>
                <div className="item">
                  <button onClick={() => expand((v) => (v === h.id ? undefined : h.id))}>
                    <span>
                      {getSurah(h.surah)[s.lang]} · Nabr
                      <small>
                        {new Date(h.startedAt).toLocaleString(s.lang)} ·{' '}
                        <bdi>{formatTime(h.durationMs)}</bdi>
                      </small>
                    </span>
                  </button>
                  <button
                    className="icon"
                    title={t('حذف الجلسة', 'Delete session')}
                    onClick={() => void destroy(h.id)}
                  >
                    <Trash2 />
                  </button>
                </div>
                {selected === h.id && (
                  <>
                    <p>
                      {t('المحاولات', 'Attempts')} · {h.attempts.length} · {t('الآيات', 'Ayahs')}{' '}
                      <bdi>
                        {h.from} – {h.to}
                      </bdi>{' '}
                      {h.mode === 'exam' && t('نظرات ', 'Peeks ') + h.peeks}
                    </p>
                    <Findings session={h} t={t} drill={drill} update={update} />
                    <button
                      className="link"
                      onClick={() => drill(h.surah, h.attempts.at(-1)!.from, h.attemptId)}
                    >
                      {t('تدرّب مجددًا', 'Practice this again')}
                    </button>
                  </>
                )}
              </div>
            ))}
            <button className="outline" onClick={() => (clear ? void destroy() : confirm(true))}>
              {clear
                ? t('تأكيد حذف كل الجلسات المتصلة', 'Confirm deletion of all connected sessions')
                : t('إنهاء حساب الضيف وحذف جلساته', 'Sign out and delete connected history')}
            </button>
          </>
        )
      )}
    </>
  )
}
