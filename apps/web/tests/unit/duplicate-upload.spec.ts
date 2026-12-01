import { describe, expect, it, vi } from 'vitest'
import type { Pool } from 'pg'
import { completeUploadItem } from '../../server/repositories/upload-items'
import { findDuplicatePhotos, parseReplacement } from '../../server/repositories/duplicate-photos'

const id = '00000000-0000-4000-8000-000000000001'
const input = { userId: 'owner', batchId: 'batch', itemId: 'item', expectedVersion: 2, actualBytes: 42, actualContentType: 'image/jpeg' }
function database(existing: object[]) {
  const query = vi.fn(async (sql: string) => {
    if (sql.startsWith('UPDATE upload_items')) return { rows: [{ original_filename: 'DSCF.JPG', declared_media_type: 'image/jpeg', declared_bytes: '42', object_key: 'new-key' }] }
    if (sql.startsWith('SELECT id, version, analysis_status')) return { rows: existing }
    if (sql.startsWith('SELECT id FROM photos WHERE upload_item_id')) return { rows: [{ id }] }
    return { rows: [] }
  })
  const release = vi.fn()
  const pool = { connect: async () => ({ query, release }) } as unknown as Pool
  return { pool, query, release }
}

describe('same-name upload decisions', () => {
  it('checks filenames across the owner library, case-insensitively, excluding deleted photos', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [] })
    await findDuplicatePhotos({ query } as unknown as Pool, 'owner', 'DSCF.JPG')
    expect(query).toHaveBeenCalledWith(expect.stringContaining("user_id = $1 AND status = 'active' AND lower(btrim(original_filename)) = lower(btrim($2))"), ['owner', 'DSCF.JPG'])
  })
  it('requires an explicit versioned replacement choice', () => {
    expect(parseReplacement(undefined)).toBeUndefined()
    expect(parseReplacement({ photo_id: id, expected_version: 3 })).toEqual({ photoId: id, version: 3 })
    expect(() => parseReplacement({ photo_id: '../wrong', expected_version: 1 })).toThrow()
    expect(() => parseReplacement({ photo_id: id, expected_version: 0 })).toThrow()
  })
  it('rolls back an unconfirmed duplicate, including collisions detected after upload', async () => {
    const db = database([{ id, version: 3, analysis_status: 'not_requested' }])
    await expect(completeUploadItem(db.pool, input)).rejects.toMatchObject({ statusCode: 409 })
    expect(db.query).toHaveBeenCalledWith('ROLLBACK')
    expect(db.query.mock.calls.some(([sql]) => sql.includes('INSERT INTO photos') || sql.startsWith('UPDATE photos'))).toBe(false)
    expect(db.release).toHaveBeenCalled()
  })
  it('replaces the chosen photo only after validation and retains human-reviewed data', async () => {
    const db = database([{ id, version: 3, analysis_status: 'completed' }])
    await completeUploadItem(db.pool, { ...input, replacement: { photoId: id, version: 3 } })
    expect(db.query.mock.calls.some(([sql]) => sql.includes('INSERT INTO photos'))).toBe(false)
    expect(db.query).toHaveBeenCalledWith(expect.stringContaining('UPDATE photos SET upload_item_id'), expect.arrayContaining([id, 'owner', 'item', 'DSCF.JPG', 'image/jpeg', '42', 'new-key']))
    expect(db.query).toHaveBeenCalledWith(expect.stringContaining("review_status <> 'confirmed'"), [id, 'owner'])
    expect(db.query).toHaveBeenCalledWith('COMMIT')
  })
  it.each([
    { id, version: 4, analysis_status: 'not_requested' },
    { id, version: 3, analysis_status: 'processing' },
    { id: 'another-photo', version: 3, analysis_status: 'not_requested' }
  ])('does not replace stale, busy or unowned targets: %o', async (target) => {
    const db = database([target])
    await expect(completeUploadItem(db.pool, { ...input, replacement: { photoId: id, version: 3 } })).rejects.toMatchObject({ statusCode: 409 })
    expect(db.query).toHaveBeenCalledWith('ROLLBACK')
    expect(db.query.mock.calls.some(([sql]) => sql.startsWith('UPDATE photos'))).toBe(false)
  })
})
