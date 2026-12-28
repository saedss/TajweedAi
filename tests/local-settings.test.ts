import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import Fastify from 'fastify'
import { buildApp } from '../server/app.ts'
import {
  registerLocalSettings,
  type LocalSettings,
  type SettingsStore,
} from '../server/local-settings.ts'

const host = '127.0.0.1:8788'
const url = '/api/v1/local-settings'
const headers = {
  host,
  origin: 'http://' + host,
  'x-riwaq-settings': '1',
  'sec-fetch-site': 'same-origin',
  'sec-fetch-dest': 'empty',
  'content-type': 'application/json',
}

function fixture(t: TestContext, fail = false) {
  const app = Fastify()
  const state: { value: LocalSettings; changes: LocalSettings[]; reads: number; writes: number } = {
    value: { privacy: false },
    changes: [],
    reads: 0,
    writes: 0,
  }
  const store: SettingsStore = {
    async read() {
      state.reads++
      if (fail) throw new Error('sensitive-diagnostic-must-be-discarded')
      return { ...state.value }
    },
    async write(value) {
      state.writes++
      state.value = { ...value }
    },
    async clear() {
      state.writes++
      state.value = { privacy: false }
    },
  }
  // Only the test transport has a simulated local address. The real route
  // inspects Node's socket, independently of Fastify's proxy settings.
  const binding = { address: '127.0.0.1', port: 8788 }
  app.addHook('onRequest', async (req) => {
    Object.defineProperties(req.raw.socket, {
      localAddress: { value: binding.address, configurable: true },
      localPort: { value: binding.port, configurable: true },
    })
  })
  registerLocalSettings(
    app,
    (value) => {
      state.changes.push(value)
    },
    store,
  )
  app.get('/', (_, reply) => reply.type('text/html').send('<title>Fixture</title>'))
  t.after(() => app.close())
  const post = (payload: object | string, overrides: Record<string, string> = {}) =>
    app.inject({
      method: 'POST',
      url,
      headers: { ...headers, ...overrides },
      payload,
      remoteAddress: '127.0.0.1',
    })
  const get = () =>
    app.inject({
      method: 'GET',
      url,
      headers: { host, 'x-riwaq-settings': '1', 'sec-fetch-site': 'same-origin' },
      remoteAddress: '127.0.0.1',
    })
  return { app, state, binding, post, get }
}

test('settings are unavailable on the ordinary API', async (t) => {
  const app = await buildApp({ staticRoot: false })
  t.after(() => app.close())
  assert.equal((await app.inject({ url, headers })).statusCode, 404)
  assert.equal(
    (await app.inject({ method: 'POST', url, headers, payload: { clear: true } })).statusCode,
    404,
  )
})

test('local-only origin, browser metadata and transport checks run before credential access', async (t) => {
  const { app, state, binding, post } = fixture(t)
  const page = await app.inject('/')
  assert.equal(page.headers['x-frame-options'], 'DENY')
  assert.match(String(page.headers['content-security-policy']), /frame-ancestors 'none'/)
  const blocked: Record<string, string>[] = [
    { host: 'localhost:8788' },
    { host: '127.0.0.1:5173' },
    { origin: '' },
    { origin: 'http://127.0.0.1:5173' },
    { origin: 'null' },
    { 'sec-fetch-site': 'same-site' },
    { 'sec-fetch-site': 'cross-site' },
    { 'x-riwaq-settings': '' },
    { 'sec-fetch-dest': 'iframe' },
    { 'x-forwarded-for': '127.0.0.1' },
    { 'x-forwarded-host': host },
    { forwarded: 'for=127.0.0.1' },
    { via: 'proxy' },
  ]
  for (const override of blocked) {
    assert.equal((await post({ clear: true }, override)).statusCode, 403)
  }
  const remote = await app.inject({ url, headers, remoteAddress: '192.0.2.1' })
  assert.equal(remote.statusCode, 403)
  const query = await app.inject({ url: url + '?nabr=secret', headers, remoteAddress: '127.0.0.1' })
  assert.equal(query.statusCode, 403)
  assert.ok(!query.body.includes('secret'))
  binding.port = 8787
  assert.equal((await post({ clear: true })).statusCode, 403)
  binding.port = 8788
  binding.address = '192.0.2.1'
  assert.equal((await post({ clear: true })).statusCode, 403)
  assert.equal(state.reads + state.writes, 0)
})

test('invalid, ambiguous or malformed edits are never reflected or persisted', async (t) => {
  const { post, state } = fixture(t)
  for (const body of [
    { nabr: 'sensitive' },
    { nabr: 'sensitive', privacy: false },
    { openai: 'sensitive', extra: true },
    { openai: 'sensitive', clear: true },
    { privacy: 'true' },
    { openai: 'sensitive\nvalue' },
    { openai: 'sensitive' + 'x'.repeat(2049) },
    { openai: 'sensitive' + 'x'.repeat(9000) },
    '{"openai":"sensitive", "privacy":',
  ]) {
    const reply = await post(body)
    assert.equal(reply.statusCode, 400)
    assert.doesNotMatch(reply.body, /sensitive/)
    assert.equal(reply.headers['cache-control'], 'no-store')
  }
  const text = await post('sensitive', { 'content-type': 'text/plain' })
  assert.equal(text.statusCode, 415)
  assert.equal(state.reads + state.writes, 0)
})

test('updates remain private, preserve blanks, serialize edits and clear all', async (t) => {
  const { post, get, state } = fixture(t)
  assert.deepEqual((await get()).json(), { nabr: false, tutor: false, privacy: false })
  const first = await post({ nabr: '  fake-nabr  ', privacy: true })
  assert.deepEqual(first.json(), { nabr: true, tutor: false, privacy: true })
  assert.deepEqual(state.value, { nabr: 'fake-nabr', privacy: true })
  const next = await post({ openai: 'fake-openai', nabr: '  ' })
  assert.deepEqual(next.json(), { nabr: true, tutor: true, privacy: true })
  assert.deepEqual(state.value, { nabr: 'fake-nabr', openai: 'fake-openai', privacy: true })
  assert.equal((await post({ nabr: 'new-key' })).statusCode, 400)
  assert.deepEqual((await post({ privacy: false })).json(), { nabr: true, tutor: true, privacy: false })
  await Promise.all([post({ nabr: 'replacement', privacy: true }), post({ openai: 'another' })])
  assert.deepEqual(state.changes.at(-1), { nabr: 'replacement', openai: 'another', privacy: true })
  assert.deepEqual((await get()).json(), { nabr: true, tutor: true, privacy: true })
  assert.deepEqual((await post({ clear: true })).json(), { nabr: false, tutor: false, privacy: false })
  assert.deepEqual(state.value, { privacy: false })
  assert.deepEqual(state.changes.at(-1), { privacy: false })
})

test('keychain errors yield a generic response without provider data or diagnostics', async (t) => {
  const { post, get, state } = fixture(t, true)
  for (const reply of [await get(), await post({ openai: 'sensitive-value' })]) {
    assert.equal(reply.statusCode, 503)
    assert.deepEqual(reply.json(), { error: 'unavailable' })
  }
  assert.equal(state.writes, 0)
})
