import { openRecapStore, recapDatabasePath } from './recapStore.mjs'

const database = openRecapStore(recapDatabasePath())
database.close()
console.log('Movemento recap database is up to date.')
