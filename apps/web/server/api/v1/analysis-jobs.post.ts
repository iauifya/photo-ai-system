import { eventHandler, getHeader, readBody } from 'h3'
import { requireCurrentUser } from '../../auth/current-user'
import { getDatabasePool } from '../../utils/db'
import { normalizeApiContractError } from '../../utils/api-error'
import { ApiContractError, requireIdempotencyKey, validationError } from '../../utils/api-contract'
import { aiMode, AI_DETAIL, AI_MAX_INPUT_TOKENS, AI_MOCK_MODEL, AI_MOCK_POLICY_VERSION, AI_MODEL, AI_POLICY_VERSION,
  AI_PRICE_VERSION, AI_PROMPT_VERSION, AI_SCHEMA_VERSION, AI_VOCABULARY_VERSION, estimateAnalysisCost } from '../../ai/config'
import { PHOTO_TAG_PROMPT } from '../../ai/tags'

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export default eventHandler(async (event) => {
  try {
    const user = await requireCurrentUser(event)
    const body = await readBody<{ photo_ids?: unknown }>(event)
    const photoIds = body?.photo_ids
    if (!Array.isArray(photoIds) || !photoIds.length || photoIds.length > 20
      || photoIds.some((id) => typeof id !== 'string' || !uuidPattern.test(id))
      || new Set(photoIds).size !== photoIds.length) throw validationError('請選取 1 到 20 張不同的照片。')
    const idempotencyKey = requireIdempotencyKey(getHeader(event, 'Idempotency-Key'))
    const mode = aiMode()
    if (!mode) throw new ApiContractError(503, {
      error_code: 'dependency_unavailable', message: 'AI 分析尚未設定，照片仍可繼續保存在私人圖庫。', retryable: false
    })
    const pool = getDatabasePool()
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      const existing = await client.query<{ id: string; photo_id: string }>(
        'SELECT id,photo_id FROM ai_analysis_jobs WHERE user_id=$1 AND idempotency_key=$2 AND recommendation_album_id IS NULL', [user.id, idempotencyKey]
      )
      if (existing.rows.length) {
        if (existing.rows.length !== photoIds.length || existing.rows.some((row) => !photoIds.includes(row.photo_id))) {
          throw new ApiContractError(409, { error_code: 'conflict', message: '此請求識別碼已用於其他照片。', retryable: false })
        }
        await client.query('COMMIT')
        return { data: { jobs: existing.rows } }
      }
      if (mode === 'openai') {
        const consent = await client.query(
          'SELECT 1 FROM ai_consents WHERE user_id=$1 AND policy_version=$2 AND accepted_at IS NOT NULL AND withdrawn_at IS NULL FOR SHARE',
          [user.id, AI_POLICY_VERSION]
        )
        if (!consent.rows[0]) throw new ApiContractError(403, {
          error_code: 'unauthorized', message: '請先同意目前版本的 AI 資料處理說明。', retryable: false
        })
      }
      const photos = await client.query<{ id: string; upload_item_id: string; analysis_status: string }>(
        `SELECT id,upload_item_id,analysis_status FROM public.photos
         WHERE user_id=$1 AND id=ANY($2::uuid[]) AND status='active' ORDER BY id FOR UPDATE`, [user.id, photoIds]
      )
      if (photos.rows.length !== photoIds.length) throw new ApiContractError(404, {
        error_code: 'not_found', message: '部分照片不存在或無權存取。', retryable: false
      })
      // A concurrent retry may have completed while this request waited on photo locks.
      const repeated = await client.query<{ id: string; photo_id: string }>(
        'SELECT id,photo_id FROM ai_analysis_jobs WHERE user_id=$1 AND idempotency_key=$2 AND recommendation_album_id IS NULL', [user.id, idempotencyKey]
      )
      if (repeated.rows.length) {
        if (repeated.rows.length !== photoIds.length || repeated.rows.some((row) => !photoIds.includes(row.photo_id))) {
          throw new ApiContractError(409, { error_code: 'conflict', message: '此請求識別碼已用於其他照片。', retryable: false })
        }
        await client.query('COMMIT')
        return { data: { jobs: repeated.rows } }
      }
      const jobs: Array<{ id: string; photo_id: string }> = []
      for (const photo of photos.rows) {
        if (!photo.upload_item_id) throw new ApiContractError(409, {
          error_code: 'conflict', message: '部分照片缺少原始上傳紀錄。', retryable: false
        })
        if (['queued', 'processing'].includes(photo.analysis_status)) throw new ApiContractError(409, {
          error_code: 'conflict', message: '部分照片已有進行中的 AI 分析。', retryable: false
        })
        const versionId = await client.query<{ id: string; version: number }>(
          `SELECT gen_random_uuid() AS id, COALESCE(MAX(version),0)::integer+1 AS version
           FROM analysis_versions WHERE photo_id=$1`, [photo.id]
        )
        const { id, version } = versionId.rows[0]!
        const prompt = `${PHOTO_TAG_PROMPT}\n輸出 photoId=${photo.id}、analysisVersion=${id}、schemaVersion=1。`
        const estimate = mode === 'openai' ? estimateAnalysisCost(prompt) : { inputTokens: 0, estimatedCostUsd: 0, allowed: true }
        if (!estimate.allowed) throw new ApiContractError(409, {
          error_code: 'conflict', message: estimate.inputTokens > AI_MAX_INPUT_TOKENS ? 'AI 輸入超過 token 上限。' : 'AI 預估費用超過單張上限。', retryable: false
        })
        await client.query(
          `INSERT INTO analysis_versions (id,user_id,photo_id,version,model_id,schema_version,vocabulary_version,
           status,requested_model_id,image_detail,prompt_version,price_version,estimated_cost_usd)
           VALUES ($1,$2,$3,$4,$5,$6,$7,'queued',$5,$8,$9,$10,$11)`,
          [id,user.id,photo.id,version,mode === 'mock' ? AI_MOCK_MODEL : AI_MODEL,AI_SCHEMA_VERSION,AI_VOCABULARY_VERSION,
            mode === 'mock' ? 'mock' : AI_DETAIL,mode === 'mock' ? AI_MOCK_MODEL : AI_PROMPT_VERSION,
            mode === 'mock' ? 'free-local' : AI_PRICE_VERSION,estimate.estimatedCostUsd]
        )
        const job = await client.query<{ id: string; photo_id: string }>(
          `INSERT INTO ai_analysis_jobs (user_id,photo_id,analysis_version_id,photo_upload_item_id,consent_policy_version,idempotency_key)
           VALUES ($1,$2,$3,$4,$5,$6) RETURNING id,photo_id`,
          [user.id,photo.id,id,photo.upload_item_id,mode === 'mock' ? AI_MOCK_POLICY_VERSION : AI_POLICY_VERSION,idempotencyKey]
        )
        jobs.push(job.rows[0]!)
        await client.query("UPDATE public.photos SET analysis_status='queued' WHERE id=$1 AND user_id=$2", [photo.id,user.id])
      }
      await client.query('COMMIT')
      return { data: { jobs } }
    } catch (error) { await client.query('ROLLBACK'); throw error }
    finally { client.release() }
  } catch (error) { return normalizeApiContractError(event, error) }
})
