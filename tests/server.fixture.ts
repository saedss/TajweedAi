import type { Store } from '../server/store.ts'
import type { Report } from '../server/schema.ts'

// The in-memory repository exists only in tests. Production requires migrated PostgreSQL.
export class TestStore implements Store {
  guests = new Map<string, number>()
  sessions = new Map<string, Report>()
  async available() {
    return true
  }
  async expires(owner: string) {
    return this.guests.get(owner)
  }
  async createGuest(owner: string, expires: number) {
    this.guests.set(owner, expires)
  }
  async create(owner: string, report: Report) {
    this.sessions.set(owner + report.id, structuredClone(report))
  }
  async update(owner: string, report: Report) {
    await this.create(owner, report)
  }
  async list(owner: string) {
    return structuredClone([...this.sessions].filter(([key]) => key.startsWith(owner)).map(([, s]) => s))
  }
  async get(owner: string, id: string) {
    return structuredClone(this.sessions.get(owner + id))
  }
  async remove(owner: string, id: string) {
    return this.sessions.delete(owner + id)
  }
  async logout(owner: string) {
    this.guests.delete(owner)
    for (const s of await this.list(owner)) await this.remove(owner, s.id)
  }
  async sweep() {}
  async close() {}
}
