import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { build } from 'vite'
import { chromium, webkit } from '@playwright/test'
import { buildApp } from '../server/app.ts'
import { TestStore } from './server.fixture.ts'
import { wav } from '../web/src/pcm.ts'

test('browser client, Fastify, HttpOnly cookie, stream and history',async t => {
  const root = await mkdtemp(resolve(tmpdir(),'riwaq-api-'))
  t.after(() => rm(root,{recursive:true,force:true}))
  await build({configFile:false,logLevel:'silent',build:{
    outDir:root,lib:{entry:resolve('tests/server.browser.client.ts'),formats:['es'],fileName:()=> 'client.js'}
  }})
  await writeFile(resolve(root,'index.html'),'<title>Client integration test</title>')
  const app = await buildApp({
    store:new TestStore(),privacyConfirmed:true,staticRoot:root,
    assessment:(session,handlers) => ({
      start:async()=>{},finish:async()=>{},dispose(){},boundary(){},
      audio() {
        handlers.onEvent({
          v:1,sessionId:session.id,attemptId:session.attemptId,seq:1,timeMs:200,
          location:{surah:1,ayah:1,word:1},provider:'nabr',observation:'aligned',
          pause:'unknown',evidence:{code:'confirmed'},decision:'track',reason:'position-only'
        })
      }
    })
  })
  const host = await app.listen({port:0,host:'127.0.0.1'})
  t.after(() => app.close())
  for (const browserType of [chromium,webkit]) await t.test(browserType.name(),async () => {
    const browser = await browserType.launch()
    try {
      const page = await browser.newPage()
      await page.goto(host)
      const result = await page.evaluate(async samples => {
        const path = './client.js'
        const client:typeof import('./server.browser.client.ts') = await import(path)
        return client.run(samples)
      },[...new Uint8Array(wav([new Int16Array(3200)]))])
      assert.equal(result.seen,'aligned')
      assert.equal(result.finished.durationMs,200)
      assert.equal(result.finished.attempts.length,2)
      assert.equal(result.finished.events.length,0)
      assert.deepEqual(result.history,[result.finished])
      assert.equal(result.count,0)
      assert.equal(result.hidden,true)
    } finally { await browser.close() }
  })
})
