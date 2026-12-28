// Optional because some CI hosts disable even local ICE. No vendor or mic.
// node --import tsx --test tests/live.loopback.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chromium, webkit } from '@playwright/test'
import { build } from 'esbuild'

for (const engine of [chromium, webkit]) {
  test(
    engine.name() + ' routes real local WebRTC audio through a muted sink and a checked clip',
    async (t) => {
      const browser = await engine.launch()
      t.after(() => browser.close())
      const { outputFiles } = await build({
        entryPoints: ['web/src/live.ts'],
        write: false,
        bundle: true,
        format: 'iife',
        globalName: 'cueClient',
      })
      const page = await browser.newPage()
      await page.route('http://127.0.0.1:5196/virtual', (route) =>
        route.fulfill({ contentType: 'text/html', body: '<button>Test</button>' }),
      )
      await page.goto('http://127.0.0.1:5196/virtual')
      await page.addScriptTag({ content: outputFiles[0].text })
      await page.addScriptTag({
        content: `
      window.states=[]
      window.clips=0
      window.unsafe=false
      Object.defineProperty(MediaDevices.prototype,'getUserMedia',{value:()=>{window.unsafe=true;throw Error()}})
      const play=HTMLMediaElement.prototype.play
      HTMLMediaElement.prototype.play=function(){
        if(!this.muted||this.volume!==0){window.unsafe=true;return Promise.reject()}
        return play.call(this)
      }
      const makePlayer=AudioContext.prototype.createBufferSource
      AudioContext.prototype.createBufferSource=function(){
        const source=makePlayer.call(this)
        const connect=source.connect.bind(source)
        source.connect=()=>{
          window.clips++
          const mute=this.createGain()
          mute.gain.value=0
          mute.connect(this.destination)
          return connect(mute)
        }
        return source
      }
      const text='ملاحظة مبدئية من نَبْر. راجع موضع المدّ.'
      const remote=new RTCPeerConnection({iceServers:[]})
      window.fetch=async(url,args)=>{
        if(args.method==='DELETE'){remote.close();return new Response(null,{status:204})}
        const payload=JSON.parse(args.body)
        if(payload.cueSeq!==12)throw Error()
        const ctx=new AudioContext()
        await ctx.resume()
        const output=ctx.createMediaStreamDestination()
        const oscillator=ctx.createOscillator()
        oscillator.connect(output)
        remote.ondatachannel=event=>{
          const channel=event.channel
          const start=()=>{
            channel.send(JSON.stringify({type:'session.started'}))
            oscillator.start(ctx.currentTime+0.25)
            oscillator.stop(ctx.currentTime+0.9)
            setTimeout(()=>channel.send(JSON.stringify({type:'session.output_transcript.delta',delta:text})),500)
          }
          if(channel.readyState==='open')start()
          else channel.onopen=start
        }
        await remote.setRemoteDescription({type:'offer',sdp:payload.sdp})
        remote.addTrack(output.stream.getTracks()[0],output.stream)
        await remote.setLocalDescription(await remote.createAnswer())
        if(remote.iceGatheringState!=='complete')await new Promise(resolve=>{
          const timeout=setTimeout(resolve,2000)
          remote.onicegatheringstatechange=()=>{
            if(remote.iceGatheringState==='complete'){clearTimeout(timeout);resolve()}
          }
        })
        return Response.json({sdp:remote.localDescription.sdp})
      }
      document.querySelector('button').onclick=()=>window.cueClient.startTutor({
        sessionId:'s',attemptId:'a',cueSeq:12,cueText:text,active:()=>true,onAction:()=>{},onStatus:s=>window.states.push(s)
      })
    `,
      })
      await page.getByRole('button').click()
      await page.waitForFunction("['error','closed'].includes(window.states.at(-1))", null, {
        timeout: 20000,
      })
      assert.deepEqual(await page.evaluate('[window.states,window.clips,window.unsafe]'), [
        ['connecting', 'speaking', 'closed'],
        1,
        false,
      ])
    },
  )
}
