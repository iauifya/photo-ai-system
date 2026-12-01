import { describe, expect, it, vi } from 'vitest'
import type { Pool } from 'pg'
import { listPhotosForUser, photoObjectKeyForUser } from '../../server/repositories/photos'

const photoId = '00000000-0000-4000-8000-000000000001'

describe('private persisted gallery', () => {
  it('counts and fetches numbered pages with the same ownership and filter predicates', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [{ total: 26, page: 2, items: [] }] })
    const result = await listPhotosForUser({ query } as unknown as Pool, 'owner', { limit: 20, page: 2, q: 'DSCF', analysisStatus: 'not_requested' })
    expect(result).toMatchObject({ page: 2, total: 26, totalPages: 2, nextCursor: null })
    expect(query).toHaveBeenCalledTimes(1)
    const sql = query.mock.calls[0]?.[0]
    expect(sql).toContain("user_id = $1 AND status = 'active'")
    expect(sql).toContain('original_filename ILIKE $2')
    expect(sql).toContain('analysis_status = $3')
    expect(query.mock.calls[0]?.[1]).toEqual(['owner', '%DSCF%', 'not_requested', 20, 2])
  })
  it('keeps the empty gallery at page one', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [{ total: 0, page: 1, items: [] }] })
    expect(await listPhotosForUser({ query } as unknown as Pool, 'owner', { limit: 20, page: 5 })).toMatchObject({ page: 1, total: 0, totalPages: 1, items: [] })
  })
  it('only resolves active objects belonging to the authenticated internal user', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [{ original_object_key: 'users/owner/originals/photo.jpg' }] })
    const pool = { query } as unknown as Pool
    expect(await photoObjectKeyForUser(pool, 'owner', photoId)).toBe('users/owner/originals/photo.jpg')
    expect(query).toHaveBeenCalledWith(expect.stringContaining("user_id = $2 AND status = 'active'"), [photoId, 'owner'])
    query.mockResolvedValueOnce({ rows: [] })
    await expect(photoObjectKeyForUser(pool, 'other-user', photoId)).rejects.toMatchObject({ statusCode: 404 })
  })

  it('rejects malformed photo identifiers before querying the database', async () => {
    const query = vi.fn()
    await expect(photoObjectKeyForUser({ query } as unknown as Pool, 'owner', '../photo')).rejects.toMatchObject({ statusCode: 400 })
    expect(query).not.toHaveBeenCalled()
  })

  it('retains database timestamp precision across pagination and keeps ownership predicates', async () => {
    const row = {
      id: photoId, original_filename: 'DSCF2091.JPG', original_bytes: '2048',
      original_media_type: 'image/jpeg', captured_at: null, analysis_status: 'not_requested',
      review_status: 'pending', version: 1, created_at: '2026-11-16T02:00:00.123456Z'
    }
    const query = vi.fn().mockResolvedValueOnce({ rows: [row, { ...row, id: 'next' }] }).mockResolvedValueOnce({ rows: [] })
    const pool = { query } as unknown as Pool
    const page = await listPhotosForUser(pool, 'owner', { limit: 1 })
    expect(page.items[0]).toMatchObject({ id: photoId, originalBytes: 2048, capturedAt: null })
    expect(page.nextCursor).toBeTruthy()
    await listPhotosForUser(pool, 'owner', { limit: 1, cursor: page.nextCursor! })
    expect(query.mock.calls[1]?.[0]).toContain("user_id = $1 AND status = 'active'")
    expect(query.mock.calls[1]?.[1]).toEqual(['owner', row.created_at, photoId, 2])
  })
})
