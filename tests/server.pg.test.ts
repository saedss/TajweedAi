import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { Pool } from 'pg'
import { migrate } from '../server/migrate.ts'
import { PostgresStore } from '../server/store.ts'
import { Service, digest } from '../server/service.ts'

// Opt in via the directory containing initdb and pg_ctl. The test never connects
// to DATABASE_URL or an existing server. PostgreSQL only listens on a private socket.
const binaries = process.env.PG_BIN
test('ephemeral PostgreSQL migrations, durable report, isolation and deletion', async (t) => {
  if (!binaries) return t.skip('Set PG_BIN to the directory containing initdb and pg_ctl')
  const dir = mkdtempSync('/tmp/riwaq-pg-')
  const data = join(dir, 'cluster')
  const run = (name: string, ...args: string[]) =>
    execFileSync(join(binaries, name), args, { stdio: 'pipe', timeout: 20_000 })
  let running = false
  try {
    run(
      'initdb',
      '-D',
      data,
      '-U',
      'riwaq',
      '--encoding=UTF8',
      '--locale=C',
      '--auth-local=trust',
      '--auth-host=reject',
    )
    run(
      'pg_ctl',
      '-D',
      data,
      '-l',
      join(dir, 'postgres.log'),
      '-o',
      "-c listen_addresses='' -k " + dir,
      '-w',
      'start',
    )
    running = true
    const connectionString = 'postgresql://riwaq@localhost/postgres?host=' + encodeURIComponent(dir)
    const pool = new Pool({ connectionString })
    const store = new PostgresStore(connectionString)
    try {
      assert.equal(await store.available(), false)
      await migrate(pool)
      await migrate(pool)
      assert.equal(await store.available(), true)
      const service = new Service({
        store,
        privacyConfirmed: true,
        assessment: () => {
          throw Error('No network')
        },
      })
      try {
        const { cookie, report } = await service.start({
          surah: 1,
          from: 1,
          to: 7,
          mode: 'ayah',
          language: 'en',
          consent: true,
        })
        assert.ok(cookie)
        const owner = digest(cookie)
        assert.ok(await store.expires(owner))
        const other = digest('different-guest')
        await store.createGuest(other, Date.now() + 10000)
        assert.equal(await store.get(other, report.id), undefined)
        assert.equal(await store.remove(other, report.id), false)
        await assert.rejects(store.update(other, report))
        const retry = await service.transition(owner, report.id, report.attemptId, 7)
        const done = await service.transition(owner, report.id, retry.attemptId)
        assert.deepEqual((await store.list(owner))[0], done)
        assert.equal(done.attempts[1].previousId, report.attemptId)
        await service.logout(owner)
        assert.equal(await store.get(owner, report.id), undefined)
        assert.equal((await pool.query('SELECT * FROM riwaq_session')).rowCount, 0)
        await store.createGuest(digest('expired'), Date.now() - 1)
        await store.sweep()
        assert.equal((await pool.query('SELECT * FROM riwaq_guest')).rowCount, 1)
      } finally {
        await service.shutdown()
      }
    } finally {
      await pool.end()
    }
  } finally {
    if (running) run('pg_ctl', '-D', data, '-m', 'fast', '-w', 'stop')
    rmSync(dir, { recursive: true, force: true })
  }
})
