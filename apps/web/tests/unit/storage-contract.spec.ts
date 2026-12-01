import { describe, expect, it } from 'vitest'
import { newOriginalObjectKey } from '../../server/storage/object-storage'

describe('private object key contract', () => {
  it('uses internal IDs and does not include an untrusted filename', () => {
    expect(newOriginalObjectKey('internal-user', 'upload-item', 'image/jpeg'))
      .toBe('users/internal-user/originals/upload-item.jpg')
  })
})
