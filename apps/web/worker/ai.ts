import type { Pool, PoolClient } from 'pg'
import type { PgBoss } from 'pg-boss'
import { getObjectStorage } from '../server/storage'
import { aiMode, AI_MOCK_MODEL, AI_MOCK_POLICY_VERSION, AI_POLICY_VERSION } from '../server/ai/config'
import { AiServiceError, analyzePhoto } from '../server/ai/openai'
import { analyzeMockPhoto } from '../server/ai/mock'
import { standardTags } from '../server/ai/vocabulary'
import { decode } from './decode'

import { runRecommendation } from './recommendations'

const queue = 'photo-ai-analysis'
const chapterQueue = 'photo-chapter-recommendations'

export async function startAiWorker(pool: Pool, boss: PgBoss) {
  for (const name of [queue,chapterQueue]) {
    await boss.createQueue(name, { retryLimit: 0, expireInSeconds: 210 })
    await boss.work<{ id: string }>(name, { pollingIntervalSeconds: 2, batchSize: 1, localConcurrency: 3 }, async ([job]) => {
      if (job) await processAiJob(pool, job.data.id)
    })
  }
  return () => dispatchAiJobs(pool, boss)
}

async function dispatchAiJobs(pool: Pool, boss: PgBoss) {
  if (!aiMode()) return
  const result = await pool.query<{ id: string; recommendation_album_id:string|null }>(
    `WITH selected AS (
      SELECT id FROM ai_analysis_jobs
      WHERE (state='queued' AND available_at<=now())
         OR (state IN ('dispatched','processing') AND lease_until<now())
      ORDER BY created_at LIMIT 10 FOR UPDATE SKIP LOCKED
    )
    UPDATE ai_analysis_jobs SET state='dispatched',attempts=attempts+1,
      lease_until=now()+interval '4 minutes',updated_at=now()
    WHERE id IN (SELECT id FROM selected) RETURNING id,recommendation_album_id`
  )
  for (const { id,recommendation_album_id } of result.rows) {
    try {
      if (!await boss.send(recommendation_album_id ? chapterQueue : queue, { id })) throw new Error('queue_send_failed')
    } catch {
      await pool.query("UPDATE ai_analysis_jobs SET state='queued',attempts=greatest(0,attempts-1),lease_until=NULL WHERE id=$1 AND state='dispatched'", [id])
    }
  }
}

async function releaseWithoutAttempt(pool: Pool, id: string) {
  await pool.query(
    "UPDATE ai_analysis_jobs SET state='queued',attempts=greatest(0,attempts-1),available_at=now()+interval '5 seconds',lease_until=NULL,updated_at=now() WHERE id=$1 AND state='dispatched'",
    [id]
  )
}

async function markBlocked(pool: Pool, job: { id: string; user_id: string; photo_id: string; analysis_version_id: string; photo_upload_item_id: string; recommendation_album_id:string|null }, reason: string, transaction?: PoolClient) {
  const client = transaction ?? await pool.connect()
  try {
    if (!transaction) await client.query('BEGIN')
    await client.query("UPDATE ai_analysis_jobs SET state='blocked',error_code=$2,lease_until=NULL,updated_at=now() WHERE id=$1", [job.id, reason])
    await client.query("UPDATE analysis_versions SET status='blocked',error_code=$2,completed_at=now() WHERE id=$1", [job.analysis_version_id, reason])
    if (!job.recommendation_album_id) await client.query("UPDATE public.photos SET analysis_status='blocked' WHERE id=$1 AND user_id=$2 AND upload_item_id=$3 AND analysis_status IN ('queued','processing')", [job.photo_id, job.user_id, job.photo_upload_item_id])
    if (!transaction) await client.query('COMMIT')
  } catch (error) { if (!transaction) await client.query('ROLLBACK'); throw error }
  finally { if (!transaction) client.release() }
}

