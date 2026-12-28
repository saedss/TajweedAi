import {test,expect,type Page} from '@playwright/test'

// The browser still runs the production AudioContext, worklet, resampler and
// playback. Only the OS input device is replaced. No real mic permission.
async function setup(page:Page,denied=false){
  await page.addInitScript((deny)=>{
    const tracks:MediaStreamTrack[]=[]
    const captures:AudioContext[]=[]
    Object.assign(window,{tracks,captures})
    Object.defineProperty(MediaDevices.prototype,'getUserMedia',{value:async()=>{
      if(deny)throw new DOMException('denied','NotAllowedError')
      const context=new AudioContext()
      const oscillator=context.createOscillator()
      const dest=context.createMediaStreamDestination()
      oscillator.frequency.value=250
      oscillator.connect(dest)
      oscillator.start()
      await context.resume()
      captures.push(context)
      tracks.push(...dest.stream.getTracks())
      return dest.stream
    }})
  },denied)
  await page.goto('/')
  await page.locator('.language').click()
}
const button=(page:Page,name:string)=>page.getByRole('button',{name,exact:true})
const micOff=(page:Page)=>page.evaluate(()=> (window as unknown as {tracks:MediaStreamTrack[]}).tracks.every(t=>t.readyState==='ended'))
async function begin(page:Page,check=false){
  await button(page,'Start reciting').click()
  await expect(page.getByText(/Audio stays/)).toBeVisible()
  await button(page,check?'Check sound first':'Enable mic and start').click()
}
async function waitForAudio(page:Page){
  await expect(page.locator('.meter strong')).toHaveText('Recording')
  await expect.poll(()=>page.locator('.meter meter').evaluate(el=>(el as HTMLMeterElement).value)).toBeGreaterThan(.2)
  await expect(page.locator('.meter bdi')).toHaveText(/00:0[1-9]/)
}

test('sound check, local recording, replay, retry, release and durable metadata only',async({page})=>{
  const outbound:string[]=[]
  page.on('request',r=>{if(r.method()!=='GET'||r.resourceType()==='websocket')outbound.push(r.url())})
  page.on('websocket',ws=>{if(ws.url().includes('/api/'))outbound.push(ws.url())})
  await setup(page)
  await begin(page,true)
  await expect(page.getByText('Sound check',{exact:true})).toBeVisible()
  await button(page,'Start now').click()
  await waitForAudio(page)
  await page.screenshot({path:test.info().outputPath('recording.png')})
  await button(page,'End ayah').click()
  expect(await micOff(page)).toBeTruthy()
  await page.getByRole('button',{name:/Hear my attempt 1/}).click()
  await expect(page.getByRole('button',{name:/Stop playback/})).toBeVisible()
  await expect(page.getByRole('button',{name:/Hear my attempt 1/})).toBeVisible()
  await expect(page.getByText(/Could not play/)).toHaveCount(0)
  await button(page,'Repeat ayah').click()
  await waitForAudio(page)
  await page.waitForTimeout(350)
  await button(page,'Finish').click()
  expect(await micOff(page)).toBeTruthy()
  await expect(page.getByRole('dialog')).toContainText('Attempts 2')
  await page.screenshot({path:test.info().outputPath('finish.png')})
  await button(page,'Done').click()
  await page.reload()
  await button(page,'Practice history').click()
  await page.locator('.item button').first().click()
  await expect(page.getByRole('dialog')).toContainText('Attempts 2')
  await expect(page.getByRole('dialog')).toContainText('never stored')
  await page.locator('dialog').getByRole('button',{name:'Practice history'}).click()
  await button(page,'Delete session').click()
  await expect(page.getByText(/Your sessions/)).toBeVisible()
  expect(outbound).toEqual([])
})
test('denied microphone still allows local timed lesson and no practice history',async({page})=>{
  await setup(page,true)
  await begin(page)
  await expect(page.getByText(/Microphone unavailable/)).toBeVisible()
  await button(page,'Try an example').click()
  await expect(page.getByRole('dialog')).toContainText('simulated assessment')
  await expect(page.locator('dialog .focus-word')).toHaveText('ٱلضَّآلِّينَ')
  await page.locator('dialog summary').first().click()
  await expect(page.getByText(/two, four or six/)).toBeVisible()
  await page.locator('dialog select').selectOption('ghunnah')
  await expect(page.locator('dialog .focus-word')).toHaveText('إِنَّآ')
  await button(page,'Continue').click()
  await button(page,'Practice history').click()
  await expect(page.getByText(/Your sessions/)).toBeVisible()
})
test('silent exam with peek, background loss, no automatic restart',async({page})=>{
  await setup(page)
  await page.getByTitle('Practice mode').click()
  await page.locator('dialog .choice').nth(2).click()
  await button(page,'Start reciting').click()
  await page.getByRole('checkbox').check()
  await button(page,'Enable mic and start').click()
  await waitForAudio(page)
  await expect(page.locator('.verses')).toHaveCount(0)
  await button(page,'Peek').click()
  await expect(page.locator('.verses')).toBeVisible()
  await page.evaluate(()=>{
    Object.defineProperty(document,'hidden',{value:true,configurable:true})
    document.dispatchEvent(new Event('visibilitychange'))
  })
  expect(await micOff(page)).toEqual(true)
  await expect(page.locator('.feedback')).toHaveCount(0)
  await page.evaluate(()=>{
    Object.defineProperty(document,'hidden',{value:false})
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await expect(button(page,'Resume')).toBeVisible()
  await button(page,'Finish').click()
  await expect(page.getByRole('dialog')).toContainText('Peeks 1')
})
test('manual bookmarks and a linked practice drill',async({page})=>{
  await setup(page)
  await button(page,'Ayah 7').click()
  await button(page,'Bookmark this ayah').click()
  await button(page,'Review').click()
  await page.getByText('Practice this again').first().click()
  await expect(page.locator('.ayah')).toHaveCount(1)
  await expect(page.locator('#ayah-7')).toBeVisible()
})
