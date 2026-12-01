import { createHash, randomUUID } from 'node:crypto'
import type { Pool, PoolClient } from 'pg'
import type { Album, CollectionCommand, CollectionKind, DeletePreview } from '../../shared/collections'
import { ApiContractError } from '../utils/api-contract'

export async function listAlbums(db: Pick<Pool, 'query'>, user: string) {
  const { rows } = await db.query<Album>(`SELECT a.id,a.version,a.name,coalesce(a.description,'') AS description,
    coalesce((SELECT json_agg(json_build_object('id',c.id,'version',c.version,'name',c.name,
      'description',coalesce(c.narrative_intent,'')) ORDER BY c.position)
      FROM chapters c WHERE c.album_id=a.id AND c.user_id=a.user_id),'[]') AS chapters
    FROM albums a WHERE a.user_id=$1 ORDER BY a.position`, [user])
  return rows
}

function conflict(): never {
  throw new ApiContractError(409,{error_code:'conflict',message:'資料已變更，請重新載入後再操作。',retryable:false})
}
function missing(): never {
  throw new ApiContractError(404,{error_code:'not_found',message:'找不到此攝影集或章節。',retryable:false})
}

// Lock the chapters before reading their dependents. Foreign keys keep new links
// from arriving between the confirmation check and deletion.
async function deletionScope(db: PoolClient, user: string, kind: CollectionKind, id: string, version: number) {
  const chapters = await db.query<{id:string;version:number}>(`SELECT id,version FROM chapters
    WHERE user_id=$1 AND ${kind === 'album' ? 'album_id' : 'id'}=$2 ORDER BY id FOR UPDATE`,[user,id])
  const ids = chapters.rows.map(row => row.id)
  const links = await db.query('SELECT id FROM chapter_photos WHERE user_id=$1 AND chapter_id=ANY($2::uuid[]) ORDER BY id FOR UPDATE',[user,ids])
  const recs = await db.query('SELECT id,version FROM chapter_recommendations WHERE user_id=$1 AND chapter_id=ANY($2::uuid[]) ORDER BY id FOR UPDATE',[user,ids])
  const token = createHash('sha256').update(JSON.stringify([user,kind,id,version,chapters.rows,links.rows,recs.rows])).digest('hex')
  return { ids, preview: {token,chapterCount:ids.length,linkCount:links.rowCount ?? 0,recommendationCount:recs.rowCount ?? 0} }
}

export async function changeCollection(pool: Pool, user: string, album: string | null, command: CollectionCommand):
Promise<{id:string;preview?:DeletePreview}> {
  const db = await pool.connect()
  const isChapter = album !== null
  const kind = isChapter ? 'chapter' : 'album'
  const table = isChapter ? 'chapters' : 'albums'
  const description = isChapter ? 'narrative_intent' : 'description'
  const scope = isChapter ? 'user_id=$1 AND album_id=$2' : 'user_id=$1'
  const args = isChapter ? [user,album] : [user]
  try {
    await db.query('BEGIN')
    await db.query('SELECT id FROM app_user WHERE id=$1 FOR NO KEY UPDATE',[user])
    if (isChapter && !(await db.query('SELECT id FROM albums WHERE user_id=$1 AND id=$2 FOR UPDATE',[user,album])).rowCount) missing()
    const siblings = (await db.query<{id:string;position:number;version:number}>(
      `SELECT id,position,version FROM ${table} WHERE ${scope} ORDER BY position FOR UPDATE`,args)).rows
    let id: string
    let preview: DeletePreview | undefined
    if (command.action === 'create') {
      id = randomUUID()
      const position = (siblings.at(-1)?.position ?? -1) + 1
      if (isChapter) await db.query('INSERT INTO chapters(id,user_id,album_id,name,narrative_intent,position) VALUES ($1,$2,$3,$4,$5,$6)',[id,user,album,command.name,command.description,position])
      else await db.query('INSERT INTO albums(id,user_id,name,description,position) VALUES ($1,$2,$3,$4,$5)',[id,user,command.name,command.description,position])
    } else {
      id = command.id
      const index = siblings.findIndex(row => row.id === id)
      const target = siblings[index]
      if (!target) missing()
      if (target.version !== command.version) conflict()
      const revision = isChapter ? ',revision=revision+1' : ''
      if (command.action === 'edit') {
        await db.query(`UPDATE ${table} SET name=$3,${description}=$4${revision} WHERE user_id=$1 AND id=$2`,[user,id,command.name,command.description])
      } else if (command.action === 'move') {
        const neighbor = siblings[index + (command.direction === 'up' ? -1 : 1)]
        if (neighbor?.id !== command.neighbor || neighbor.version !== command.neighborVersion) conflict()
        await db.query(`UPDATE ${table} SET position=CASE WHEN id=$2 THEN $4::integer ELSE $5::integer END${revision}
          WHERE user_id=$1 AND id IN ($2,$3)`,[user,id,neighbor.id,neighbor.position,target.position])
      } else {
        const scope = await deletionScope(db,user,kind,id,target.version)
        if (command.action === 'preview') preview = scope.preview
        else {
          if (command.token !== scope.preview.token) conflict()
          for (const relation of ['chapter_photos','chapter_recommendations']) {
            await db.query(`DELETE FROM ${relation} WHERE user_id=$1 AND chapter_id=ANY($2::uuid[])`,[user,scope.ids])
          }
          await db.query('DELETE FROM chapters WHERE user_id=$1 AND id=ANY($2::uuid[])',[user,scope.ids])
          if (!isChapter) await db.query('DELETE FROM albums WHERE user_id=$1 AND id=$2',[user,id])
        }
      }
    }
    if (!preview) {
      await db.query(`INSERT INTO audit_events(user_id,actor_user_id,action,target_type,target_id,correlation_id,metadata)
        VALUES($1,$1,$2,$3,$4,gen_random_uuid(),$5::jsonb)`,[user,command.action,kind,id,JSON.stringify({expectedVersion:command.action==='create' ? null : command.version})])
    }
    await db.query('COMMIT')
    return {id,preview}
  } catch (error) {
    await db.query('ROLLBACK')
    throw error
  } finally { db.release() }
}
