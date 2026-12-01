import { Client } from 'pg'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const databaseUrl = process.env.DATABASE_URL

if (!databaseUrl) {
  throw new Error('DATABASE_URL is required before running migrations.')
}

const scriptDirectory = fileURLToPath(new URL('.', import.meta.url))
const migrationsDirectory = join(scriptDirectory, '../database/migrations')
const client = new Client({
  connectionString: databaseUrl,
  connectionTimeoutMillis: 5_000
})

await client.connect()

try {
  await client.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      name text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    )
  `)

  const appliedResult = await client.query('SELECT name FROM schema_migrations')
  const applied = new Set(appliedResult.rows.map((row) => row.name))
  const files = (await readdir(migrationsDirectory))
    .filter((file) => file.endsWith('.sql'))
    .sort()

  for (const file of files) {
    if (applied.has(file)) continue

    const sql = await readFile(join(migrationsDirectory, file), 'utf8')
    await client.query('BEGIN')
    try {
      await client.query(sql)
      await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file])
      await client.query('COMMIT')
      console.log(`Applied ${file}`)
    } catch (error) {
      await client.query('ROLLBACK')
      throw error
    }
  }
} finally {
  await client.end()
}
