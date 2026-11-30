import { randomId } from './util.js'

// Long operations (copying or deleting big trees) run as jobs the client polls,
// because Cloudflare cuts responses that take longer than 100 seconds.
const jobs = new Map()
const KEEP_MS = 60 * 60 * 1000

export function startJob(type, run) {
  const job = { id: randomId(), type, state: 'running', done: 0, total: 0, errors: [], result: null, startedAt: Date.now() }
  jobs.set(job.id, job)
  const progress = (done, total) => {
    job.done = done
    if (total !== undefined) job.total = total
  }
  run(progress, job)
    .then((result) => {
      job.result = result ?? null
      job.state = job.errors.length ? 'partial' : 'done'
    })
    .catch((err) => {
      job.state = 'error'
      job.errors.push({ message: err.message })
    })
    .finally(() => {
      job.endedAt = Date.now()
    })
  return job
}

export function getJob(id) {
  return jobs.get(id) || null
}

setInterval(() => {
  const now = Date.now()
  for (const [id, job] of jobs) if (job.endedAt && now - job.endedAt > KEEP_MS) jobs.delete(id)
}, 10 * 60 * 1000).unref()
