// node --test demo/ : the demo's replay of the recorded run, without a browser.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  DEMO_ONLY, EXPORT_NOTE, TABLES, VALUES_EDITED, compare, contextError, createRunError, exportText, historyEntry,
  jobAt, resultsFor, reviewResponse, startHash,
} from './replay.js'

const DB = { engine: 'postgres', host: 'localhost', port: 15432, user: 'dq_reader', database: 'dqvouch',
  schemas: ['landing', 'staging', 'analytic'] }
const spec = (id, extra = {}) => ({ id, asset: 'staging.orders', title: id, status: 'confirmed', _display: { x: 1 },
  assertion: { type: 'row_predicate', condition: { op: 'in', column: 'status', values: ['a', 'b'] } },
  threshold: { operator: 'less_than_or_equal', value: 0 }, ...extra })
const metric = { id: 'm1', check_id: 'completeness:orders', metric: 'null_rate', operator: 'less_than_or_equal',
  value: 0.5, asset: 'staging.orders', status: 'confirmed' }
const row = (check_id, extra = {}) => ({ check_id, verdict: 'fail', observed: 4, error: null, expected: 'status IN (a, b)',
  threshold: { operator: 'less_than_or_equal', value: 0 }, description: 'd', sql: `SELECT ${check_id};`, ...extra })
const rec = {
  info: { settings: { database: DB, sql_dir: 'examples/orders/sql', model: 'gemini-3.5-flash-lite', provider: 'gemini' } },
  stages: {
    context: { seconds: 3, messages: [], data: { asset_contexts: { 'staging.orders': {}, 'analytic.fact_orders': {} } } },
    tests: { seconds: 9, messages: [], data: { test_specifications: [spec('t1'), spec('t2'), spec('t3'), spec('t4')],
      metric_thresholds: [metric] } },
    results: { seconds: 5, messages: [], data: { sql: 'all of it', seconds: 5, rows: [
      row('t1'), row('t2', { verdict: 'pass', observed: 0 }), row('t3', { verdict: 'error', observed: null, error: 'boom' }),
      row('m1', { verdict: 'pass', observed: 0.1, expected: 'less_than_or_equal 0.5', sql: '',
        threshold: { metric: 'null_rate', operator: 'less_than_or_equal', value: 0.5 },
        description: "Confirms profiling check 'completeness:orders' metric 'null_rate' stays less_than_or_equal 0.5." }),
    ] } },
  },
  review: { rejected: [{ scope: 't4', reason: 'threshold has no evidence', detail: 'staging.orders' },
    { scope: 'tX', reason: 'excluded during specialist review', detail: 'x' }], metric_thresholds_rejected: [] },
  export: 'SELECT 1;\n',
}
const payload = (specs, thresholds = [metric]) => ({ test_specifications: specs, metric_thresholds: thresholds, undecided: [] })

test('compare works like render_sql._compare', () => {
  assert.equal(compare(3, 'less_than_or_equal', 5), true)
  assert.equal(compare('3', 'equals', 3), true)
  assert.equal(compare('abc', 'equals', 1), null)
  assert.equal(compare(null, 'equals', 0), null)
  assert.equal(compare(3, 'about', 3), null)
})

test('a stage runs 2 to 4 seconds, its recorded messages in proportion', () => {
  const long = { seconds: 60, messages: [[0, 'first'], [30, 'second']] }
  assert.deepEqual(jobAt('tests', long, 1000, 1000), { status: 'running', message: 'first' })
  assert.deepEqual(jobAt('tests', long, 1000, 3500), { status: 'running', message: 'second' })
  assert.deepEqual(jobAt('tests', long, 1000, 5000), { status: 'done', message: 'tests finished' })
  assert.equal(jobAt('context', { seconds: 0.5, messages: [] }, 0, 1999).status, 'running')
  assert.equal(jobAt('context', { seconds: 0.5, messages: [] }, 0, 2000).status, 'done')
})

