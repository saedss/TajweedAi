// Explicit Mac-only smoke test. Never opens or modifies the launcher's real item.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmod, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { disposableKeychain } from '../server/local-settings.ts'

test('isolated generic-password item survives helper restarts and supports deletion', async () => {
  assert.equal(process.platform, 'darwin')
  const directory = await mkdtemp(join(tmpdir(), 'riwaq-local-test-'))
  const helper = join(directory, 'riwaq-keychain')
  try {
    execFileSync('/usr/bin/xcrun', ['swiftc', '-O', 'server/keychain.swift', '-o', helper])
    await chmod(helper, 0o700)
    const vault = disposableKeychain(helper)
    try {
      assert.deepEqual(await vault.read(), { privacy: false })
      const value = { nabr: 'fixture-a', openai: 'fixture-b', privacy: true }
      await vault.write(value)
      assert.deepEqual(await vault.read(), value)
      await vault.write({ ...value, privacy: false })
      assert.deepEqual(await vault.read(), { ...value, privacy: false })
      await vault.clear()
      assert.deepEqual(await vault.read(), { privacy: false })
    } finally {
      await vault.clear()
    }
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
