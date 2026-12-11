import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createClipApp } from './app.mjs'
import { createGoogleAnalyzer, readClipConfig } from './gemini.mjs'
import { openRecapStore, recapDatabasePath } from './recapStore.mjs'

const config = readClipConfig(process.env)
const recapStore = openRecapStore(recapDatabasePath())
const dist = fileURLToPath(new URL('../dist/', import.meta.url))
const sitePath = existsSync(join(dist, 'index.html')) ? dist : undefined
const app = createClipApp({ analyze: config.configured ? createGoogleAnalyzer(config) : undefined, recapStore, sitePath })
const server = app.listen(3001, '127.0.0.1', () => {
  console.log(`Movemento ${sitePath ? 'site and API' : 'API'} listening on http://127.0.0.1:3001`)
  if (!config.configured) console.log('Clip analysis needs server configuration.')
})
server.headersTimeout = 10_000
server.requestTimeout = 20_000
server.on('close', () => recapStore.close())
