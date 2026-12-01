import { randomUUID } from 'node:crypto'
import { Pool } from 'pg'
import sharp from 'sharp'
import { LocalDiskObjectStorage } from '../server/storage/local-disk-object-storage'
import { AI_POLICY_VERSION } from '../server/ai/config'
import { processAiJob } from '../worker/ai'
import { listPhotosForUser } from '../server/repositories/photos'
import { reviewCandidateTag } from '../server/repositories/review-tag'

process.env.OBJECT_STORAGE_DRIVER = 'local'
process.env.OPENAI_ANALYSIS_ENABLED = 'true'
process.env.OPENAI_MODEL = 'gpt-5.6-luna'
process.env.OPENAI_API_KEY = 'smoke-test-only-no-network'

const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 3 })
const storage = new LocalDiskObjectStorage()
let userId = '', batchId = '', itemId = '', photoId = '', versionId = '', jobId = ''
let blockedVersionId = '', blockedJobId = ''
let mockVersionId = '', mockJobId = ''
let customTagId = ''
let previewKey = ''
let originalKey = ''
let tagExisted = false
let checkedTag = false
let checkedWarmTag = false
let warmTagExisted = false
try {
  const user = await pool.query<{ id: string }>('INSERT INTO app_user(account_identity) VALUES($1) RETURNING id', [`ai-smoke:${randomUUID()}`])
  userId = user.rows[0]!.id
  const batch = await pool.query<{ id: string }>('INSERT INTO upload_batches(user_id,declared_item_count,declared_total_bytes) VALUES($1,1,1024) RETURNING id', [userId])
  batchId = batch.rows[0]!.id
  const item = await pool.query<{ id: string }>(
    `INSERT INTO upload_items(user_id,batch_id,client_item_id,original_filename,declared_media_type,declared_bytes,object_key,status)
     VALUES($1,$2,$3,'smoke.jpg','image/jpeg',1024,$4,'uploaded') RETURNING id`,
    [userId,batchId,randomUUID(),`users/${userId}/originals/${randomUUID()}.jpg`]
  )
  itemId = item.rows[0]!.id
  previewKey = `users/${userId}/verified/${itemId}.webp`
  originalKey = `users/${userId}/verified/${itemId}.jpg`
  const image = await sharp({ create: { width: 20, height: 12, channels: 3, background: '#123456' } }).jpeg().toBuffer()
  await storage.writeUploadedObject({ objectKey: originalKey, body: image, contentType: 'image/jpeg' })
  const photo = await pool.query<{ id: string }>(
    `INSERT INTO photos(user_id,upload_item_id,original_filename,original_media_type,original_bytes,original_object_key)
     VALUES($1,$2,'smoke.jpg','image/jpeg',$3,$4) RETURNING id`,
    [userId,itemId,image.length,originalKey]
  )
  photoId = photo.rows[0]!.id
  await pool.query("INSERT INTO ai_consents(user_id,policy_version,accepted_at) VALUES($1,$2,now())", [userId,AI_POLICY_VERSION])
  const existingTag = await pool.query("SELECT id FROM tags WHERE source='standard' AND vocabulary_version='v1' AND stable_key='scene.landscape'")
  tagExisted = Boolean(existingTag.rows[0])
  checkedTag = true
  const version = await pool.query<{ id: string }>(
    `INSERT INTO analysis_versions(user_id,photo_id,version,model_id,schema_version,vocabulary_version,status)
     VALUES($1,$2,1,'gpt-5.6-luna','photo-tags-v1','v1','queued') RETURNING id`, [userId,photoId]
  )
  versionId = version.rows[0]!.id
  const job = await pool.query<{ id: string }>(
    `INSERT INTO ai_analysis_jobs(user_id,photo_id,analysis_version_id,photo_upload_item_id,consent_policy_version,idempotency_key,state,attempts)
     VALUES($1,$2,$3,$4,$6,$5,'dispatched',1) RETURNING id`,
    [userId,photoId,versionId,itemId,randomUUID(),AI_POLICY_VERSION]
  )
  jobId = job.rows[0]!.id
  let fetchCalls = 0
  globalThis.fetch = async (_url, init) => {
    fetchCalls++
    const request = JSON.parse(String(init?.body))
    if (request.store !== false || request.input?.[0]?.content?.[1]?.detail !== 'high') throw new Error('unsafe_ai_request')
    return new Response(JSON.stringify({
      id: 'resp-smoke', model: 'gpt-5.6-luna', status: 'completed',
      output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify({
        schemaVersion: '1', analysisVersion: versionId, photoId,
        tags: [
          { category: 'scene', text: '風景', standardTagId: 'scene.landscape', confidence: 0.9 },
          { category: 'mood', text: '寧靜氛圍', standardTagId: null, confidence: 0.7 }
        ]
      }) }] }],
      usage: { input_tokens: 1000, output_tokens: 80, input_tokens_details: { cached_tokens: 0 },
        output_tokens_details: { reasoning_tokens: 20 } }
    }), { status: 200 })
  }
  await processAiJob(pool, jobId)
  const result = await pool.query<{ state: string; analysis_status: string; count: string; suggestions: string }>(
    `SELECT j.state,p.analysis_status,count(pt.id)::text AS count,
       (SELECT count(*)::text FROM ai_tag_suggestions s WHERE s.photo_id=p.id AND s.is_active) AS suggestions
     FROM ai_analysis_jobs j JOIN photos p ON p.id=j.photo_id
     LEFT JOIN photo_tags pt ON pt.photo_id=p.id AND pt.is_active
     WHERE j.id=$1 GROUP BY j.state,p.analysis_status,p.id`, [jobId]
  )
  if (result.rows[0]?.state !== 'completed' || result.rows[0]?.analysis_status !== 'completed'
    || result.rows[0]?.count !== '1' || result.rows[0]?.suggestions !== '1') {
    throw new Error('ai_worker_smoke_mismatch')
  }
  const gallery = await listPhotosForUser(pool, userId, { page: 1, limit: 20 })
  if (gallery.items[0]?.tags.length !== 2) throw new Error('ai_gallery_tags_mismatch')
  const derivative = await pool.query<{ preview_object_key: string | null }>('SELECT preview_object_key FROM photos WHERE id=$1', [photoId])
  if (derivative.rows[0]?.preview_object_key !== previewKey) throw new Error('ai_legacy_derivative_missing')
  const standardCandidate = await pool.query<{ id: string; version: number }>(
    "SELECT id,version FROM photo_tags WHERE photo_id=$1 AND review_status='candidate'", [photoId]
  )
  const unknownCandidate = await pool.query<{ id: string; version: number }>(
    "SELECT id,version FROM ai_tag_suggestions WHERE photo_id=$1 AND review_status='candidate'", [photoId]
  )
  await reviewCandidateTag(pool, { userId, tagId: standardCandidate.rows[0]!.id,
    version: standardCandidate.rows[0]!.version, action: 'reject' })
  await reviewCandidateTag(pool, { userId, tagId: unknownCandidate.rows[0]!.id,
    version: unknownCandidate.rows[0]!.version, action: 'accept' })
  const reviewed = await listPhotosForUser(pool, userId, { page: 1, limit: 20 })
  const tags = reviewed.items[0]?.tags
  if (tags?.length !== 1 || tags[0]?.label !== '寧靜氛圍' || tags[0]?.reviewStatus !== 'confirmed') {
    throw new Error('ai_tag_review_mismatch')
  }
  const customTag = await pool.query<{ id: string }>(
    "SELECT id FROM tags WHERE owner_user_id=$1 AND name='寧靜氛圍' AND source='custom'", [userId]
  )
  customTagId = customTag.rows[0]?.id ?? ''
  if (!customTagId) throw new Error('ai_custom_tag_missing')
  await pool.query('UPDATE ai_consents SET accepted_at=NULL,withdrawn_at=now() WHERE user_id=$1', [userId])
  await pool.query("UPDATE photos SET analysis_status='queued' WHERE id=$1", [photoId])
  const blockedVersion = await pool.query<{ id: string }>(
    `INSERT INTO analysis_versions(user_id,photo_id,version,model_id,schema_version,vocabulary_version,status)
     VALUES($1,$2,2,'gpt-5.6-luna','photo-tags-v1','v1','queued') RETURNING id`, [userId,photoId]
  )
  blockedVersionId = blockedVersion.rows[0]!.id
  const blockedJob = await pool.query<{ id: string }>(
    `INSERT INTO ai_analysis_jobs(user_id,photo_id,analysis_version_id,photo_upload_item_id,consent_policy_version,idempotency_key,state,attempts)
     VALUES($1,$2,$3,$4,$6,$5,'dispatched',1) RETURNING id`,
    [userId,photoId,blockedVersionId,itemId,randomUUID(),AI_POLICY_VERSION]
  )
  blockedJobId = blockedJob.rows[0]!.id
  await processAiJob(pool, blockedJobId)
  const blockedState = await pool.query<{ state: string }>('SELECT state FROM ai_analysis_jobs WHERE id=$1', [blockedJobId])
  if (blockedState.rows[0]?.state !== 'blocked' || fetchCalls !== 1) throw new Error('ai_consent_gate_failed')
  process.env.OPENAI_ANALYSIS_ENABLED = 'false'
  process.env.LOCAL_AI_MOCK_ENABLED = 'true'
  const warmTag = await pool.query("SELECT id FROM tags WHERE source='standard' AND vocabulary_version='v1' AND stable_key='tone.warm'")
  checkedWarmTag = true
  warmTagExisted = Boolean(warmTag.rows[0])
  await pool.query("UPDATE photos SET analysis_status='queued' WHERE id=$1", [photoId])
  const mockVersion = await pool.query<{ id: string }>(
    `INSERT INTO analysis_versions(user_id,photo_id,version,model_id,requested_model_id,schema_version,vocabulary_version,status)
     VALUES($1,$2,3,'local-mock-v1','local-mock-v1','photo-tags-v1','v1','queued') RETURNING id`, [userId,photoId]
  )
  mockVersionId = mockVersion.rows[0]!.id
  const mockJob = await pool.query<{ id: string }>(
    `INSERT INTO ai_analysis_jobs(user_id,photo_id,analysis_version_id,photo_upload_item_id,consent_policy_version,idempotency_key,state,attempts)
     VALUES($1,$2,$3,$4,'local-mock-v1',$5,'dispatched',1) RETURNING id`,
    [userId,photoId,mockVersionId,itemId,randomUUID()]
  )
  mockJobId = mockJob.rows[0]!.id
  await processAiJob(pool, mockJobId)
  const mockResult = await pool.query<{ state: string; response_model_id: string; actual_cost_usd: string }>(
    `SELECT j.state,v.response_model_id,v.actual_cost_usd::text
     FROM ai_analysis_jobs j JOIN analysis_versions v ON v.id=j.analysis_version_id WHERE j.id=$1`, [mockJobId]
  )
  const mockGallery = await listPhotosForUser(pool, userId, { page: 1, limit: 20 })
  if (mockResult.rows[0]?.state !== 'completed' || mockResult.rows[0]?.response_model_id !== 'local-mock-v1'
    || Number(mockResult.rows[0]?.actual_cost_usd) !== 0 || fetchCalls !== 1
    || mockGallery.items[0]?.tags.filter((tag) => tag.isMock).length !== 3) {
    throw new Error('ai_local_mock_flow_failed')
  }
  console.log('ai_worker_smoke_passed')
} finally {
  if (mockJobId) await pool.query('DELETE FROM ai_analysis_jobs WHERE id=$1', [mockJobId])
  if (blockedJobId) await pool.query('DELETE FROM ai_analysis_jobs WHERE id=$1', [blockedJobId])
  if (jobId) await pool.query('DELETE FROM ai_analysis_jobs WHERE id=$1', [jobId])
  if (photoId) await pool.query('DELETE FROM photo_tags WHERE photo_id=$1', [photoId])
  if (photoId) await pool.query('DELETE FROM ai_tag_suggestions WHERE photo_id=$1', [photoId])
  if (customTagId) await pool.query('DELETE FROM tags WHERE id=$1', [customTagId])
  if (mockVersionId) await pool.query('DELETE FROM analysis_versions WHERE id=$1', [mockVersionId])
  if (blockedVersionId) await pool.query('DELETE FROM analysis_versions WHERE id=$1', [blockedVersionId])
  if (versionId) await pool.query('DELETE FROM analysis_versions WHERE id=$1', [versionId])
  if (photoId) await pool.query('DELETE FROM photos WHERE id=$1', [photoId])
  if (itemId) await pool.query('DELETE FROM upload_items WHERE id=$1', [itemId])
  if (batchId) await pool.query('DELETE FROM upload_batches WHERE id=$1', [batchId])
  if (userId) await pool.query('DELETE FROM ai_consents WHERE user_id=$1', [userId])
  if (userId) await pool.query('DELETE FROM app_user WHERE id=$1', [userId])
  if (checkedTag && !tagExisted) await pool.query("DELETE FROM tags WHERE source='standard' AND vocabulary_version='v1' AND stable_key='scene.landscape' AND NOT EXISTS (SELECT 1 FROM photo_tags WHERE tag_id=tags.id)")
  if (checkedWarmTag && !warmTagExisted) await pool.query("DELETE FROM tags WHERE source='standard' AND vocabulary_version='v1' AND stable_key='tone.warm' AND NOT EXISTS (SELECT 1 FROM photo_tags WHERE tag_id=tags.id)")
  if (previewKey) await storage.deleteObject({ objectKey: previewKey })
  if (originalKey) await storage.deleteObject({ objectKey: originalKey })
  await pool.end()
}
