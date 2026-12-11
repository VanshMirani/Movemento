import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'

const currentVersion = 1
const defaultFile = fileURLToPath(new URL('./data/movemento.sqlite', import.meta.url))

export function recapDatabasePath(env = process.env) {
  return env.MOVEMENTO_DB_PATH?.trim() || defaultFile
}

function migrate(database) {
  database.exec('BEGIN IMMEDIATE')
  try {
    const { user_version: version } = database.prepare('PRAGMA user_version').get()
    if (version > currentVersion) throw new Error('The recap database needs a newer version of Movemento.')

    if (version === 0) {
      database.exec(`
        CREATE TABLE sessions (
          id TEXT PRIMARY KEY,
          owner TEXT NOT NULL,
          title TEXT NOT NULL,
          searchable_title TEXT NOT NULL,
          notes TEXT NOT NULL,
          started_at INTEGER NOT NULL,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          entry_count INTEGER NOT NULL,
          entries_json TEXT NOT NULL CHECK (json_valid(entries_json))
        ) STRICT;
        CREATE INDEX sessions_owner_updated ON sessions (owner, updated_at DESC);
        PRAGMA user_version = 1;
      `)
    }
    database.exec('COMMIT')
  } catch (error) {
    database.exec('ROLLBACK')
    throw error
  }
}

const sessionColumns = `
  id, title, started_at AS startedAt, created_at AS createdAt, updated_at AS updatedAt, entry_count AS entryCount
`

function transform(row) {
  if (!row) return null
  const { entries_json: entries, ...session } = row
  return { ...session, entries: JSON.parse(entries) }
}

const searchKey = (value) => value.normalize('NFC').toLowerCase()

export function openRecapStore(file = ':memory:') {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
  const database = new DatabaseSync(file)
  try {
    database.exec('PRAGMA busy_timeout = 3000; PRAGMA journal_mode = WAL;')
    migrate(database)
  } catch (error) {
    database.close()
    throw error
  }

  const list = database.prepare(`
    SELECT ${sessionColumns} FROM sessions
    WHERE owner = ? AND instr(searchable_title, ?) > 0
    ORDER BY updated_at DESC, created_at DESC, id
  `)
  const read = database.prepare(`
    SELECT ${sessionColumns}, notes, entries_json FROM sessions WHERE owner = ? AND id = ?
  `)
  const insert = database.prepare(`
    INSERT INTO sessions (
      id, owner, title, searchable_title, notes, started_at, created_at, updated_at, entry_count, entries_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const update = database.prepare(`
    UPDATE sessions
    SET title = ?, searchable_title = ?, notes = ?, updated_at = ?, entry_count = ?, entries_json = ?
    WHERE owner = ? AND id = ?
  `)
  const remove = database.prepare('DELETE FROM sessions WHERE owner = ? AND id = ?')

  return {
    list(owner, query) {
      return list.all(owner, searchKey(query))
    },
    read(owner, id) {
      return transform(read.get(owner, id))
    },
    create(owner, { title, notes, startedAt, entries }) {
      const id = randomUUID()
      const now = Date.now()
      insert.run(id, owner, title, searchKey(title), notes, startedAt, now, now, entries.length, JSON.stringify(entries))
      return transform(read.get(owner, id))
    },
    update(owner, id, fields) {
      const existing = transform(read.get(owner, id))
      if (!existing) return null

      const { title, notes, entries } = { ...existing, ...fields }
      update.run(title, searchKey(title), notes, Date.now(), entries.length, JSON.stringify(entries), owner, id)
      return transform(read.get(owner, id))
    },
    remove(owner, id) {
      return remove.run(owner, id).changes === 1
    },
    close() {
      database.close()
    },
  }
}
