import {useState,useEffect,useLayoutEffect} from 'react'
import {createRoot} from 'react-dom/client'
import {AudioLines, History, Bookmark, BookOpen, Minus, Plus, Settings2, EyeOff, Eye, Sun, Moon, Globe2, ChevronDown, Check, Mic, ShieldCheck, WifiOff, Trash2, ListMusic, GraduationCap, NotebookPen, Layers, RotateCcw} from 'lucide-react'
import '@fontsource-variable/noto-sans-arabic'
import '@fontsource-variable/dm-sans'
import '@fontsource/amiri/arabic-700.css'
import './style.css'
import {api,type Capabilities} from '../../contracts/client.ts'
import {surahs} from '../../shared/content.ts'
import {getLesson} from '../../shared/lessons.ts'
import {brand,digits,getSettings,getSurah,marks,modeLabels,modeInfo,modes,read,write,historySchema,formatTime,type Settings,type Mode,type Practice} from './preferences.ts'
import {Reading} from './Reading.tsx'
import {Idle,Modal,Transport,Replay,ReferenceButton,message} from './Controls.tsx'
import {usePractice} from './practice.ts'
import {Example,LessonPanel} from './Teaching.tsx'

type Panel='history'|'review'|'settings'|'surah'|'range'|'mode'|'start'|'example'|'report'
function App(){
  const [s,set]=useState(getSettings)
  const [focus,select]=useState(s.from)
  const [panel,show]=useState<Panel>()
  const [peek,setPeek]=useState(false)
  const [saved,setSaved]=useState(()=>read('history',historySchema,[]))
  const [queue,setQueue]=useState(()=>read('marks',marks,[]))
  const [error,setError]=useState(false)
  const [cap,setCap]=useState<Capabilities>()
  const [online,setOnline]=useState(navigator.onLine)
  const [detail,inspect]=useState<Practice>()
  const [parent,link]=useState<string>()
  const [remote,useRemote]=useState(false)
  const ar=s.lang==='ar', t=(arabic:string,english:string)=>ar?arabic:english
  const num=(n:number)=>digits(n,ar)
  const title=(id:number)=>getSurah(id)[s.lang]
  const label=(m:Mode)=>modeLabels[m][ar?0:1]
  const book=getSurah(s.surah)
  const lesson=s.mode==='learn'?getLesson(s.surah):undefined
  const patch=(data:Partial<Settings>)=>set(v=>({...v,...data}))
  const updateHistory=(records:Practice[])=>{setSaved(records);setError(!write('history',records))}
  const p=usePractice(record=>updateHistory([record,...read('history',historySchema,[])]))
  const {phase,r}=p
  const idle=phase==='idle', complete=phase==='complete', active=!idle&&!complete
  const exam=s.mode==='exam'&&active
  const ayah=idle?focus:r.ayah
  const mark=queue.find(b=>b.surah===s.surah&&b.ayah===ayah)
  const updateQueue=(next:typeof queue)=>{setQueue(next);setError(!write('marks',next))}
  function toggleMark(){
    if(mark)updateQueue(queue.filter(b=>b!==mark))
    else updateQueue([{id:crypto.randomUUID(),surah:s.surah,ayah,parent:r.takes.at(-1)?.id},...queue])
  }
  const close=()=>{show(undefined);useRemote(false);p.silence()}
  function drill(surah:number,n:number,id?:string){
    close();p.reset();select(n);link(id)
    patch({surah,from:n,to:n,mode:'ayah',hidden:false})
    window.scrollTo(0,0)
  }
  function jump(n:number){
    if(idle)select(n)
    else if(active)p.navigate(n)
    document.getElementById('ayah-'+n)?.scrollIntoView({block:'nearest'})
  }
  const ask=()=>{p.silence();show('start')}
  function start(check:boolean){
    close();setPeek(false)
    p.start(s,focus,remote,check,parent)
  }
  function see(){
    if(exam){if(!peek)p.peek();setPeek(!peek)}
    else patch({hidden:!s.hidden})
  }
  useLayoutEffect(()=>{
    document.documentElement.dir=ar?'rtl':'ltr'
    document.documentElement.lang=s.lang
    document.documentElement.dataset.theme=s.paper?'paper':'ink'
    document.title=brand[s.lang]+' · '+t('استوديو التلاوة','Recitation studio')
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content',s.paper?'#F6F0E1':'#081C20')
    if(!write('preferences',s))setError(true)
  },[s])
  useEffect(()=>{
    const check=()=>{setOnline(navigator.onLine);if(navigator.onLine)void api.capabilities().then(setCap).catch(()=>setCap(undefined))}
    check()
    window.addEventListener('offline',check);window.addEventListener('online',check)
    return ()=>{window.removeEventListener('offline',check);window.removeEventListener('online',check)}
  },[])
  useEffect(()=>{
    if(phase==='complete'){setPeek(false);show('report');inspect(undefined)}
  },[phase])
  useEffect(()=>{
    if(!peek)return
    const timer=setTimeout(()=>setPeek(false),5000)
    return ()=>clearTimeout(timer)
  },[peek])
  const titles={
    history:t('سجل التلاوة','Practice history'),review:t('المراجعة','Review'),settings:t('الإعدادات','Settings'),surah:t('اختر السورة','Select surah'),range:t('نطاق الآيات','Ayah range'),mode:t('وضع التدريب','Practice mode'),
    start:t('قبل التلاوة','Before reciting'),example:t('مثال · تقييم مُحاكى','Example · simulated assessment'),report:t('ملخّص الجلسة','Session summary')
  }
  const theme=t('تغيير المظهر','Switch theme')
  const hidden=s.hidden&&!peek&&!complete
  const eye=hidden?t('إظهار النص','Show text'):t('إخفاء النص','Hide text')
  const record=detail??{...s,takes:r.takes,date:r.start,peeks:r.peeks}
  const tries=record.takes
  const last=tries.at(-1)
  const currentEvent=r.events.filter(e=>e.attemptId===r.session?.attemptId && e.observation==='aligned').at(-1)
  const sizeControl=<div className="size" aria-label={t('حجم النص','Text size')}>
    <button className="icon" title={t('تكبير','Increase text size')} disabled={s.size>=5} onClick={()=>patch({size:s.size+1})}><Plus size={16}/></button>
    <span>{t('ع','A')}</span>
    <button className="icon" title={t('تصغير','Decrease text size')} disabled={s.size<=-2} onClick={()=>patch({size:s.size-1})}><Minus size={16}/></button>
  </div>
  const settings=<>
    <label>{t('لغة الإرشاد','Coaching language')}<select value={s.coach} disabled={active} onChange={e=>patch({coach:e.target.value as Settings['coach']})}>
      <option value="ar">العربية الفصحى</option><option value="ar-EG">العامية المصرية</option><option value="en">English</option>
    </select></label>
    <div className="setting">{t('حجم خط المصحف','Quran text size')}{sizeControl}</div>
    <label className="setting">{t('إخفاء النص أثناء التدريب','Hide text during practice')}<input type="checkbox" disabled={!idle} checked={s.hidden} onChange={see}/></label>
    <p>{t('حفص عن عاصم من طريق الشاطبية. البسملة هي الآية الأولى من الفاتحة.','Ḥafṣ ʿan ʿĀṣim through al-Shāṭibiyyah. The basmalah is Al-Fatihah 1:1.')}</p>
    <small>{t('القواعد بانتظار مراجعة معلّم. لا توجد مقاطعات آلية معتمدة.','Lessons await teacher review. No automatic interruptions are validated.')}</small>
    <button className="outline" onClick={close}>{t('تم','Done')}</button>
  </>
  const ModeIcon={ayah:Layers,live:AudioLines,learn:GraduationCap,exam:NotebookPen}[s.mode]
  return <>
    <header className="top"><div className="top-inner">
      <div className="brand"><img src="/arch.svg" alt=""/><span>{brand[s.lang]}</span></div>
      <nav className="tabs" aria-label={t('الرئيسية','Main')}>
        <button className="selected" aria-current="page" onClick={()=>{if(complete)p.reset();window.scrollTo(0,0)}}><AudioLines/>{t('التلاوة','Studio')}</button>
        <button disabled={active} aria-label={titles.history} onClick={()=>{if(complete)p.reset();show('history')}}><History/><span>{t('السجل','History')}</span></button>
        <button disabled={active} aria-label={titles.review} onClick={()=>{if(complete)p.reset();show('review')}}><Bookmark/><span>{titles.review}</span>{!!queue.length&&<i/>}</button>
      </nav>
      <div className="utils">
        <button className="language" title={t('English','العربية')} onClick={()=>patch({lang:ar?'en':'ar',coach:active?s.coach:ar?'en':'ar'})}><Globe2/><span>{t('English','العربية')}</span></button>
        <span className="separator"/>
        <button className="icon" title={theme} onClick={()=>patch({paper:!s.paper})}>{s.paper?<Moon/>:<Sun/>}</button>
        <button className="icon" disabled={active} title={titles.settings} onClick={()=>show('settings')}><Settings2/></button>
      </div>
    </div></header>
    <main>
      <section className="toolbar" aria-label={t('خيارات التلاوة','Recitation options')}>
        <div className="choices">
          <button disabled={!idle} title={titles.surah} onClick={()=>show('surah')}><BookOpen/>{t('سورة ','')+title(s.surah)}<ChevronDown/></button>
          <span className="separator"/>
          <button disabled={!idle||!!lesson} title={titles.range} onClick={()=>show('range')}><span className="range-label">{t('الآيات','Ayahs')}</span> <bdi>{num(s.from)}{s.from!==s.to&&' – '+num(s.to)}</bdi><ChevronDown/></button>
          <span className="separator"/>
          <button disabled={!idle} title={titles.mode} onClick={()=>show('mode')}><ModeIcon/>{label(s.mode)}<ChevronDown/></button>
        </div>
        <div className="display">
          <button className="icon" title={eye} disabled={complete||(exam&&!s.hidden)} onClick={see}>{hidden?<EyeOff/>:<Eye/>}</button>
          <span className="separator"/>{sizeControl}
        </div>
      </section>
      {!online&&<p className="status"><WifiOff size={15}/>{t('غير متصل · يمكنك التدريب محليًا','Offline · local practice available')}</p>}
      {error&&<p role="alert">{t('تعذر حفظ البيانات على هذا الجهاز.','Cannot save progress on this device.')}</p>}
      <Reading s={s} t={t} current={ayah} onAyah={jump} exam={exam} hidden={hidden} peek={see} marked={!!mark} onMark={!exam?toggleMark:undefined}
        focus={!exam?lesson:undefined} track={!exam&&phase==='recording'?currentEvent?.location:undefined}/>
      {lesson&&!hidden&&<LessonPanel s={s} lesson={lesson} t={t}/>}
      {p.issue&&<p className="status" role="status">{message(p.issue,t)}</p>}
      {idle?<Idle start={ask} t={t} example={()=>{p.silence();show('example')}} reference={<ReferenceButton surah={s.surah} ayah={focus} p={p} t={t}/>}/>:
       complete?<div className="rows"><button className="outline" onClick={()=>show('report')}>{titles.report}</button><button className="primary" onClick={()=>{p.reset();link(undefined)}}>{t('جلسة جديدة','New session')}</button></div>:
       <>
       {['paused','boundary'].includes(phase)&&!exam&&<div className="feedback">
         <Replay p={p} t={t}/><ReferenceButton surah={s.surah} ayah={ayah} p={p} t={t} reason/>
         {r.takes.length>2&&<button className="link" onClick={()=>{if(!mark)toggleMark();void p.finish()}}>{t('احفظ للمراجعة لاحقًا','Save for later and finish')}</button>}
       </div>}
       <Transport p={p} t={t} hidden={hidden} onPeek={see}/>
       </>}
    </main>
    <footer><span>{t('حفص عن عاصم · الشاطبية','Ḥafṣ ʿan ʿĀṣim · al-Shāṭibiyyah')}</span>
    <span><a href="https://tanzil.net/" target="_blank" rel="noreferrer">Tanzil Project</a> · <a href="/tanzil.txt" target="_blank" rel="noreferrer">{t('حقوق النص','Text license')}</a></span></footer>
    {panel&&<Modal key={panel} title={titles[panel]} close={close}>
      {panel==='settings'&&settings}
      {panel==='surah'&&surahs.map(b=><button className="choice" key={b.id} onClick={()=>{
        patch({surah:b.id,from:1,to:b.ayahs.length,mode:lesson?'ayah':s.mode});select(1);link(undefined);close()
      }}><BookOpen size={19}/>{b[s.lang]} <small>{num(b.ayahs.length)} {t('آيات','ayahs')}</small>{s.surah===b.id&&<Check/>}</button>)}
      {panel==='range'&&<>
        {(['from','to'] as const).map(field=><label key={field}>{field==='from'?t('من الآية','From ayah'):t('إلى الآية','Through ayah')}
          <select value={s[field]} onChange={e=>{const n=+e.target.value,from=field==='from'?n:Math.min(n,s.from)
            select(from);link(undefined);patch({from,to:field==='to'?n:Math.max(n,s.to)})}}>
            {book.ayahs.map((_,i)=><option key={i} value={i+1}>{num(i+1)}</option>)}
          </select></label>)}
        <button className="primary" onClick={close}>{t('تم','Done')}</button>
      </>}
      {panel==='mode'&&modes.map(m=><button className="choice" key={m} onClick={()=>{
        const l=getLesson(s.surah)??getLesson(1)!
        if(m==='learn'){patch({mode:m,surah:l.surah,from:l.ayah,to:l.ayah,hidden:false});select(l.ayah)}
        else if(lesson){patch({mode:m,from:1,to:book.ayahs.length});select(1)}
        else patch({mode:m})
        close()
      }}><span>{label(m)}<small>{modeInfo[m][ar?0:1]}</small></span>{s.mode===m&&<Check/>}</button>)}
      {panel==='start'&&<>
        <strong>{title(s.surah)} · {label(s.mode)}</strong>
        <span>{modeInfo[s.mode][ar?0:1]}</span>
        {s.mode==='exam'&&<label className="setting">{t('إخفاء النص','Hide text')}<input type="checkbox" checked={s.hidden} onChange={see}/></label>}
        {cap?.connected&&online&&<label className="setting">{t('تقييم متصل عبر Nabr','Connected assessment via Nabr')}<input type="checkbox" checked={remote} onChange={()=>useRemote(!remote)}/></label>}
        {remote?<p>{t('أوافق على إرسال صوت التلاوة إلى خادم التطبيق ثم Nabr لتحديد الكلمات والتقييم التجريبي. قد يحتفظ المزوّد بالبيانات. لا مقاطعات آلية.','I agree to send recitation audio to the app server and Nabr for word alignment and tentative assessment. Provider retention may apply. Automatic interruptions are off.')}</p>:
          <p><ShieldCheck size={17}/> {t('يبقى صوتك على جهازك ويُحذف عند مغادرة الجلسة. نحفظ تفاصيل التدريب فقط، دون تقييم آلي.','Audio stays on this device and is cleared when you leave the session. Only practice details are saved. No AI assessment.')}</p>}
        <button className="primary" onClick={()=>start(false)}><Mic/>{remote?t('أوافق وأبدأ','Agree and start'):t('فتح الميكروفون والبدء','Enable mic and start')}</button>
        <button className="link" onClick={()=>start(true)}>{remote?t('أوافق وأختبر الصوت أولًا','Agree and check sound first'):t('اختبر الصوت أولًا','Check sound first')}</button>
      </>}
      {panel==='history'&&<>
        {!saved.length&&<p>{t('ستظهر جلساتك هنا بعد إنهاء التلاوة.','Your sessions will appear here after you finish reciting.')}</p>}
        {saved.map(h=><div key={h.id} className="item">
          <button onClick={()=>{inspect(h);show('report')}}><span>{title(h.surah)} · {label(h.mode)}
            <small>{new Date(h.date).toLocaleString(s.lang)} · <bdi>{formatTime(h.takes.reduce((sum,k)=>sum+k.ms,0))}</bdi></small></span></button>
          <button className="icon" title={t('حذف الجلسة','Delete session')} onClick={()=>updateHistory(saved.filter(e=>e!==h))}><Trash2/></button>
        </div>)}
      </>}
      {panel==='review'&&<>
        {!queue.length&&<p>{t('احفظ آية من علامة الحفظ في المصحف لتراجعها هنا.','Use the bookmark on the page to save an ayah here.')}</p>}
        {queue.map(h=><div className="item" key={h.id}>
          <button onClick={()=>drill(h.surah,h.ayah,h.parent??h.id)}>{title(h.surah)} · {num(h.ayah)}<small>{t('تدرّب مجددًا','Practice this again')}</small></button>
          <button className="icon" title={t('أزل من المراجعة','Remove bookmark')} onClick={()=>updateQueue(queue.filter(e=>e!==h))}><Trash2/></button>
        </div>)}
      </>}
      {panel==='report'&&<>
        <strong>{title(record.surah)} · {label(record.mode)}</strong>
        <div className="stats"><span>{t('وقت التدريب','Practice time')} <bdi>{formatTime(tries.reduce((sum,k)=>sum+k.ms,0))}</bdi></span>
          <span>{t('المحاولات','Attempts')} {num(tries.length)}</span>
          {record.mode==='exam'&&<span>{t('نظرات','Peeks')} {num(record.peeks)}</span>}
        </div>
        {tries.map((k,i)=><div className="item" key={k.id}><span>{num(i+1)} · {t('آية','Ayah')} {num(k.ayah)}{k.through!==k.ayah&&' – '+num(k.through)} {k.parent&&t(' · إعادة',' · retry')}</span><bdi>{formatTime(k.ms)}</bdi></div>)}
        {!detail&&<Replay p={p} t={t}/>}
        {!r.online&&<p>{t('تدريب ذاتي. لم يُقيّم النطق أو التجويد.','Self-practice. Pronunciation and tajweed were unassessed.')}</p>}
        {detail&&<small>{t('لا تُحفظ التسجيلات في السجل.','Recordings are never stored in history.')}</small>}
        {last&&<button className="outline" onClick={()=>drill(record.surah,last.through,last.id)}><RotateCcw size={16}/>{t('تدرّب مجددًا على الآية ','Practice this ayah again · ')}{num(last.through)}</button>}
        <button className="primary" onClick={()=>{if(detail)show('history');else{close();p.reset();link(undefined)}}}>{detail?titles.history:t('تم','Done')}</button>
      </>}
      {panel==='example'&&<Example s={s} p={p} t={t} done={close}/>}
    </Modal>}
  </>
}
createRoot(document.getElementById('root')!).render(<App/>)
