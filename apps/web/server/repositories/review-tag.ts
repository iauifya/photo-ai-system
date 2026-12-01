import type { Pool } from 'pg'
import { ApiContractError } from '../utils/api-contract'

export async function reviewCandidateTag(pool: Pool, input: {
  userId: string; tagId: string; version: number; action: 'accept' | 'reject'
}) {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    if (input.action === 'reject') {
      await client.query("SELECT set_config('app.rejected_photo_tag', $1, true)", [input.tagId.toLowerCase()])
    }
    const tag = await client.query<{ photo_id: string }>(
      `UPDATE public.photo_tags SET review_status=$4::review_status,is_active=$5,actor_user_id=$2
       WHERE id=$1 AND user_id=$2 AND version=$3 AND is_active
         AND (review_status='candidate' OR (review_status='confirmed' AND $4::review_status='rejected'))
       RETURNING photo_id`,
      [input.tagId,input.userId,input.version,input.action === 'accept' ? 'confirmed' : 'rejected',input.action === 'accept']
    )
    let photoId = tag.rows[0]?.photo_id
    if (!photoId) {
      const suggestion = await client.query<{
        photo_id: string; category: string; text: string; confidence: string; analysis_version_id: string
      }>(
        `UPDATE public.ai_tag_suggestions SET review_status=$4::review_status,is_active=false,actor_user_id=$2
         WHERE id=$1 AND user_id=$2 AND version=$3 AND review_status='candidate' AND is_active
         RETURNING photo_id,category,text,confidence::text,analysis_version_id`,
        [input.tagId,input.userId,input.version,input.action === 'accept' ? 'confirmed' : 'rejected']
      )
      const candidate = suggestion.rows[0]
      photoId = candidate?.photo_id
      if (candidate && input.action === 'accept') {
        await client.query(
          `INSERT INTO tags (owner_user_id,name,category,source) VALUES ($1,$2,$3,'custom')
           ON CONFLICT (owner_user_id,lower(name),category) WHERE source='custom' DO NOTHING`,
          [input.userId,candidate.text,candidate.category]
        )
        const customTag = await client.query<{ id: string }>(
          "SELECT id FROM tags WHERE owner_user_id=$1 AND lower(name)=lower($2) AND category=$3 AND source='custom'",
          [input.userId,candidate.text,candidate.category]
        )
        await client.query(
          `INSERT INTO public.photo_tags (user_id,photo_id,tag_id,analysis_version_id,source,review_status,confidence,actor_user_id)
           VALUES ($1,$2,$3,$4,'manual','confirmed',$5,$1) ON CONFLICT DO NOTHING`,
          [input.userId,candidate.photo_id,customTag.rows[0]!.id,candidate.analysis_version_id,candidate.confidence]
        )
      }
    }
    if (!photoId) throw new ApiContractError(409, {
      error_code: 'conflict', message: '候選標籤已變更，請重新整理。', retryable: false
    })
    await client.query(
      `UPDATE public.photos SET review_status=CASE
         WHEN EXISTS (SELECT 1 FROM public.photo_tags WHERE photo_id=$1 AND user_id=$2 AND is_active AND review_status='candidate')
           OR EXISTS (SELECT 1 FROM public.ai_tag_suggestions WHERE photo_id=$1 AND user_id=$2 AND is_active AND review_status='candidate') THEN 'candidate'::review_status
         WHEN EXISTS (SELECT 1 FROM public.photo_tags WHERE photo_id=$1 AND user_id=$2 AND is_active AND review_status='confirmed') THEN 'confirmed'::review_status
         ELSE 'rejected'::review_status END
       WHERE id=$1 AND user_id=$2`, [photoId,input.userId]
    )
    await client.query('COMMIT')
    return photoId
  } catch (error) { await client.query('ROLLBACK'); throw error }
  finally { client.release() }
}
