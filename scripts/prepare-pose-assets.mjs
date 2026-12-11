import { createHash } from 'node:crypto'
import { cp, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const models = [
  {
    fileName: 'pose_landmarker_lite.task',
    url: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task',
    sha256: '59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a',
  },
  {
    fileName: 'hand_landmarker.task',
    url: 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
    sha256: 'fbc2a30080c3c557093b5ddfc334698132eb341044ccee322ccf8bcf3607cde1',
  },
  {
    fileName: 'face_landmarker.task',
    url: 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task',
    sha256: '64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff',
  },
]
const assetDir = fileURLToPath(new URL('../public/mediapipe/', import.meta.url))
const require = createRequire(import.meta.url)
const packageDir = dirname(require.resolve('@mediapipe/tasks-vision'))
const { version } = JSON.parse(await readFile(join(packageDir, 'package.json'), 'utf8'))
const lockfile = JSON.parse(await readFile(new URL('../package-lock.json', import.meta.url), 'utf8'))

if (version !== lockfile.packages['node_modules/@mediapipe/tasks-vision']?.version) {
  throw new Error('MediaPipe differs from package-lock.json. Run npm ci and try again.')
}

function isValidModel(bytes, sha256) {
  return createHash('sha256').update(bytes).digest('hex') === sha256
}

async function prepareModel({ fileName, url, sha256 }) {
  const modelPath = join(assetDir, fileName)
  const existingModel = await readFile(modelPath).catch((error) => {
    if (error.code !== 'ENOENT') throw error
    return null
  })
  if (existingModel && isValidModel(existingModel, sha256)) return

  const response = await fetch(url, { signal: AbortSignal.timeout(45_000) }).catch((cause) => {
    throw new Error(`Could not download ${fileName} from ${url}`, { cause })
  })
  if (!response.ok) {
    throw new Error(`The ${fileName} download returned HTTP ${response.status} at ${url}`)
  }
  const model = new Uint8Array(await response.arrayBuffer())
  if (!isValidModel(model, sha256)) {
    throw new Error(`The downloaded ${fileName} did not match its expected SHA-256.`)
  }

  const stagingDir = await mkdtemp(join(assetDir, '.prepare-'))
  try {
    const stagedModel = join(stagingDir, fileName)
    await writeFile(stagedModel, model)
    await rename(stagedModel, modelPath)
  } finally {
    await rm(stagingDir, { recursive: true, force: true })
  }
}

await mkdir(assetDir, { recursive: true })
await Promise.all(models.map(prepareModel))
await Promise.all([
  cp(join(packageDir, 'wasm'), join(assetDir, 'wasm'), { recursive: true }),
  cp(join(packageDir, 'LICENSE'), join(assetDir, 'LICENSE')),
  cp(join(packageDir, 'NOTICE'), join(assetDir, 'NOTICE')),
])
console.log(`Prepared the verified pose, hand, and face models and MediaPipe ${version} WASM in public/mediapipe.`)
