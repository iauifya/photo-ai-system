import { eventHandler, getQuery, setHeader } from 'h3'
import { requireCurrentUser } from '../../auth/current-user'
import { listPhotosForUser } from '../../repositories/photos'
import { correlationIdFor, normalizeApiContractError } from '../../utils/api-error'
import { parsePhotoListQuery } from '../../utils/api-contract'
import { getDatabasePool } from '../../utils/db'

export default eventHandler(async (event) => {
  try {
    setHeader(event, 'Cache-Control', 'private, no-store')
    const currentUser = await requireCurrentUser(event)
    const query = parsePhotoListQuery(getQuery(event))
    const page = await listPhotosForUser(getDatabasePool(), currentUser.id, query)

    return {
      data: {
        items: page.items,
        next_cursor: page.nextCursor,
        ...(page.page !== undefined ? { page: page.page, page_size: query.limit, total: page.total, total_pages: page.totalPages } : {})
      },
      meta: {
        sort: 'created_at_desc',
        correlation_id: correlationIdFor(event)
      }
    }
  } catch (error) {
    return normalizeApiContractError(event, error)
  }
})
