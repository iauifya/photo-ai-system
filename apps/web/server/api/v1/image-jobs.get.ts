import { eventHandler, getQuery, setHeader } from 'h3'
import { requireCurrentUser } from '../../auth/current-user'
import { getDatabasePool } from '../../utils/db'
import { normalizeApiContractError } from '../../utils/api-error'
import { validationError } from '../../utils/api-contract'

export default eventHandler(async (event) => {
  setHeader(event, 'Cache-Control', 'private, no-store')
  try {
    const user = await requireCurrentUser(event)
    const rawIds = getQuery(event).ids
    const ids = typeof rawIds === 'string' ? rawIds.split(',') : null
    if (rawIds !== undefined && (!ids || !ids.length || ids.length > 100
      || ids.some((id) => !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)))) {
      throw validationError('圖片工作 ID 格式無效。')
    }
    const result = await getDatabasePool().query(
      `SELECT j.id, i.original_filename AS filename, j.state, j.error_code, j.updated_at,
       count(*) FILTER (WHERE j.state IN ('queued','dispatched','processing')) OVER ()::integer AS pending_count
       FROM image_jobs j JOIN upload_items i ON i.id = j.item_id AND i.user_id = j.user_id
       WHERE j.user_id = $1 ${ids ? 'AND j.id = ANY($2::uuid[])' : ''}
       ORDER BY (j.state IN ('queued','dispatched','processing')) DESC, j.created_at DESC LIMIT 100`,
      ids ? [user.id, ids] : [user.id]
    )
    return { data: { items: result.rows, pending_count: result.rows[0]?.pending_count ?? 0 } }
  } catch (error) { return normalizeApiContractError(event, error) }
})
