import { requireExpectedVersion, validationError } from '../utils/api-contract'
import type { CollectionCommand } from '../../shared/collections'

export function collectionId(value: unknown) {
  if (typeof value !== 'string' || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(value)) throw validationError('識別碼無效。')
  return value
}

export function parseCommand(body: Record<string, unknown>): CollectionCommand {
  if (!body || typeof body !== 'object') throw validationError('缺少操作內容。')
  const action = body.action
  if (action === 'create' || action === 'edit') {
    const name = typeof body.name === 'string' ? body.name.trim() : ''
    const description = typeof body.description === 'string' ? body.description.trim() : null
    if (!name || name.length > 160 || description === null || description.length > 2000 || (name + description).includes('\0')) {
      throw validationError('請填寫 1–160 字的名稱，描述最多 2,000 字。')
    }
    if (action === 'create') return { action, name, description }
    return { action, name, description, id: collectionId(body.id), version: requireExpectedVersion(body.version) }
  }
  const target = { id: collectionId(body.id), version: requireExpectedVersion(body.version) }
  if (action === 'preview') return { action, ...target }
  if (action === 'delete' && typeof body.token === 'string' && /^[a-f0-9]{64}$/.test(body.token)) return { action, ...target, token: body.token }
  if (action === 'move' && (body.direction === 'up' || body.direction === 'down')) {
    return { action, ...target, direction: body.direction, neighbor: collectionId(body.neighbor), neighborVersion: requireExpectedVersion(body.neighborVersion) }
  }
  throw validationError('無效的攝影集或章節操作。')
}
