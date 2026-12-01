import { eventHandler, getQuery, setHeader } from 'h3'
import { requireCurrentUser } from '../../auth/current-user'
import { getDatabasePool } from '../../utils/db'
import { normalizeApiContractError } from '../../utils/api-error'
import { validationError } from '../../utils/api-contract'

export default eventHandler(async (event) => {
  setHeader(event, 'Cache-Control', 'private, no-store')
  try {
    const user = await requireCurrentUser(event)
    const raw = getQuery(event).ids
    if (typeof raw !== 'string') throw validationError('請提供圖片工作 ID。')
    const ids = raw.split(',')
    if (!ids.length || ids.length > 20 || ids.some((id) => !/^[0-9a-f-]{36}$/i.test(id))) throw validationError('圖片工作 ID 格式無效。')
    const result = await getDatabasePool().query<{ id: string; photo_id: string; state: string; error_code: string | null }>(
      'SELECT id,photo_id,state,error_code FROM ai_analysis_jobs WHERE user_id=$1 AND id=ANY($2::uuid[])',
      [user.id, ids]
    )
    return { data: { jobs: result.rows } }
  } catch (error) { return normalizeApiContractError(event, error) }
})
