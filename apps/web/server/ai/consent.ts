import type { Pool } from 'pg'
import { AI_POLICY_VERSION } from './config'

export async function hasAiConsent(pool: Pool, userId: string): Promise<boolean> {
  const result = await pool.query(
    'SELECT 1 FROM ai_consents WHERE user_id=$1 AND policy_version=$2 AND accepted_at IS NOT NULL AND withdrawn_at IS NULL',
    [userId, AI_POLICY_VERSION]
  )
  return Boolean(result.rows[0])
}
