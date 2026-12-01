import type { ObjectStorage } from './object-storage'
import { LocalDiskObjectStorage } from './local-disk-object-storage'
import { getR2ObjectStorage } from './r2-object-storage'

let localStorage: LocalDiskObjectStorage | undefined

export function getObjectStorage(): ObjectStorage {
  const configuredDriver = process.env.OBJECT_STORAGE_DRIVER?.trim().toLowerCase()
  const driver = configuredDriver || (process.env.NODE_ENV === 'development' ? 'local' : 'r2')

  if (driver === 'local') {
    if (process.env.NODE_ENV === 'production') throw new Error('Local disk storage is only supported for local development.')
    localStorage ??= new LocalDiskObjectStorage()
    return localStorage
  }

  if (driver === 'r2') return getR2ObjectStorage()
  throw new Error('OBJECT_STORAGE_DRIVER must be either local or r2.')
}
