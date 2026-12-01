import type { Pool } from 'pg'

export interface InternalUser {
  id: string
  accountIdentity: string
}

export async function findOrCreateInternalUser(pool: Pool, accountIdentity: string): Promise<InternalUser> {
  const result = await pool.query<{ id: string; account_identity: string }>(
    `
      WITH inserted AS (
        INSERT INTO app_user (account_identity)
        VALUES ($1)
        ON CONFLICT (account_identity) DO NOTHING
        RETURNING id, account_identity
      )
      SELECT id, account_identity FROM inserted
      UNION ALL
      SELECT id, account_identity FROM app_user WHERE account_identity = $1
      LIMIT 1
    `,
    [accountIdentity]
  )

  const user = result.rows[0]
  if (!user) throw new Error('Unable to resolve internal user.')

  return { id: user.id, accountIdentity: user.account_identity }
}
