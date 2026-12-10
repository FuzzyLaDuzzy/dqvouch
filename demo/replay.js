// The demo's replay of the recorded run (recording.js), without the DOM: what the local server would answer, worked
// out from the recording and the visitor's decisions. demo.js wires it to the interface; replay.test.js tests it.

export const STAGES = ['context', 'dimensions', 'profiling', 'sql_rules', 'tests', 'review', 'results']
const INSTALL_IT = 'install dqvouch: pip install dqvouch'
export const DEMO_ONLY = `This demo runs the fictional orders example only. To use your own database or model, ${INSTALL_IT}`
export const TABLES = `In this demo the run uses all the example's tables. To choose tables, ${INSTALL_IT}`
export const INSTALL = 'Schedules and alerts run while dqvouch runs on your computer: pip install dqvouch'
export const VALUES_EDITED = 'This demo ran each test once, as proposed. A changed list of values needs dqvouch to run it: pip install dqvouch'
export const EXPORT_NOTE = '-- dqvouch live demo: the tests as dqvouch proposed them, before your review. Install dqvouch to export your own.'
const EXCLUDED = 'excluded during specialist review' // the server's reason for a test the person excluded

const COMPARATORS = {
  equals: (a, b) => a === b,
  not_equals: (a, b) => a !== b,
  less_than_or_equal: (a, b) => a <= b,
  greater_than_or_equal: (a, b) => a >= b,
  less_than: (a, b) => a < b,
  greater_than: (a, b) => a > b,
}
const toNumber = (v) => (v === null || v === undefined || typeof v === 'object' || String(v).trim() === '' ? NaN : Number(v))

// render_sql._compare: both as numbers, or null when either is not one
export function compare(observed, operator, value) {
  const a = toNumber(observed)
  const b = toNumber(value)
  const cmp = COMPARATORS[operator]
  return Number.isNaN(a) || Number.isNaN(b) || !cmp ? null : cmp(a, b)
}

export const demoSeconds = (seconds) => Math.min(4, Math.max(2, seconds))

// The job of a stage started at startedMs, as GET /api/runs/{id} reports it at nowMs.
export function jobAt(stage, recorded, startedMs, nowMs) {
  const total = demoSeconds(recorded.seconds) * 1000
  const elapsed = nowMs - startedMs
  if (elapsed >= total) return { status: 'done', message: `${stage} finished` }
  const scale = total / Math.max(recorded.seconds * 1000, 1)
  let message = `Starting ${stage}…`
  for (const [t, text] of recorded.messages) if (t * 1000 * scale <= elapsed) message = text
  return { status: 'running', message }
}

export function createRunError(recording, body) {
  const s = recording.info.settings
  const d = body?.database || {}
  const same = ['engine', 'host', 'user'].every((k) => d[k] === s.database[k])
    && Number(d.port) === Number(s.database.port) && (d.database || '') === (s.database.database || '')
    && JSON.stringify(d.schemas || []) === JSON.stringify(s.database.schemas)
    && (body.sql_dir || '') === (s.sql_dir || '') // the SQL guarantees are the example's
    && (body.model || s.model) === s.model && (body.provider || 'gemini') === (s.provider || 'gemini')
  return same ? null : DEMO_ONLY
}

export function contextError(recording, body) {
  if (!Array.isArray(body?.tables)) return null
  const all = Object.keys(recording.stages.context.data.asset_contexts || {})
  const same = body.tables.length === all.length && all.every((t) => body.tables.includes(t))
  return same ? null : TABLES
}

const withoutDisplay = (item) => Object.fromEntries(Object.entries(item).filter(([k]) => !k.startsWith('_')))

// POST /api/runs/{id}/stages/review: what pipeline.stage_review returns. A confirmed item the server refused when
// everything was confirmed is refused again, with its reason.
export function reviewResponse(recording, payload) {
  const refused = (list) => Object.fromEntries((list || []).filter((r) => r.reason !== EXCLUDED).map((r) => [r.scope, r]))
  const decide = (items, refusedById) => {
    const accepted = []
    const rejected = []
    for (const item of items || []) {
      if (item.status !== 'confirmed') rejected.push({ scope: item.id, reason: EXCLUDED, detail: item.asset })
      else if (refusedById[item.id]) rejected.push(refusedById[item.id])
      else accepted.push({ ...withoutDisplay(item), status: 'confirmed' })
    }
    return [accepted, rejected]
  }
  const [specs, rejected] = decide(payload.test_specifications, refused(recording.review.rejected))
  const [thresholds, thresholdsRejected] = decide(payload.metric_thresholds, refused(recording.review.metric_thresholds_rejected))
  return { reviewed_in: 'interface', undecided: payload.undecided || [], submitted: payload,
    test_specifications: specs, rejected, metric_thresholds: thresholds,
    metric_thresholds_rejected: thresholdsRejected, seconds: 0.01 }
}

const valueList = (spec) => {
  const c = spec?.assertion?.condition
  return c && ['in', 'not_in'].includes(c.op) ? JSON.stringify(c.values) : null
}

// GET /api/runs/{id}/stages/results after the review: each confirmed item's recorded row, judged with its limit now.
export function resultsFor(recording, review) {
  const recorded = Object.fromEntries(recording.stages.results.data.rows.map((r) => [r.check_id, r]))
  const proposed = Object.fromEntries(recording.stages.tests.data.test_specifications.map((s) => [s.id, s]))
  const judge = (row, threshold) => {
    if (row.error) return row
    if (!threshold) return { ...row, threshold: null, verdict: 'no_threshold' }
    const ok = compare(row.observed, threshold.operator, threshold.value)
    return { ...row, threshold, verdict: ok === null ? 'not_comparable' : ok ? 'pass' : 'fail' }
  }
  const rows = []
  for (const spec of review.test_specifications) {
    const row = recorded[spec.id]
    if (!row) continue
    if (valueList(spec) !== valueList(proposed[spec.id])) {
      rows.push({ ...row, verdict: 'error', observed: null, error: VALUES_EDITED, sql: '' })
    } else {
      rows.push(judge(row, spec.threshold || null))
    }
  }
  for (const t of review.metric_thresholds) {
    const row = recorded[t.id]
    if (!row) continue
    const limit = `${t.operator} ${t.value}`
    rows.push(judge({ ...row, expected: limit, description: String(row.description).replace(/stays \S+ \S+\.$/, `stays ${limit}.`) },
      { metric: t.metric, operator: t.operator, value: t.value }))
  }
  return { sql: rows.map((r) => r.sql).filter(Boolean).join('\n\n'), rows, seconds: recording.stages.results.data.seconds }
}

// One execution in the run's history, as pipeline.stage_results records it.
export function historyEntry(results, at) {
  const counts = {}
  for (const r of results.rows) counts[r.verdict] = (counts[r.verdict] || 0) + 1
  return { at, trigger: 'manual', seconds: results.seconds, counts,
    verdicts: Object.fromEntries(results.rows.map((r) => [r.check_id, r.verdict])),
    observed: Object.fromEntries(results.rows.map((r) => [r.check_id, r.observed])) }
}

// The runs live in this page's memory: after a reload an address of one would open nothing, so the demo starts over.
export function startHash(hash) {
  return !hash || hash === '#' || hash === '#/' || hash.startsWith('#/run/') ? '#/new' : hash
}

export const exportText = (recording) => `${EXPORT_NOTE}\n${recording.export}`
