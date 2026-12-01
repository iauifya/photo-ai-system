import type { Pool, PoolClient } from 'pg'
import { ApiContractError } from '../utils/api-contract'
import { aiMode, AI_MODEL, AI_DETAIL, AI_POLICY_VERSION, AI_MOCK_POLICY_VERSION, AI_MOCK_MODEL, AI_PRICE_VERSION, estimateAnalysisCost } from '../ai/config'
import { chapterPrompt, chapterRevision, type Chapter } from '../ai/chapters'

type Reader = Pick<PoolClient,'query'>
export function recConflict(message:string):never {
  throw new ApiContractError(409,{error_code:'conflict',message,retryable:false})
}
function missing():never {
  throw new ApiContractError(404,{error_code:'not_found',message:'找不到指定的照片、攝影集或候選。',retryable:false})
}
export async function withTransaction<T>(pool:Pool, fn:(db:PoolClient)=>Promise<T>) {
  const db=await pool.connect()
  try { await db.query('BEGIN'); const value=await fn(db); await db.query('COMMIT'); return value }
  catch(error){ await db.query('ROLLBACK'); throw error }
  finally { db.release() }
}
export async function chapterList(db:Reader,user:string,album:string) {
  return (await db.query<Chapter>(`SELECT id,name,coalesce(narrative_intent,'') AS description,revision FROM chapters
    WHERE user_id=$1 AND album_id=$2 ORDER BY position`,[user,album])).rows
}
export async function recommendationContext(db:Reader,user:string,photo:string,album:string) {
  const chapters=await chapterList(db,user,album)
  const tags=(await db.query<{name:string}>(`SELECT DISTINCT t.name FROM public.photo_tags pt JOIN tags t ON t.id=pt.tag_id
    WHERE pt.user_id=$1 AND pt.photo_id=$2 AND pt.review_status='confirmed' AND pt.is_active
      AND (t.owner_user_id IS NULL OR t.owner_user_id=$1) ORDER BY t.name`,[user,photo])).rows.map(t=>t.name)
  return {photoId:photo,albumId:album,chapterRevision:chapterRevision(chapters),chapters,tags}
}
async function lockAlbum(db:Reader,user:string,album:string) {
  // Collection edits and chapter deletion lock this same parent before its chapters.
  if (!(await db.query('SELECT id FROM albums WHERE user_id=$1 AND id=$2 FOR UPDATE',[user,album])).rowCount) missing()
}
export async function enqueueRecommendation(pool:Pool,user:string,photo:string,album:string,key:string) {
  const mode=aiMode()
  if(!mode) recConflict('AI 服務尚未啟用。')
  return withTransaction(pool,async db=>{
    await lockAlbum(db,user,album)
    const p=(await db.query("SELECT upload_item_id FROM public.photos WHERE user_id=$1 AND id=$2 AND status='active' FOR UPDATE",[user,photo])).rows[0]
    if(!p) missing()
    if(!p.upload_item_id) recConflict('照片缺少上傳紀錄。')
    if(mode==='openai' && !(await db.query("SELECT 1 FROM ai_consents WHERE user_id=$1 AND policy_version=$2 AND accepted_at IS NOT NULL AND withdrawn_at IS NULL FOR SHARE",[user,AI_POLICY_VERSION])).rowCount) {
      throw new ApiContractError(403,{error_code:'unauthorized',message:'請先同意 AI 資料處理說明。',retryable:false})
    }
    const existing=(await db.query('SELECT id,recommendation_album_id FROM ai_analysis_jobs WHERE user_id=$1 AND photo_id=$2 AND idempotency_key=$3',[user,photo,key])).rows[0]
    if(existing) {
      if(existing.recommendation_album_id!==album) recConflict('請求識別碼已用於其他操作。')
      return existing.id as string
    }
    const active=(await db.query("SELECT id FROM ai_analysis_jobs WHERE user_id=$1 AND photo_id=$2 AND recommendation_album_id=$3 AND state IN ('queued','dispatched','processing')",[user,photo,album])).rows[0]
    if(active) return active.id as string
    const ctx=await recommendationContext(db,user,photo,album)
    if(!ctx.tags.length) recConflict('請先確認照片標籤。')
    if(!ctx.chapters.length) recConflict('請先在攝影集中建立章節。')
    const estimate=estimateAnalysisCost(chapterPrompt(ctx))
    if(mode==='openai' && !estimate.allowed) recConflict('章節內容超過單次分析預算，請縮短敘事描述或減少章節。')
    const model=mode==='mock'?AI_MOCK_MODEL:AI_MODEL
    const version=(await db.query(`INSERT INTO analysis_versions(user_id,photo_id,version,model_id,schema_version,vocabulary_version,
      requested_model_id,prompt_version,image_detail,price_version,estimated_cost_usd)
      SELECT $1,$2,coalesce(max(version),0)+1,$3,'chapter-choices-v1','v1',$3,'chapter-choices-v1',$4,$5,$6
      FROM analysis_versions WHERE photo_id=$2 RETURNING id`,[user,photo,model,mode==='mock'?'mock':AI_DETAIL,mode==='mock'?'free-local':AI_PRICE_VERSION,mode==='mock'?0:estimate.estimatedCostUsd])).rows[0].id
    return (await db.query(`INSERT INTO ai_analysis_jobs(user_id,photo_id,analysis_version_id,photo_upload_item_id,consent_policy_version,idempotency_key,recommendation_album_id,chapter_revision)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,[user,photo,version,p.upload_item_id,mode==='mock'?AI_MOCK_POLICY_VERSION:AI_POLICY_VERSION,key,album,ctx.chapterRevision])).rows[0].id as string
  })
}

export async function latestRecommendation(pool:Pool,user:string,photo:string,album:string) {
  const {rows}=await pool.query(`SELECT j.id,j.state,j.error_code,j.chapter_revision,
    (j.photo_upload_item_id IS DISTINCT FROM p.upload_item_id) AS replaced,
    (v.model_id=$4) AS mock,coalesce((SELECT json_agg(json_build_object('id',r.id,'name',c.name,'rank',r.rank,
      'reason',r.reason,'confidence',r.confidence,'status',r.status,'version',r.version) ORDER BY r.rank)
      FROM chapter_recommendations r JOIN chapters c ON c.id=r.chapter_id AND c.user_id=r.user_id
      WHERE r.analysis_version_id=j.analysis_version_id AND r.user_id=$1 AND c.album_id=$3),'[]') AS candidates
    FROM ai_analysis_jobs j JOIN public.photos p ON p.id=j.photo_id AND p.user_id=j.user_id AND p.status='active'
    JOIN analysis_versions v ON v.id=j.analysis_version_id AND v.user_id=j.user_id
    WHERE j.user_id=$1 AND j.photo_id=$2 AND j.recommendation_album_id=$3 ORDER BY v.version DESC LIMIT 1`,[user,photo,album,AI_MOCK_MODEL])
  if(!rows[0]) return null
  const {chapter_revision,replaced,...job}=rows[0]
  return {...job,stale:replaced || chapter_revision!==chapterRevision(await chapterList(pool,user,album))}
}

export async function reviewRecommendation(pool:Pool,user:string,id:string,version:number,action:'accept'|'reject') {
  return withTransaction(pool,async db=>{
    const scope=(await db.query(`SELECT j.recommendation_album_id AS album,r.photo_id FROM chapter_recommendations r
      JOIN ai_analysis_jobs j ON j.analysis_version_id=r.analysis_version_id AND j.user_id=r.user_id WHERE r.user_id=$1 AND r.id=$2`,[user,id])).rows[0]
    if(!scope) missing()
    await lockAlbum(db,user,scope.album)
    const current=(await db.query(`SELECT r.version,r.status,r.chapter_id,j.chapter_revision,j.photo_upload_item_id,p.upload_item_id,
      j.id=(SELECT newest.id FROM ai_analysis_jobs newest JOIN analysis_versions av ON av.id=newest.analysis_version_id
        WHERE newest.user_id=$1 AND newest.photo_id=p.id AND newest.recommendation_album_id=$3 ORDER BY av.version DESC LIMIT 1) AS latest
      FROM chapter_recommendations r JOIN ai_analysis_jobs j ON j.analysis_version_id=r.analysis_version_id AND j.user_id=r.user_id
      JOIN chapters c ON c.id=r.chapter_id AND c.user_id=r.user_id AND c.album_id=$3
      JOIN public.photos p ON p.id=r.photo_id AND p.user_id=r.user_id AND p.status='active'
      WHERE r.user_id=$1 AND r.id=$2 FOR UPDATE OF r,p,c`,[user,id,scope.album])).rows[0]
    if(!current) missing()
    const status=action==='accept'?'accepted':'rejected'
    if(current.status===status) return status
    if(current.status!=='candidate'||current.version!==version||!current.latest||current.upload_item_id!==current.photo_upload_item_id||
      current.chapter_revision!==chapterRevision(await chapterList(db,user,scope.album))) recConflict('照片或章節已變更，請重新產生推薦。')
    if(action==='accept') await db.query(`INSERT INTO chapter_photos(user_id,chapter_id,photo_id,position)
      SELECT $1,$2,$3,coalesce(max(position),-1)+1 FROM chapter_photos WHERE chapter_id=$2
      ON CONFLICT(chapter_id,photo_id) DO NOTHING`,[user,current.chapter_id,scope.photo_id])
    await db.query('UPDATE chapter_recommendations SET status=$3 WHERE id=$1 AND user_id=$2',[id,user,status])
    await db.query(`INSERT INTO audit_events(user_id,actor_user_id,action,target_type,target_id,correlation_id,metadata)
      VALUES($1,$1,$2,'chapter_recommendation',$3,gen_random_uuid(),$4)`,[user,status,id,JSON.stringify({expectedVersion:version})])
    return status
  })
}
