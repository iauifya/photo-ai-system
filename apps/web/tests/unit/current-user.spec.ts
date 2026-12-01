import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, eventHandler, toWebHandler } from 'h3'
import { requireCurrentUser } from '../../server/auth/current-user'
import { findOrCreateInternalUser } from '../../server/repositories/users'
import { getDatabasePool } from '../../server/utils/db'

vi.mock('../../server/repositories/users', () => ({ findOrCreateInternalUser: vi.fn() }))
vi.mock('../../server/utils/db', () => ({ getDatabasePool: vi.fn() }))

function requestAs(userId?: string | null) {
  const app = createApp()
  app.use(eventHandler(async (event) => {
    if (userId !== undefined) event.context.auth = () => ({ userId })
    return await requireCurrentUser(event)
  }))
  return toWebHandler(app)(new Request('http://localhost/api/private'))
}

describe('private API identity boundary', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.stubEnv('NUXT_CLERK_SECRET_KEY', 'configured-for-test')
  })

  afterEach(() => vi.unstubAllEnvs())

  it('fails closed when Clerk is not configured', async () => {
    vi.stubEnv('NUXT_CLERK_SECRET_KEY', '')
    const response = await requestAs('external-user')
    expect(response.status).toBe(503)
    expect(findOrCreateInternalUser).not.toHaveBeenCalled()
  })

  it('fails closed when authentication middleware is unavailable', async () => {
    const response = await requestAs()
    expect(response.status).toBe(503)
    expect(findOrCreateInternalUser).not.toHaveBeenCalled()
  })

  it('rejects signed-out requests without accessing the database', async () => {
    const response = await requestAs(null)
    expect(response.status).toBe(401)
    expect(await response.json()).toMatchObject({ data: { error_code: 'unauthorized' } })
    expect(getDatabasePool).not.toHaveBeenCalled()
  })

  it('resolves the authenticated Clerk identity to an internal user ID', async () => {
    const internalUser = { id: 'internal-user', accountIdentity: 'clerk-user' }
    vi.mocked(findOrCreateInternalUser).mockResolvedValue(internalUser)
    const response = await requestAs('clerk-user')
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual(internalUser)
    expect(findOrCreateInternalUser).toHaveBeenCalledWith(getDatabasePool(), 'clerk-user')
  })
})