export async function processAiJob(pool: Pool, id: string) {
  const slot = await pool.query<{ slot: number }>(
    `WITH candidate AS (
       SELECT slot FROM ai_capacity_slots WHERE holder IS NULL OR lease_until<now()
       ORDER BY slot LIMIT 1 FOR UPDATE SKIP LOCKED
     )
     UPDATE ai_capacity_slots SET holder=$1,lease_until=now()+interval '4 minutes'
     WHERE slot IN (SELECT slot FROM candidate) RETURNING slot`, [id]
  )
  if (!slot.rows[0]) { await releaseWithoutAttempt(pool, id); return }
  try {
    const claimed = await pool.query<{
      id: string; user_id: string; photo_id: string; analysis_version_id: string; photo_upload_item_id: string;
      recommendation_album_id:string|null; chapter_revision:string; status:string; consent_policy_version: string; attempts: number; preview_object_key: string | null; current_upload_item_id: string | null;
      original_object_key: string; original_filename: string; original_media_type: string; requested_model_id: string
    }>(
      `UPDATE ai_analysis_jobs j SET state='processing',updated_at=now()
       FROM public.photos p, analysis_versions v
       WHERE j.id=$1 AND j.state='dispatched' AND p.id=j.photo_id AND p.user_id=j.user_id
         AND v.id=j.analysis_version_id AND v.user_id=j.user_id
       RETURNING j.id,j.user_id,j.photo_id,j.analysis_version_id,j.photo_upload_item_id,
         j.recommendation_album_id,j.chapter_revision,p.status,j.consent_policy_version,j.attempts,p.preview_object_key,p.upload_item_id AS current_upload_item_id,
         p.original_object_key,p.original_filename,p.original_media_type,v.requested_model_id`, [id]
    )
    const job = claimed.rows[0]
    if (!job) return
    if (job.status !== 'active' || job.current_upload_item_id !== job.photo_upload_item_id) {
      await markBlocked(pool, job, 'photo_changed'); return
    }
    const mode = aiMode()
    const isMockJob = job.consent_policy_version === AI_MOCK_POLICY_VERSION && job.requested_model_id === AI_MOCK_MODEL
    if (isMockJob ? mode !== 'mock' : mode !== 'openai') {
      await markBlocked(pool, job, 'mode_changed'); return
    }
    if (!isMockJob) {
      const consent = await pool.query(
        'SELECT 1 FROM ai_consents WHERE user_id=$1 AND policy_version=$2 AND accepted_at IS NOT NULL AND withdrawn_at IS NULL',
        [job.user_id, AI_POLICY_VERSION]
      )
      if (!consent.rows[0] || job.consent_policy_version !== AI_POLICY_VERSION) {
        await markBlocked(pool, job, 'consent_withdrawn'); return
      }
    }
    try {
      await pool.query("UPDATE analysis_versions SET status='processing',started_at=now() WHERE id=$1 AND status IN ('queued','processing')", [job.analysis_version_id])
      if (!job.recommendation_album_id) await pool.query("UPDATE public.photos SET analysis_status='processing' WHERE id=$1 AND user_id=$2 AND upload_item_id=$3", [job.photo_id,job.user_id,job.photo_upload_item_id])
      const storage = getObjectStorage()
      let previewKey = job.preview_object_key
      if (!previewKey) {
        const original = await storage.readImage({ objectKey: job.original_object_key })
        const processed = await decode(original, job.original_filename, job.original_media_type)
        previewKey = `users/${job.user_id}/verified/${job.photo_upload_item_id}.webp`
        await storage.writeDerivative({ objectKey: previewKey, body: processed.preview })
        const saved = await pool.query<{ preview_object_key: string }>(
          `UPDATE public.photos SET preview_object_key=$4,pixel_width=COALESCE(pixel_width,$5),pixel_height=COALESCE(pixel_height,$6)
           WHERE id=$1 AND user_id=$2 AND upload_item_id=$3 AND status='active' AND preview_object_key IS NULL
           RETURNING preview_object_key`,
          [job.photo_id,job.user_id,job.photo_upload_item_id,previewKey,processed.metadata.width,processed.metadata.height]
        )
        if (!saved.rows[0]) throw new AiServiceError('photo_changed', false)
      }
      const image = await storage.readImage({ objectKey: previewKey })
      if (image.length > 8 * 1024 * 1024 || image.toString('ascii', 0, 4) !== 'RIFF'
        || image.toString('ascii', 8, 12) !== 'WEBP') throw new AiServiceError('invalid_derivative', false)
      if (job.recommendation_album_id) {
        await runRecommendation(pool,{...job,recommendation_album_id:job.recommendation_album_id},image,isMockJob)
        return
      }
      const result = isMockJob
        ? analyzeMockPhoto({ photoId: job.photo_id, analysisVersionId: job.analysis_version_id })
        : await analyzePhoto({ image, photoId: job.photo_id, analysisVersionId: job.analysis_version_id })
      const client = await pool.connect()
      try {
        await client.query('BEGIN')
        const current = await client.query<{ upload_item_id: string; status: string }>(
          "SELECT upload_item_id,status FROM public.photos WHERE id=$1 AND user_id=$2 FOR UPDATE", [job.photo_id,job.user_id]
        )
        const currentConsent = isMockJob ? true : Boolean((await client.query(
          'SELECT 1 FROM ai_consents WHERE user_id=$1 AND policy_version=$2 AND accepted_at IS NOT NULL AND withdrawn_at IS NULL FOR SHARE',
          [job.user_id, AI_POLICY_VERSION]
        )).rows[0])
        if (current.rows[0]?.upload_item_id !== job.photo_upload_item_id || current.rows[0]?.status !== 'active' || !currentConsent) {
          await markBlocked(pool, job, currentConsent ? 'photo_changed' : 'consent_withdrawn', client)
          await client.query('COMMIT')
          return
        }
        await client.query(
          `UPDATE analysis_versions SET status='completed',result=$2::jsonb,response_model_id=$3,provider_request_id=$4,
           input_tokens=$5,cached_input_tokens=$6,output_tokens=$7,reasoning_tokens=$8,
           estimated_cost_usd=$9,actual_cost_usd=$10,error_code=NULL,completed_at=now() WHERE id=$1`,
          [job.analysis_version_id,JSON.stringify({ tags: result.tags }),result.responseModel,result.providerRequestId,
            result.inputTokens,result.cachedInputTokens,result.outputTokens,result.reasoningTokens,
            result.estimatedCostUsd,result.actualCostUsd]
        )
        await client.query("UPDATE public.photo_tags SET is_active=false WHERE photo_id=$1 AND user_id=$2 AND source='ai' AND review_status<>'confirmed' AND is_active", [job.photo_id,job.user_id])
        await client.query("UPDATE public.ai_tag_suggestions SET is_active=false WHERE photo_id=$1 AND user_id=$2 AND review_status='candidate' AND is_active", [job.photo_id,job.user_id])
        for (const tag of result.tags) {
          if (!tag.standardTagId) {
            await client.query(
              `INSERT INTO public.ai_tag_suggestions (user_id,photo_id,analysis_version_id,category,text,confidence)
               VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`,
              [job.user_id,job.photo_id,job.analysis_version_id,tag.category,tag.text,tag.confidence]
            )
            continue
          }
          const standard = standardTags.get(tag.standardTagId)!
          await client.query(
            `INSERT INTO tags (name,category,source,vocabulary_version,stable_key)
             VALUES ($1,$2,'standard','v1',$3)
             ON CONFLICT (vocabulary_version,stable_key) WHERE source='standard' DO NOTHING`,
            [standard.label,standard.category,tag.standardTagId]
          )
          const stored = await client.query<{ id: string }>(
            "SELECT id FROM tags WHERE source='standard' AND vocabulary_version='v1' AND stable_key=$1", [tag.standardTagId]
          )
          await client.query(
            `INSERT INTO public.photo_tags (user_id,photo_id,tag_id,analysis_version_id,source,review_status,confidence)
             VALUES ($1,$2,$3,$4,'ai','candidate',$5) ON CONFLICT DO NOTHING`,
            [job.user_id,job.photo_id,stored.rows[0]!.id,job.analysis_version_id,tag.confidence]
          )
        }
        await client.query("UPDATE public.photos SET analysis_status='completed',review_status=CASE WHEN review_status='confirmed' THEN 'confirmed'::review_status ELSE 'candidate'::review_status END WHERE id=$1 AND user_id=$2", [job.photo_id,job.user_id])
        await client.query("UPDATE ai_analysis_jobs SET state='completed',error_code=NULL,lease_until=NULL,updated_at=now() WHERE id=$1", [job.id])
        await client.query('COMMIT')
      } catch (error) { await client.query('ROLLBACK'); throw error }
      finally { client.release() }
    } catch (error) {
      const serviceError = error instanceof AiServiceError ? error : new AiServiceError('temporary_failure', true)
      const retry = serviceError.retryable && job.attempts < 4
      const delay = Math.max(serviceError.retryAfterSeconds, [30,120,600][Math.min(job.attempts - 1, 2)]!)
      const state = retry ? 'queued' : 'failed'
      await pool.query(
        `UPDATE ai_analysis_jobs SET state=$2,error_code=$3,lease_until=NULL,
         available_at=now()+$4::integer*interval '1 second',updated_at=now() WHERE id=$1`,
        [job.id,state,serviceError.message,retry ? delay : 0]
      )
      if (!retry) {
        await pool.query("UPDATE analysis_versions SET status='failed',error_code=$2,completed_at=now() WHERE id=$1", [job.analysis_version_id,serviceError.message])
        if (!job.recommendation_album_id) await pool.query("UPDATE public.photos SET analysis_status='failed' WHERE id=$1 AND user_id=$2 AND upload_item_id=$3", [job.photo_id,job.user_id,job.photo_upload_item_id])
      }
      console.error('ai_job_failed', job.id, serviceError.message)
    }
  } finally {
    await pool.query('UPDATE ai_capacity_slots SET holder=NULL,lease_until=NULL WHERE slot=$1 AND holder=$2', [slot.rows[0].slot,id])
  }
}
