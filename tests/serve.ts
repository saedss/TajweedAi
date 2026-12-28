import { buildApp } from '../server/app.ts'
const app = await buildApp()
await app.listen({ host: '127.0.0.1', port: 5194 })
