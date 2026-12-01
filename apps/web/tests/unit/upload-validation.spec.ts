import { describe, expect, it } from 'vitest'
import { MAX_FILE_SIZE_BYTES, validateUploadSelection } from '../../app/utils/upload-validation'

describe('validateUploadSelection', () => {
  it('accepts JPEG, PNG and WebP files inside the stated browser limits', () => {
    const result = validateUploadSelection([
      { name: 'first.jpg', type: 'image/jpeg', size: 1024 },
      { name: 'second.png', type: 'image/png', size: 2048 },
      { name: 'third.webp', type: 'image/webp', size: 4096 }
    ])

    expect(result.accepted).toHaveLength(3)
    expect(result.issues).toEqual([])
  })

  it('reports file-level format, size and empty-file issues without rejecting valid siblings', () => {
    const result = validateUploadSelection([
      { name: 'valid.jpg', type: 'image/jpeg', size: 1024 },
      { name: 'too-large.png', type: 'image/png', size: MAX_FILE_SIZE_BYTES + 1 },
      { name: 'empty.webp', type: 'image/webp', size: 0 },
      { name: 'unsupported.heic', type: 'image/heic', size: 1024 }
    ])

    expect(result.accepted.map((file) => file.name)).toEqual(['valid.jpg'])
    expect(result.issues.map((issue) => issue.fileName)).toEqual(['too-large.png', 'empty.webp', 'unsupported.heic'])
  })

  it('rejects a batch over 100 files at batch level', () => {
    const files = Array.from({ length: 101 }, (_, index) => ({
      name: `photo-${index}.jpg`,
      type: 'image/jpeg',
      size: 1024
    }))

    const result = validateUploadSelection(files)

    expect(result.accepted).toEqual([])
    expect(result.issues).toEqual([{ fileName: '這個批次', reason: '一次最多可選取 100 張照片。' }])
  })
})
