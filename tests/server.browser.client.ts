import { api, type Session } from '../contracts/client.ts'

export async function run(samples: number[]) {
  const initial = await api.start({
    surah: 1,
    from: 1,
    to: 7,
    mode: 'ayah',
    language: 'ar',
    consent: true,
  })
  const seen = await new Promise<string>((ok, reject) => {
    const socket = api.stream(initial, {
      ready: () => {
        socket.pause()
        socket.send(new Uint8Array(samples).buffer)
        socket.resume()
        socket.send(new Uint8Array(samples).buffer)
      },
      event: (event) => ok(event.observation),
      lost: () => reject(new Error('Unexpected disconnect')),
    })
    setTimeout(() => reject(new Error('No server event')), 5000)
  })
  const next: Session = await api.retry(initial, 7)
  const finished = await api.finish(next)
  const history = await api.history()
  await api.delete(initial.id)
  const count = (await api.history()).length
  await api.logout()
  return { seen, finished, history, count, hidden: document.cookie === '' }
}
