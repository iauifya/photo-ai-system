import { describe, expect, it } from 'vitest'
import { ApiContractError, parsePhotoListQuery, requireExpectedVersion, requireIdempotencyKey } from '../../server/utils/api-contract'

describe('API contract validation', () => {
  it('accepts one or more exact tag names and scopes a chapter selection to an album', () => {
    const id = '12345678-1234-1234-1234-123456789abc'
    expect(parsePhotoListQuery({ tag: '風景' }).tagNames).toEqual(['風景'])
    expect(parsePhotoListQuery({ tag: ['風景', '暖色', '風景'], album_id: id, chapter_id: id }))
      .toMatchObject({ tagNames: ['風景', '暖色'], albumId: id, chapterId: id })
    expect(() => parsePhotoListQuery({ chapter_id: id })).toThrow(ApiContractError)
    expect(() => parsePhotoListQuery({ album_id: 'invalid' })).toThrow(ApiContractError)
  })
  it('accepts numbered pages with a default size of 20 and rejects invalid or mixed pagination', () => {
    expect(parsePhotoListQuery({ page: '2' })).toEqual({ limit: 20, page: 2 })
    for (const page of ['0', '-1', '1.5', '1e2', '1000001']) {
      expect(() => parsePhotoListQuery({ page })).toThrow(ApiContractError)
    }
    expect(() => parsePhotoListQuery({ page: '1', cursor: 'abcdefgh' })).toThrow(ApiContractError)
  })
  it('uses a bounded, stable list query contract', () => {
    expect(parsePhotoListQuery({
      limit: '20',
      q: '海邊 暮色',
      analysis_status: 'completed',
      review_status: 'confirmed',
      captured_from: '2026-01-01',
      captured_to: '2026-01-31'
    })).toEqual({
      limit: 20,
      q: '海邊 暮色',
      analysisStatus: 'completed',
      reviewStatus: 'confirmed',
      capturedFrom: '2026-01-01',
      capturedTo: '2026-01-31'
    })
  })

  it('rejects an invalid pagination request with the public error shape', () => {
    try {
      parsePhotoListQuery({ limit: '101' })
      throw new Error('expected parsePhotoListQuery to fail')
    } catch (error) {
      expect(error).toBeInstanceOf(ApiContractError)
      expect((error as ApiContractError).body).toMatchObject({
        error_code: 'validation',
        retryable: false
      })
    }
  })

  it('requires idempotency and optimistic-locking identifiers for commands', () => {
    expect(requireIdempotencyKey('upload-batch:cb4ce15f')).toBe('upload-batch:cb4ce15f')
    expect(requireExpectedVersion('3')).toBe(3)
    expect(() => requireIdempotencyKey('short')).toThrow(ApiContractError)
    expect(() => requireExpectedVersion('0')).toThrow(ApiContractError)
  })
})
