import type { Pool } from 'pg'
import { AI_POLICY_VERSION, AI_MOCK_MODEL } from '../server/ai/config'
import { AiServiceError, recommendChapters } from '../server/ai/openai'
import { recommendationContext, chapterList, withTransaction } from '../server/repositories/recommendations'
import { chapterRevision } from '../server/ai/chapters'

interface Job {
  id:string; user_id:string; photo_id:string; photo_upload_item_id:string; analysis_version_id:string
  recommendation_album_id:string; chapter_revision:string; attempts:number
}

export async function runRecommendation(pool:Pool,job:Job,image:Buffer,mock:boolean) {
  const ctx=await recommendationContext(pool,job.user_id,job.photo_id,job.recommendation_album_id)
  if(ctx.chapterRevision!==job.chapter_revision || !ctx.chapters.length) throw new AiServiceError('chapters_changed',false)
  const result=mock ? {
    recommendations:ctx.chapters.slice(0,3).map((c,i)=>({chapterId:c.id,rank:i+1,reason:'本機模擬，依章節順序產生。',confidence:0})),
    responseModel:AI_MOCK_MODEL, providerRequestId:null,inputTokens:0,cachedInputTokens:0,outputTokens:0,reasoningTokens:0,estimatedCostUsd:0,actualCostUsd:0
  } : await recommendChapters(image,ctx)
  await withTransaction(pool,async db=>{
    const album=await db.query('SELECT id FROM albums WHERE user_id=$1 AND id=$2 FOR UPDATE',[job.user_id,ctx.albumId])
    const photo=await db.query("SELECT id FROM public.photos WHERE user_id=$1 AND id=$2 AND upload_item_id=$3 AND status='active' FOR SHARE",[job.user_id,ctx.photoId,job.photo_upload_item_id])
    if(!photo.rowCount) throw new AiServiceError('photo_changed',false)
    if(!mock && !(await db.query('SELECT 1 FROM ai_consents WHERE user_id=$1 AND policy_version=$2 AND withdrawn_at IS NULL AND accepted_at IS NOT NULL FOR SHARE',[job.user_id,AI_POLICY_VERSION])).rowCount) throw new AiServiceError('consent_withdrawn',false)
    const owned=await db.query("SELECT id FROM ai_analysis_jobs WHERE id=$1 AND state='processing' AND attempts=$2 FOR UPDATE",[job.id,job.attempts])
    if(!owned.rowCount) return
    const stale=!album.rowCount||chapterRevision(await chapterList(db,job.user_id,ctx.albumId))!==ctx.chapterRevision
    if(!stale) for(const r of result.recommendations) {
      await db.query(`INSERT INTO chapter_recommendations(user_id,chapter_id,photo_id,analysis_version_id,rank,reason,confidence)
        VALUES($1,$2,$3,$4,$5,$6,$7)`,[job.user_id,r.chapterId,job.photo_id,job.analysis_version_id,r.rank,r.reason,r.confidence])
    }
    await db.query(`UPDATE analysis_versions SET status=$2,response_model_id=$3,provider_request_id=$4,input_tokens=$5,cached_input_tokens=$6,
      output_tokens=$7,reasoning_tokens=$8,estimated_cost_usd=$9,actual_cost_usd=$10,completed_at=now(),error_code=$11 WHERE id=$1`,
      [job.analysis_version_id,stale?'blocked':'completed',result.responseModel,result.providerRequestId,result.inputTokens,result.cachedInputTokens,
        result.outputTokens,result.reasoningTokens,result.estimatedCostUsd,result.actualCostUsd,stale?'chapters_changed':null])
    await db.query('UPDATE ai_analysis_jobs SET state=$2,error_code=$3,lease_until=NULL,updated_at=now() WHERE id=$1',[job.id,stale?'blocked':'completed',stale?'chapters_changed':null])
  })
}
