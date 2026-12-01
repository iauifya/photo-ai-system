import { eventHandler, readBody } from 'h3'
import { requireCurrentUser } from '../../auth/current-user'
import { getDatabasePool } from '../../utils/db'
import { normalizeApiContractError } from '../../utils/api-error'
import { validationError } from '../../utils/api-contract'
import { AI_POLICY_VERSION } from '../../ai/config'

export default eventHandler(async (event) => {
  try {
    const user = await requireCurrentUser(event)
    const body = await readBody<{ action?: unknown; policy_version?: unknown }>(event)
    if (body?.policy_version !== AI_POLICY_VERSION || !['accept', 'withdraw'].includes(String(body.action))) {
      throw validationError('請確認目前的 AI 資料處理說明版本。')
    }
    const accepted = body.action === 'accept'
    await getDatabasePool().query(
      `INSERT INTO ai_consents (user_id,policy_version,accepted_at,withdrawn_at)
       VALUES ($1,$2,CASE WHEN $3 THEN now() END,CASE WHEN $3 THEN NULL ELSE now() END)
       ON CONFLICT (user_id) DO UPDATE SET policy_version=EXCLUDED.policy_version,
         accepted_at=EXCLUDED.accepted_at,withdrawn_at=EXCLUDED.withdrawn_at,updated_at=now()`,
      [user.id, AI_POLICY_VERSION, accepted]
    )
    return { data: { consented: accepted, policy_version: AI_POLICY_VERSION } }
  } catch (error) { return normalizeApiContractError(event, error) }
})
