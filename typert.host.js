import { realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'

// A linked bundle has no package-local node_modules. Resolve the schema runtime
// from the DSH installation that is loading this manifest, not from the source
// checkout's incidental parent directories.
// DSH_INSTALL_DIR is a directory (or package.json); argv[1] is a file,
// often the npm bin symlink. Resolve that symlink before looking up dependencies.
const installDir = process.env.DSH_INSTALL_DIR
const anchors = [
  installDir && (installDir.endsWith('.json') ? installDir : resolve(installDir, 'package.json')),
  process.argv[1],
].filter(Boolean)
let z
for (const anchor of anchors) {
  try {
    const require = createRequire(realpathSync(anchor))
    z = require('@deepseek-ai/schemastery')
    break
  } catch (_error) { /* try the next runtime anchor */ }
}
if (!z) throw new Error('dsh-text-annotator: cannot resolve @deepseek-ai/schemastery from the running DSH installation')

const strictCodec = (name, schema) => ({
  mode: 'strict',
  typeSymbol: 'dsh-text-annotator#' + name,
  schema,
  create: () => schema,
})

const writeRequest = z.object({
  sessionId: z.string().min(1).max(512),
  path: z.string().min(1).max(32768),
  content: z.string().max(2 * 1024 * 1024),
  expectedVersion: z.string().min(1).max(1024),
})

const writeResult = z.object({
  version: z.string().min(1),
  absolutePath: z.string().min(1),
})

export const TYPERT = {
  package: 'dsh-text-annotator',
  face: 'host',
  schemas: [],
  invocations: [{
    id: 'dsh-text-annotator#textAnnotator/writeFile',
    service: 'textAnnotator',
    namespace: 'textAnnotator',
    method: 'writeFile',
    invocation: { kind: 'direct' },
    parameters: [{
      name: 'request',
      wire: 'request',
      source: 'json',
      codec: strictCodec('WriteFileRequest', writeRequest),
    }],
    result: strictCodec('WriteFileResult', writeResult),
  }],
  model: {
    services: [{
      key: 'textAnnotator',
      exportName: 'textAnnotator',
      tags: [],
      description: 'Version-guarded UTF-8 writes for the text annotation panel.',
      members: [{
        kind: 'method',
        name: 'writeFile',
        signature: 'writeFile(request: WriteFileRequest): Promise<WriteFileResult>',
      }],
      types: [],
    }],
    events: [],
    objects: [],
  },
}

export default TYPERT
