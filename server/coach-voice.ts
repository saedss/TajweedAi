import { constants } from 'node:fs'
import { lstat, open } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'

const profile = z.strictObject({
  id: z.string().regex(/^voice_[A-Za-z0-9_-]{1,250}$/),
  prompt: z
    .string()
    .max(4096)
    .refine((text) => text.trim().length > 0 && !text.includes('\0')),
})
export type CoachVoice = Readonly<z.infer<typeof profile>>

async function inspect(path: string) {
  try {
    return await lstat(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
}

// Load once on the Mac launcher path. Only a genuinely absent profile selects
// the built-in voice. Never surface filesystem paths or parser error details.
export async function readCoachVoice(home = homedir()): Promise<CoachVoice | undefined> {
  try {
    const uid = process.getuid!()
    const directory = join(home, '.riwaq')
    const parent = await inspect(directory)
    if (!parent) return undefined
    if (!parent.isDirectory() || parent.uid !== uid || (parent.mode & 0o7777) !== 0o700) throw Error()

    const path = join(directory, 'fusha-voice.json')
    const file = await inspect(path)
    if (!file) return undefined
    if (!file.isFile() || file.uid !== uid) throw Error()
    const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    try {
      const info = await handle.stat()
      if (
        !info.isFile() ||
        info.uid !== uid ||
        info.dev !== file.dev ||
        info.ino !== file.ino ||
        info.nlink !== 1 ||
        (info.mode & 0o7777) !== 0o600 ||
        info.size > 32 * 1024
      )
        throw Error()
      const json = new TextDecoder('utf-8', { fatal: true }).decode(await handle.readFile())
      return Object.freeze(profile.parse(JSON.parse(json)))
    } finally {
      await handle.close()
    }
  } catch {
    throw new Error('coach-voice-unavailable')
  }
}