test('a new run must be the recorded example', () => {
  const body = { database: { ...DB }, sql_dir: 'examples/orders/sql', model: 'gemini-3.5-flash-lite', provider: 'gemini' }
  assert.equal(createRunError(rec, body), null)
  assert.equal(createRunError(rec, { ...body, sql_dir: null }), DEMO_ONLY) // no SQL: no guarantees from the example's
  assert.equal(createRunError(rec, { ...body, sql_dir: 'C:\\mine\\sql' }), DEMO_ONLY)
  assert.equal(createRunError(rec, { ...body, database: { ...DB, host: 'db.example.com' } }), DEMO_ONLY)
  assert.equal(createRunError(rec, { ...body, database: { ...DB, schemas: ['landing'] } }), DEMO_ONLY)
  assert.equal(createRunError(rec, { ...body, database: { ...DB, user: 'me' } }), DEMO_ONLY)
  assert.equal(createRunError(rec, { ...body, model: 'gemini-pro' }), DEMO_ONLY)
})

test('the context runs on all the example tables only', () => {
  assert.equal(contextError(rec, {}), null)
  assert.equal(contextError(rec, { tables: ['analytic.fact_orders', 'staging.orders'] }), null)
  assert.equal(contextError(rec, { tables: ['staging.orders'] }), TABLES)
})

test('the review keeps the confirmed tests, reports the excluded and the ones the server refused', () => {
  const r = reviewResponse(rec, payload([spec('t1'), spec('t2', { status: 'excluded' }), spec('t4')]))
  assert.deepEqual(r.test_specifications.map((s) => s.id), ['t1'])
  assert.equal('_display' in r.test_specifications[0], false)
  assert.deepEqual(r.rejected.map((x) => [x.scope, x.reason]),
    [['t2', 'excluded during specialist review'], ['t4', 'threshold has no evidence']])
  assert.deepEqual(r.metric_thresholds.map((t) => t.id), ['m1'])
  assert.equal(r.reviewed_in, 'interface')
})

test('the results follow the review: decisions, edited limits, edited value lists', () => {
  const edited = spec('t1', { threshold: { operator: 'less_than_or_equal', value: 10 } })
  const values = spec('t2', { assertion: { type: 'row_predicate', condition: { op: 'in', column: 'status', values: ['a'] } } })
  const looser = { ...metric, value: 0.05 }
  const res = resultsFor(rec, reviewResponse(rec, payload([edited, values, spec('t3', { status: 'excluded' })], [looser])))
  const by = Object.fromEntries(res.rows.map((r) => [r.check_id, r]))
  assert.deepEqual(Object.keys(by), ['t1', 't2', 'm1'])
  assert.equal(by.t1.verdict, 'pass')
  assert.equal(by.t1.threshold.value, 10)
  assert.equal(by.t2.verdict, 'error')
  assert.equal(by.t2.error, VALUES_EDITED)
  assert.equal(by.t2.observed, null)
  assert.equal(by.t2.sql, '') // it did not run
  assert.equal(by.m1.verdict, 'fail')
  assert.equal(by.m1.expected, 'less_than_or_equal 0.05')
  assert.match(by.m1.description, /stays less_than_or_equal 0\.05\.$/)
  assert.equal(res.sql, 'SELECT t1;')
  assert.equal(res.seconds, 5)
})

test('a test without a limit only observes; one that failed to run stays an error', () => {
  const res = resultsFor(rec, reviewResponse(rec, payload([spec('t1', { threshold: null }), spec('t3')], [])))
  assert.deepEqual(res.rows.map((r) => r.verdict), ['no_threshold', 'error'])
  assert.equal(res.rows[1].error, 'boom')
})

test('history entry, start address, export', () => {
  const res = resultsFor(rec, reviewResponse(rec, payload([spec('t1')], [])))
  assert.deepEqual(historyEntry(res, 'now'), { at: 'now', trigger: 'manual', seconds: 5, counts: { fail: 1 },
    verdicts: { t1: 'fail' }, observed: { t1: 4 } })
  for (const h of ['', '#', '#/', '#/run/20261210-101010/tests']) assert.equal(startHash(h), '#/new')
  assert.equal(startHash('#/new'), '#/new')
  assert.ok(exportText(rec).startsWith(EXPORT_NOTE + '\n'))
})
