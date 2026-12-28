import { readFile, readdir } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { config } from 'dotenv'
import { Pool } from 'pg'

export async function migrate(pool: Pool) {
  const sqlRoot = new URL('./migrations/', import.meta.url)
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query('SELECT pg_advisory_xact_lock(521852)')
    await client.query(
      'CREATE TABLE IF NOT EXISTS riwaq_migrations (file text PRIMARY KEY, applied_at timestamptz DEFAULT now())',
    )
    for (const name of (await readdir(sqlRoot)).filter((name) => name.endsWith('.sql')).sort()) {
      const { rowCount } = await client.query('SELECT 1 FROM riwaq_migrations WHERE file=$1', [name])
      if (rowCount) continue
      await client.query(await readFile(new URL(name, sqlRoot), 'utf8'))
      await client.query('INSERT INTO riwaq_migrations (file) VALUES ($1)', [name])
    }
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  config({ quiet: true })
  if (!process.env.DATABASE_URL) throw new Error('Set DATABASE_URL before running migrations.')
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5000 })
  try {
    await migrate(pool)
    console.log('Applied session migrations.')
  } catch {
    console.error('Migration failed. Check database access and privileges.')
    process.exitCode = 1
  } finally {
    await pool.end()
  }
}
