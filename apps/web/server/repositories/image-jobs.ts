import type { Pool } from 'pg'
import { ApiContractError } from '../utils/api-contract'
import type { Replacement } from './duplicate-photos'

export async function enqueueImageJob(pool: Pool, input: { userId: string; batchId: string; itemId: string; expectedVersion: number; replacement?: Replacement }) {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const item = await client.query("SELECT status, version FROM upload_items WHERE id = $1 AND batch_id = $2 AND user_id = $3 FOR UPDATE", [input.itemId, input.batchId, input.userId])
    const existing = await client.query('SELECT id, state FROM image_jobs WHERE item_id = $1 AND user_id = $2', [input.itemId, input.userId])
    if (existing.rows[0]) { await client.query('COMMIT'); return existing.rows[0] }
    if (item.rows[0]?.status !== 'authorized' || item.rows[0]?.version !== input.expectedVersion) {
      throw new ApiContractError(409, { error_code: 'conflict', message: '上傳項目已變更，請重新選取檔案。', retryable: false })
    }
    const result = await client.query(
      `INSERT INTO image_jobs (user_id, batch_id, item_id, expected_version, replacement) VALUES ($1,$2,$3,$4,$5::jsonb) RETURNING id, state`,
      [input.userId, input.batchId, input.itemId, input.expectedVersion, input.replacement ? JSON.stringify(input.replacement) : null]
    )
    await client.query("UPDATE upload_batches SET status = 'processing' WHERE id = $1 AND user_id = $2", [input.batchId, input.userId])
    await client.query('COMMIT')
    return result.rows[0]
  } catch (error) { await client.query('ROLLBACK'); throw error }
  finally { client.release() }
}
