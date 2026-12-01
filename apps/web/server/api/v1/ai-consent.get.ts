import { eventHandler, setHeader } from 'h3'
import { requireCurrentUser } from '../../auth/current-user'
import { getDatabasePool } from '../../utils/db'
import { normalizeApiContractError } from '../../utils/api-error'
import { aiMode, AI_POLICY_VERSION, AI_MODEL, AI_MOCK_MODEL } from '../../ai/config'
import { hasAiConsent } from '../../ai/consent'

export default eventHandler(async (event) => {
  setHeader(event, 'Cache-Control', 'private, no-store')
  try {
    const user = await requireCurrentUser(event)
    const mode = aiMode()
    return { data: {
      policy_version: AI_POLICY_VERSION,
      consented: await hasAiConsent(getDatabasePool(), user.id),
      configured: mode !== null, mode, model: mode === 'mock' ? AI_MOCK_MODEL : AI_MODEL
    } }
  } catch (error) { return normalizeApiContractError(event, error) }
})
