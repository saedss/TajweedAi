import { Pool } from 'pg'
import type { Report } from './schema.ts'

/** All methods, including writes, require the cookie digest. No lookup by session ID alone. */
export interface Store {
  available(): Promise<boolean>
  expires(owner: string): Promise<number | undefined>
  createGuest(owner: string, expires: number): Promise<void>
  logout(owner: string): Promise<void>
  list(owner: string): Promise<Report[]>
  get(owner: string, id: string): Promise<Report | undefined>
  create(owner: string, report: Report): Promise<void>
  update(owner: string, report: Report): Promise<void>
  remove(owner: string, id: string): Promise<boolean>
  sweep(): Promise<void>
  close(): Promise<void>
}

export class PostgresStore implements Store {
  private readonly db: Pool
  constructor(connectionString: string) {
    this.db = new Pool({
      connectionString,
      max: 8,
      connectionTimeoutMillis: 2000,
      statement_timeout: 4000,
      query_timeout: 5000,
    })
    this.db.on('error', () => console.error('Database pool connection interrupted.'))
  }
  async available() {
    try {
      await this.db.query('SELECT 1 FROM riwaq_guest JOIN riwaq_session USING(owner_hash) LIMIT 0')
      return true
    } catch {
      return false
    }
  }
  async expires(owner: string) {
    const { rows } = await this.db.query(
      'SELECT expires_at FROM riwaq_guest WHERE owner_hash=$1 AND expires_at>now()',
      [owner],
    )
    return rows[0]?.expires_at.getTime() as number | undefined
  }
  async createGuest(owner: string, expires: number) {
    await this.db.query('INSERT INTO riwaq_guest VALUES ($1, $2)', [owner, new Date(expires)])
  }
  async logout(owner: string) {
    await this.db.query('DELETE FROM riwaq_guest WHERE owner_hash=$1', [owner])
  }
  async list(owner: string): Promise<Report[]> {
    const { rows } = await this.db.query(
      `
      SELECT report FROM riwaq_session JOIN riwaq_guest USING(owner_hash)
      WHERE owner_hash=$1 AND expires_at>now() ORDER BY started_at DESC LIMIT 100`,
      [owner],
    )
    return rows.map((row) => row.report)
  }
  async get(owner: string, id: string): Promise<Report | undefined> {
    const { rows } = await this.db.query(
      `
      SELECT report FROM riwaq_session JOIN riwaq_guest USING(owner_hash)
      WHERE owner_hash=$1 AND id=$2 AND expires_at>now()`,
      [owner, id],
    )
    return rows[0]?.report
  }
  async create(owner: string, report: Report) {
    const { rowCount } = await this.db.query(
      `
      INSERT INTO riwaq_session (owner_hash, id, started_at, report)
      SELECT owner_hash, $2, $3, $4 FROM riwaq_guest WHERE owner_hash=$1 AND expires_at>now()`,
      [owner, report.id, report.startedAt, report],
    )
    if (rowCount !== 1) throw new Error('Guest session expired')
  }
  async update(owner: string, report: Report) {
    const { rowCount } = await this.db.query(
      `
      UPDATE riwaq_session s SET report=$3 FROM riwaq_guest g
      WHERE s.owner_hash=$1 AND s.id=$2 AND s.owner_hash=g.owner_hash AND g.expires_at>now()`,
      [owner, report.id, report],
    )
    if (rowCount !== 1) throw new Error('Session expired or removed')
  }
  async remove(owner: string, id: string) {
    const { rowCount } = await this.db.query(
      `
      DELETE FROM riwaq_session s USING riwaq_guest g
      WHERE s.owner_hash=$1 AND s.id=$2 AND s.owner_hash=g.owner_hash AND g.expires_at>now()`,
      [owner, id],
    )
    return rowCount === 1
  }
  async sweep() {
    await this.db.query('DELETE FROM riwaq_guest WHERE expires_at <= now()')
  }
  async close() {
    await this.db.end()
  }
}
