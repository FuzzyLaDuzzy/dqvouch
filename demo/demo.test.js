// demo.js in Node, with the few browser globals it uses stubbed: the routes that keep state between requests.
import { test } from 'node:test'
import assert from 'node:assert/strict'

const target = new EventTarget()
globalThis.window = globalThis
globalThis.addEventListener = target.addEventListener.bind(target)
globalThis.location = { hash: '#/new' }
globalThis.history = { replaceState: (state, title, url) => { location.hash = url } }
globalThis.document = { addEventListener() {} }
globalThis.fetch = async () => { throw new Error('only /api/ requests in these tests') }
let now = Date.now()
Date.now = () => now
await import('./demo.js')

const call = async (method, path, body) => {
  const r = await window.fetch(path, { method, body: body === undefined ? undefined : JSON.stringify(body) })
  return [r.status, await r.json()]
}
const { settings } = (await call('GET', '/api/settings'))[1]
const example = { database: settings.database, sql_dir: settings.sql_dir || null, model: settings.model, provider: settings.provider }
const newRun = async () => (await call('POST', '/api/runs', example))[1].id

test('a stage nobody watched to the end does not block the next run', async () => {
  const a = await newRun()
  assert.equal((await call('POST', `/api/runs/${a}/stages/context`, {}))[0], 202)
  now += 60_000 // the visitor went to New run while it ran; its time is long over
  const b = await newRun()
  assert.equal((await call('POST', `/api/runs/${b}/stages/context`, {}))[0], 202)
})

test('Back to a run that a reload forgot goes to a new run', async () => {
  const kept = await newRun()
  location.hash = `#/run/${kept}/context`
  target.dispatchEvent(new Event('hashchange'))
  assert.equal(location.hash, `#/run/${kept}/context`)
  location.hash = '#/run/20200101-000000/review'
  target.dispatchEvent(new Event('hashchange'))
  assert.equal(location.hash, '#/new')
})

test('Test connection checks only the database', async () => {
  const [, ok] = await call('POST', '/api/connection/test', { database: example.database })
  assert.equal(ok.ok, true)
  const [, wrong] = await call('POST', '/api/connection/test', { database: { ...example.database, host: 'db.example.com' } })
  assert.equal(wrong.ok, false)
})
