import { Pool } from 'pg'

let databasePool: Pool | undefined

export function getDatabasePool(): Pool {
  const connectionString = process.env.DATABASE_URL
  if (!connectionString) {
    throw new Error('DATABASE_URL is not configured.')
  }

  databasePool ??= new Pool({
    connectionString,
    max: 5,
    connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 30_000
  })

  return databasePool
}
