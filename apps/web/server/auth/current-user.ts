import type { H3Event } from 'h3'
import { findOrCreateInternalUser, type InternalUser } from '../repositories/users'
import { apiError } from '../utils/api-error'
import { getDatabasePool } from '../utils/db'

type ClerkAuthContext = { userId: string | null }
type ClerkEventContext = { auth?: () => ClerkAuthContext }

/** Resolves the external Clerk identity to the only user ID business queries may use. */
export async function requireCurrentUser(event: H3Event): Promise<InternalUser> {
  if (!process.env.NUXT_CLERK_SECRET_KEY) {
    return apiError(event, 503, 'dependency_unavailable', '登入服務尚未設定。')
  }

  const clerkAuth = (event.context as ClerkEventContext).auth
  if (!clerkAuth) {
    return apiError(event, 503, 'dependency_unavailable', '登入服務目前無法使用。', true)
  }

  const externalUserId = clerkAuth().userId
  if (!externalUserId) {
    return apiError(event, 401, 'unauthorized', '請先登入後再存取私人照片資料。')
  }

  try {
    return await findOrCreateInternalUser(getDatabasePool(), externalUserId)
  } catch (error) {
    if (error instanceof Error && error.message === 'DATABASE_URL is not configured.') {
      return apiError(event, 503, 'dependency_unavailable', '資料庫服務尚未設定。')
    }
    throw error
  }
}
