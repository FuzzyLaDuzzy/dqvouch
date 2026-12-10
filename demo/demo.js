// The live demo: loaded before the interface (demo/build.py puts it there), it answers the interface's /api/ requests
// in the browser from a real run of the orders example recorded by demo/record.py. Runs live in this page's memory.
import recording from './recording.js'
import {
  DEMO_ONLY, INSTALL, STAGES, contextError, createRunError, exportText, historyEntry, jobAt, resultsFor,
  reviewResponse, startHash,
} from './replay.js'

const start = startHash(location.hash)
if (start !== location.hash) history.replaceState(null, '', start)

const runs = new Map() // id -> { info, completed, job, startedMs, review, results, history }

// Back or Forward to a run from before a reload: that run was in the page's memory, so a new run instead of an error.
// Registered before the interface's own listener (this script runs first), so the interface reads the new address.
addEventListener('hashchange', () => {
  const id = location.hash.match(/^#\/run\/([^/]+)/)?.[1]
  if (id && !runs.has(decodeURIComponent(id))) history.replaceState(null, '', '#/new')
})

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const refuse = (status, detail) => json(status, { detail })

function newId() {
  const base = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15) // like store.Run.create
  let id = base
  for (let n = 2; runs.has(id); n++) id = `${base}-${n}`
  return id
}

const running = () => [...runs.values()].find((r) => { tick(r); return r.job?.status === 'running' })

// Moves a running stage on to where it would be now; a finished results stage gets its rows and its history line.
function tick(run) {
  const job = run.job
  if (job?.status !== 'running') return
  const now = jobAt(job.stage, recording.stages[job.stage], run.startedMs, Date.now())
  Object.assign(job, now)
  if (now.status !== 'done') return
  run.completed = [...run.completed, job.stage]
  if (job.stage === 'results') {
    run.results = resultsFor(recording, run.review)
    run.history.unshift(historyEntry(run.results, new Date().toISOString()))
  }
}

function listed(run) {
  const db = run.info.settings.database
  return { id: run.info.id, created_at: run.info.created_at, engine: db.engine, schemas: db.schemas,
    completed: run.completed, every_minutes: null, origin: null, replaced_by: null, changes: {} }
}

function startStage(run, stage, body) {
  const missing = STAGES.slice(0, STAGES.indexOf(stage)).find((s) => !run.completed.includes(s))
  if (missing) return refuse(409, `run the '${missing}' stage first`)
  if (running()) return refuse(409, 'a stage is already running; wait for it to finish')
  if (stage === 'review') {
    run.review = reviewResponse(recording, body)
    run.results = null
    run.completed = STAGES.slice(0, STAGES.indexOf('review') + 1)
    return json(200, run.review)
  }
  const tables = stage === 'context' && contextError(recording, body)
  if (tables) return refuse(422, tables)
  run.completed = run.completed.filter((s) => STAGES.indexOf(s) < STAGES.indexOf(stage))
  run.startedMs = Date.now()
  run.job = { run_id: run.info.id, stage, status: 'running', message: `Starting ${stage}…`, note: null,
    started: run.startedMs / 1000, error: null, error_kind: null }
  return json(202, { job: { ...run.job } })
}

function answer(method, url, body) {
  const path = url.split('?')[0]
  const route = `${method} ${path}`
  if (route === 'GET /api/settings') return json(200, recording.settings)
  if (method === 'PUT' && path.startsWith('/api/secrets/')) return json(200, recording.settings.secrets)
  if (route === 'POST /api/connection/test') {
    const wrong = createRunError(recording, { ...recording.info.settings, database: body?.database })
    return json(200, wrong ? { ok: false, error: wrong } : recording.connection)
  }
  if (route === 'POST /api/gemini/test') return json(200, recording.gemini)
  if (route === 'POST /api/openai/test') return json(200, { ok: false, error: DEMO_ONLY })
  if (route === 'GET /api/alerts') return json(200, { values: {}, secrets: {} })
  if (route === 'PUT /api/alerts') return refuse(409, INSTALL)
  if (route === 'POST /api/alerts/test') return json(200, { ok: false, sent: [], error: INSTALL })
  if (route === 'GET /api/runs') {
    runs.forEach(tick)
    return json(200, [...runs.values()].map(listed).sort((a, b) => (a.id < b.id ? 1 : -1)))
  }
  if (route === 'POST /api/runs') {
    const wrong = createRunError(recording, body || {})
    if (wrong) return refuse(422, wrong)
    const id = newId()
    runs.set(id, { info: { ...recording.info, id, created_at: new Date().toISOString() }, completed: [], job: null,
      startedMs: 0, review: null, results: null, history: [] })
    return json(201, { id })
  }
  const m = path.match(/^\/api\/runs\/([^/]+)(?:\/(.*))?$/)
  const run = m && runs.get(decodeURIComponent(m[1]))
  if (!run) return refuse(404, `no run ${m ? JSON.stringify(decodeURIComponent(m[1])) : ''}`)
  tick(run)
  const rest = m[2] || ''
  if (method === 'GET' && !rest) {
    return json(200, { info: run.info, completed: run.completed, job: run.job && { ...run.job }, changes: {} })
  }
  const stage = rest.match(/^stages\/([a-z_]+)$/)?.[1]
  if (stage && !STAGES.includes(stage)) return refuse(404, `no stage '${stage}'`)
  if (stage && method === 'POST') return startStage(run, stage, body || {})
  if (stage && method === 'GET') {
    if (!run.completed.includes(stage)) return refuse(404, `the ${stage} stage has not run yet`)
    return json(200, stage === 'review' ? run.review : stage === 'results' ? run.results : recording.stages[stage].data)
  }
  if (rest === 'schedule' && method === 'GET') return json(200, { schedule: null, history: run.history })
  if (rest.startsWith('schedule')) return refuse(409, INSTALL)
  return refuse(404, 'not in the demo')
}

const realFetch = window.fetch.bind(window)
window.fetch = async (input, init = {}) => {
  const url = typeof input === 'string' ? input : input.url
  if (!url.startsWith('/api/')) return realFetch(input, init)
  await new Promise((resolve) => setTimeout(resolve, 60)) // about as quick as the local server
  return answer((init.method || 'GET').toUpperCase(), url, init.body ? JSON.parse(init.body) : undefined)
}

// Export SQL is a plain link to the server: here it downloads the recorded file instead.
document.addEventListener('click', (event) => {
  const link = event.target.closest?.('a[href$="/export.sql"]')
  if (!link) return
  event.preventDefault()
  const id = decodeURIComponent(link.getAttribute('href').split('/')[3] || 'demo')
  const url = URL.createObjectURL(new Blob([exportText(recording)], { type: 'text/plain' }))
  Object.assign(document.createElement('a'), { href: url, download: `dqvouch-${id}.sql` }).click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}, true)
