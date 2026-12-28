import { useEffect, useRef, useState } from 'react'
import { KeyRound, ShieldCheck, Trash2 } from 'lucide-react'
import type { Translate } from './preferences.ts'

type Status = { nabr: boolean; tutor: boolean; privacy: boolean }
type Change = { nabr?: string; openai?: string; privacy?: boolean; clear?: true }
export const macOrigin = 'http://127.0.0.1:8788'
async function keychain(data?: Change): Promise<Status> {
  if (location.origin !== macOrigin) throw Error()
  const response = await fetch('/api/v1/local-settings', {
    method: data ? 'POST' : 'GET',
    headers: { 'X-Riwaq-Settings': '1', ...(data ? { 'Content-Type': 'application/json' } : {}) },
    body: data ? JSON.stringify(data) : undefined,
    cache: 'no-store',
    redirect: 'error',
    mode: 'same-origin',
    signal: AbortSignal.timeout(35000),
  })
  if (!response.ok) throw Error()
  return await response.json()
}

export function LocalKeys({
  t,
  changed,
  done,
}: {
  t: Translate
  changed: () => Promise<void>
  done: () => void
}) {
  const nabr = useRef<HTMLInputElement>(null)
  const openai = useRef<HTMLInputElement>(null)
  const [status, setStatus] = useState<Status>()
  const [privacy, setPrivacy] = useState(false)
  const [replacing, setReplacing] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [state, setState] = useState<'busy' | 'ready' | 'saved' | 'error' | 'removed' | 'missing'>(
    'busy',
  )
  const busy = state === 'busy'
  function update(s: Status) {
    setStatus(s)
    setPrivacy(s.privacy)
    setReplacing(false)
    setConfirm(false)
  }
  useEffect(() => {
    let active = true
    keychain()
      .then((s) => {
        if (active) {
          update(s)
          setState('ready')
        }
      })
      .catch(() => {
        if (active) setState('error')
      })
    return () => {
      active = false
    }
  }, [])
  async function save(clear = false) {
    if (busy || !status) return
    const first = nabr.current!.value.trim()
    const second = openai.current!.value.trim()
    if (!clear && ((!first && !second && privacy === status.privacy) || (first && !privacy)))
      return setState('missing')
    const data: Change = clear ? { clear: true } : { nabr: first, openai: second, privacy }
    setState('busy')
    // Password fields are uncontrolled. Neither value is copied to browser storage.
    nabr.current!.value = ''
    openai.current!.value = ''
    setReplacing(false)
    try {
      const result = await keychain(data)
      update(result)
      await changed()
      setState(clear ? 'removed' : 'saved')
    } catch {
      setState('error')
    }
  }
  const saved = (present?: boolean) => (present ? t('محفوظ', 'Saved') : t('غير محفوظ', 'Not saved'))
  const placeholder = (present?: boolean) =>
    present
      ? t('اتركه فارغًا للاحتفاظ بالمفتاح', 'Leave blank to keep saved key')
      : t('ألصق المفتاح هنا', 'Paste key')
  return (
    <>
      <small className="status">
        <ShieldCheck size={18} />{' '}
        {t(
          'تُحفظ المفاتيح في سلسلة مفاتيح macOS على هذا الجهاز.',
          'Keys are stored in macOS Keychain on this Mac.',
        )}
      </small>
      <form
        className="key-form"
        autoComplete="off"
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        <label>
          <span dir="ltr">
            Nabr <small>{status && saved(status.nabr)}</small>
          </span>
          <input
            type="password"
            dir="ltr"
            maxLength={2048}
            autoComplete="new-password"
            spellCheck={false}
            aria-label="Nabr API key"
            disabled={busy || !status}
            ref={nabr}
            placeholder={placeholder(status?.nabr)}
            onChange={(e) => {
              const replacingNow = !!e.target.value.trim()
              if (replacingNow !== replacing) setPrivacy(!replacingNow && !!status?.privacy)
              setReplacing(replacingNow)
              setState('ready')
            }}
          />
        </label>
        <label>
          <span dir="ltr">
            OpenAI · GPT-Live <small>{status && saved(status.tutor)}</small>
          </span>
          <input
            type="password"
            dir="ltr"
            maxLength={2048}
            autoComplete="new-password"
            spellCheck={false}
            aria-label="OpenAI API key"
            disabled={busy || !status}
            ref={openai}
            onChange={() => setState('ready')}
            placeholder={placeholder(status?.tutor)}
          />
        </label>
        <label className="setting">
          <span>
            {t(
              'تأكّدت من إيقاف «Help improve Nabr» في إعدادات حسابي.',
              'I turned off “Help improve Nabr” in my account settings.',
            )}
          </span>
          <input
            type="checkbox"
            checked={privacy}
            disabled={busy || !status}
            onChange={(e) => {
              setState('ready')
              setPrivacy(e.target.checked)
            }}
          />
        </label>
        <small role="status">
          {state === 'busy'
            ? t('جارٍ الاتصال بسلسلة المفاتيح…', 'Accessing Keychain…')
            : state === 'missing'
              ? t(
                  'أدخل مفتاحًا وتأكّد من إعداد الخصوصية عند تغيير مفتاح نبر.',
                  'Enter a key and confirm privacy for a new Nabr key.',
                )
              : state === 'saved'
                ? t(
                    'حُفظت الإعدادات. سيُختبر الاتصال عند الاستخدام.',
                    'Saved. Provider access is checked on first use.',
                  )
                : state === 'removed'
                  ? t('حُذفت المفاتيح من هذا الجهاز.', 'Both keys were removed from this Mac.')
                  : state === 'error'
                    ? t(
                        'تعذّر الوصول إلى سلسلة المفاتيح. تأكّد من الإذن وأعد فتح الإعدادات.',
                        'Could not access Keychain. Check permission and reopen Settings.',
                      )
                    : t(
                        'تغيير المفاتيح يوقف الاتصالات الجارية في النوافذ الأخرى.',
                        'Changing keys stops active connections in other tabs.',
                      )}
        </small>
        <button type="submit" className="primary" disabled={busy || !status || (replacing && !privacy)}>
          <KeyRound size={17} />
          {t('حفظ في سلسلة المفاتيح', 'Save to Keychain')}
        </button>
      </form>
      {(status?.nabr || status?.tutor) && (
        <div className="rows">
          {confirm && (
            <button className="outline" disabled={busy} onClick={() => setConfirm(false)}>
              {t('إلغاء', 'Cancel')}
            </button>
          )}
          <button
            className="link"
            disabled={busy}
            onClick={() => (confirm ? void save(true) : setConfirm(true))}
          >
            <Trash2 size={16} />
            {confirm
              ? t('تأكيد حذف المفتاحين', 'Confirm removal of both keys')
              : t('حذف المفاتيح المحفوظة', 'Remove saved keys')}
          </button>
        </div>
      )}
      <button className="outline" disabled={busy} onClick={done}>
        {t('تم', 'Done')}
      </button>
    </>
  )
}
