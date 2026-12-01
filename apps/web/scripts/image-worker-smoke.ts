import { randomUUID } from 'node:crypto'
import sharp from 'sharp'
import { Pool } from 'pg'
import { LocalDiskObjectStorage } from '../server/storage/local-disk-object-storage'

const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 })
const storage = new LocalDiskObjectStorage()
const image = await sharp({ create: { width: 20, height: 12, channels: 3, background: '#123456' } }).jpeg().toBuffer()
let userId = '', batchId = '', itemId = ''
const keys: string[] = []
try {
  const user = await pool.query<{ id: string }>('INSERT INTO app_user(account_identity) VALUES($1) RETURNING id', [`image-worker-smoke:${randomUUID()}`])
  userId = user.rows[0]!.id
  const batch = await pool.query<{ id: string }>('INSERT INTO upload_batches(user_id, declared_item_count, declared_total_bytes) VALUES($1,1,$2) RETURNING id', [userId, image.length])
  batchId = batch.rows[0]!.id
  const item = await pool.query<{ id: string }>('SELECT gen_random_uuid() AS id')
  itemId = item.rows[0]!.id
  const uploadKey = `users/${userId}/originals/${itemId}.jpg`
  keys.push(uploadKey, `users/${userId}/verified/${itemId}.jpg`, `users/${userId}/verified/${itemId}.webp`)
  await storage.writeUploadedObject({ objectKey: uploadKey, contentType: 'image/jpeg', body: image })
  await pool.query(`INSERT INTO upload_items(id,user_id,batch_id,client_item_id,original_filename,declared_media_type,declared_bytes,object_key,status)
    VALUES($1,$2,$3,$4,'smoke.jpg','image/jpeg',$5,$6,'authorized')`, [itemId,userId,batchId,randomUUID(),image.length,uploadKey])
  await pool.query('INSERT INTO image_jobs(user_id,batch_id,item_id,expected_version) VALUES($1,$2,$3,1)', [userId,batchId,itemId])
  let result: { state: string; error_code: string | null } | undefined
  for (let attempt = 0; attempt < 30; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 1000))
    const state = await pool.query<{ state: string; error_code: string | null }>('SELECT state,error_code FROM image_jobs WHERE item_id=$1', [itemId])
    result = state.rows[0]
    if (result && ['completed','rejected','failed'].includes(result.state)) break
  }
  if (result?.state !== 'completed') throw new Error(`smoke_job_${result?.state ?? 'missing'}_${result?.error_code ?? ''}`)
  const photo = await pool.query<{ original_object_key: string; preview_object_key: string; pixel_width: number; pixel_height: number }>('SELECT original_object_key,preview_object_key,pixel_width,pixel_height FROM photos WHERE upload_item_id=$1', [itemId])
  if (photo.rows[0]?.original_object_key !== keys[1] || photo.rows[0]?.preview_object_key !== keys[2] || photo.rows[0]?.pixel_width !== 20 || photo.rows[0]?.pixel_height !== 12) throw new Error('smoke_photo_mismatch')
  console.log('image_worker_smoke_passed')
} finally {
  if (itemId) {
    await pool.query('DELETE FROM locations WHERE user_id=$1', [userId])
    await pool.query('DELETE FROM photos WHERE user_id=$1', [userId])
    await pool.query('DELETE FROM image_jobs WHERE item_id=$1', [itemId])
    await pool.query('DELETE FROM upload_items WHERE id=$1', [itemId])
  }
  if (batchId) await pool.query('DELETE FROM upload_batches WHERE id=$1', [batchId])
  if (userId) await pool.query('DELETE FROM app_user WHERE id=$1', [userId])
  for (const objectKey of keys) await storage.deleteObject({ objectKey })
  await pool.end()
}
