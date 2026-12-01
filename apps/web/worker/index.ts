import { PgBoss } from 'pg-boss'
import { Pool } from 'pg'
import { getObjectStorage } from '../server/storage'
import { completeUploadItem } from '../server/repositories/upload-items'
import { ImageValidationError } from '../server/processing/image'
import { decode } from './decode'
import { startAiWorker } from './ai'

if (!process.env.OBJECT_STORAGE_DRIVER && process.env.NODE_ENV !== 'production') process.env.OBJECT_STORAGE_DRIVER = 'local'
const connectionString = process.env.DATABASE_URL
if (!connectionString) throw new Error('DATABASE_URL is required')
const pool = new Pool({ connectionString, max: 3, connectionTimeoutMillis: 5000 })
const boss = new PgBoss({ connectionString, max: 5 })
const queue = 'photo-image-validation'
boss.on('error', (error) => console.error('queue_error', error.message))

async function dispatch() {
  const result = await pool.query<{ id: string }>(
    `WITH selected AS (
      SELECT id FROM image_jobs
      WHERE (state = 'queued' AND available_at <= now())
         OR (state IN ('dispatched','processing') AND lease_until < now())
      ORDER BY created_at LIMIT 20 FOR UPDATE SKIP LOCKED
    )
    UPDATE image_jobs SET state = 'dispatched', attempts = attempts + 1,
      lease_until = now() + interval '4 minutes', updated_at = now()
    WHERE id IN (SELECT id FROM selected) RETURNING id`
  )
  for (const { id } of result.rows) {
    try {
      if (!await boss.send(queue, { id })) throw new Error('queue_send_failed')
    } catch (error) {
      await pool.query("UPDATE image_jobs SET state='queued', attempts=greatest(0,attempts-1), lease_until=NULL WHERE id=$1 AND state='dispatched'", [id])
      console.error('dispatch_failed', id, error instanceof Error ? error.message : 'unknown')
    }
  }
}

async function processJob(id: string) {
  const claimed = await pool.query<{
    id: string; user_id: string; batch_id: string; item_id: string; expected_version: number;
    attempts: number; replacement: { photoId: string; version: number } | null;
    object_key: string; original_filename: string; declared_media_type: 'image/jpeg' | 'image/png' | 'image/webp'; declared_bytes: string
  }>(
    `UPDATE image_jobs j SET state='processing', updated_at=now()
     FROM upload_items i WHERE j.id=$1 AND j.state='dispatched' AND i.id=j.item_id AND i.user_id=j.user_id
     RETURNING j.id,j.user_id,j.batch_id,j.item_id,j.expected_version,j.attempts,j.replacement,
       i.object_key,i.original_filename,i.declared_media_type,i.declared_bytes::text`, [id]
  )
  const job = claimed.rows[0]
  if (!job) return
  const storage = getObjectStorage()
  let stage = 'read'
  try {
    const body = await storage.readImage({ objectKey: job.object_key })
    if (body.length !== Number(job.declared_bytes)) throw new ImageValidationError('size_mismatch')
    stage = 'decode'
    const { metadata, preview } = await decode(body, job.original_filename, job.declared_media_type)
    const extension = job.object_key.split('.').at(-1)
    const base = `users/${job.user_id}/verified/${job.item_id}`
    const verifiedKey = `${base}.${extension}`
    const previewKey = `${base}.webp`
    stage = 'write_original'
    await storage.writeVerified({ objectKey: verifiedKey, body, contentType: job.declared_media_type })
    stage = 'write_derivative'
    await storage.writeDerivative({ objectKey: previewKey, body: preview })
    stage = 'save_photo'
    await completeUploadItem(pool, {
      userId: job.user_id, batchId: job.batch_id, itemId: job.item_id,
      expectedVersion: job.expected_version, actualBytes: body.length,
      actualContentType: job.declared_media_type, replacement: job.replacement ?? undefined,
      verifiedObjectKey: verifiedKey, previewObjectKey: previewKey, metadata
    })
    await pool.query("UPDATE image_jobs SET state='completed', error_code=NULL, lease_until=NULL, updated_at=now() WHERE id=$1", [id])
  } catch (error) {
    const code = error instanceof ImageValidationError ? error.message : error instanceof Error && error.name === 'ApiContractError' ? 'conflict' : 'temporary_failure'
    const permanent = error instanceof ImageValidationError || code === 'conflict'
    const state = permanent ? 'rejected' : job.attempts >= 4 ? 'failed' : 'queued'
    const delays = [30, 120, 600]
    const delay = delays[Math.min(job.attempts - 1, 2)]! * (0.8 + Math.random() * 0.4)
    await pool.query(
      `UPDATE image_jobs SET state=$2, error_code=$3, lease_until=NULL,
       available_at=now()+$4::double precision*interval '1 second', updated_at=now() WHERE id=$1`,
      [id, state, code, state === 'queued' ? delay : 0]
    )
    console.error('image_job_failed', id, code, stage, error instanceof Error && error.message === 'decode_failed' ? 'decode_failed' : '')
  }
}

await boss.start()
await boss.createQueue(queue, { retryLimit: 0, expireInSeconds: 210 })
await boss.work<{ id: string }>(queue, { pollingIntervalSeconds: 2, batchSize: 1, localConcurrency: 1 }, async ([job]) => {
  if (job) await processJob(job.data.id)
})
const dispatchAi = await startAiWorker(pool, boss)
await dispatch()
await dispatchAi()
const timer = setInterval(() => {
  void dispatch().catch((error) => console.error('dispatch_error', error.message))
  void dispatchAi().catch((error) => console.error('ai_dispatch_error', error.message))
}, 5000)
console.log('image_worker_ready')
for (const signal of ['SIGINT','SIGTERM'] as const) process.on(signal, () => {
  clearInterval(timer)
  void Promise.all([boss.stop(), pool.end()]).then(() => process.exit(0))
})
