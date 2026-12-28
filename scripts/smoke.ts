// Paid checks are deliberately separate from npm test. No captured audio.
import { randomUUID } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import type { Session } from '../shared/events.ts'
import { createNabr } from '../server/providers/nabr.ts'
import { TutorService } from '../server/providers/live.ts'
import { wav } from '../web/src/pcm.ts'

const session: Session = {
  id: randomUUID(),
  attemptId: randomUUID(),
  mode: 'learn',
  language: 'en',
  surah: 1,
  from: 7,
  to: 7,
}
async function nabr() {
  const apiKey = process.env.NABR_API_KEY?.trim()
  if (!apiKey || process.env.NABR_PRIVACY_CONFIRMED !== 'true') throw new Error('configuration')
  let ended = false
  let failed = false
  const provider = createNabr(session, {
    apiKey,
    privacyConfirmed: true,
    onEvent: () => {},
    onEnded: () => {
      ended = true
    },
    onError: () => {
      failed = true
    },
  })
  try {
    await provider.start()
    const silence = new Uint8Array(wav([new Int16Array(3200)]))
    for (let i = 0; i < 5 && !failed; i++) {
      await wait(200)
      provider.audio(silence)
    }
    await provider.finish()
    if (!ended || failed) throw new Error('no-ack')
    console.log(
      'Nabr acknowledged start and reset around one second of digital silence. No grading tested.',
    )
  } finally {
    provider.dispose()
  }
}

declare global {
  interface Window {
    smokePeer: RTCPeerConnection
    smokeReady: Promise<void>
    smokeClosed: Promise<void>
  }
}

async function live() {
  const apiKey = process.env.OPENAI_API_KEY?.trim()
  if (!apiKey) throw new Error('configuration')
  const { chromium } = await import('@playwright/test')
  const browser = await chromium.launch()
  const service = new TutorService({ apiKey, model: process.env.OPENAI_LIVE_MODEL || undefined })
  try {
    const page = await browser.newPage()
    const offer = await page.evaluate(async () => {
      // Only negotiate an audio transceiver. No getUserMedia or physical device.
      const pc = (window.smokePeer = new RTCPeerConnection())
      pc.addTransceiver('audio', { direction: 'sendrecv' })
      const events = pc.createDataChannel('oai-events')
      const receive = (type: string) =>
        new Promise<void>((resolve) => {
          events.addEventListener('message', (e) => {
            if (JSON.parse(e.data).type === type) resolve()
          })
        })
      window.smokeReady = receive('session.started')
      window.smokeClosed = receive('session.closed')
      await pc.setLocalDescription(await pc.createOffer())
      if (pc.iceGatheringState !== 'complete')
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, 3000)
          pc.onicegatheringstatechange = () => {
            if (pc.iceGatheringState === 'complete') {
              clearTimeout(timer)
              resolve()
            }
          }
        })
      return pc.localDescription!.sdp
    })
    const { sdp } = await service.open(session, offer)
    await page.evaluate(async (answer) => {
      await window.smokePeer.setRemoteDescription({ type: 'answer', sdp: answer })
      await Promise.race([window.smokeReady, new Promise((_, reject) => setTimeout(reject, 15000))])
    }, sdp)
    service.close(session.id)
    await page.evaluate(async () => {
      await Promise.race([window.smokeClosed, new Promise((_, reject) => setTimeout(reject, 5000))])
      window.smokePeer.close()
    })
    console.log('GPT-Live WebRTC started and closed. No microphone, speech or delegated tools tested.')
  } finally {
    service.close(session.id)
    await browser.close()
  }
}

const [provider, confirmation] = process.argv.slice(2)
if (!['nabr', 'live'].includes(provider) || confirmation !== '--confirm') {
  console.error('Paid provider smoke check skipped. Select nabr or live and explicitly pass --confirm.')
  process.exitCode = 2
} else {
  try {
    await (provider === 'nabr' ? nabr() : live())
  } catch {
    console.error(
      'Smoke check failed. Verify provider configuration, privacy confirmation, local setup and quota.',
    )
    process.exitCode = 1
  }
}
