/**
 * Host half Typert manifest for dsh-text-annotator.
 *
 * The browser reads files through the shipped workspaceFiles Remote. Its own
 * `textAnnotator/writeFile` Remote is declared here for the Host side; the
 * browser half mounts the matching Client contribution from client.js.
 *
 * Codecs are self-contained: no Zod or Schemastery runtime is resolved from
 * the DSH installation, so the linked bundle works across DSH 0.2.x and 0.3.x.
 * The Host Gateway invokes `codec.create().parse(value)` while decoding.
 */

const MAX_PATH_CHARS = 32768
const MAX_SESSION_ID_CHARS = 512
const MAX_VERSION_CHARS = 1024
const MAX_EDIT_BYTES = 2 * 1024 * 1024

function invalid(message) {
  throw new TypeError('text-annotator: ' + message)
}

function stringField(value, field, maximum) {
  if (typeof value !== 'string' || value.length === 0) invalid(`${field} must be a non-empty string`)
  if (value.length > maximum) invalid(`${field} is longer than ${maximum} characters`)
  return value
}

function objectField(value, field) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) invalid(`${field} must be an object`)
  return value
}

/** Validate one `writeFile` request object. */
function parseWriteRequest(value) {
  const request = objectField(value, 'request')
  const content = request.content
  if (typeof content !== 'string') invalid('content must be a string')
  if (content.length > MAX_EDIT_BYTES) invalid('content is larger than 2 MiB')
  return {
    sessionId: stringField(request.sessionId, 'sessionId', MAX_SESSION_ID_CHARS),
    path: stringField(request.path, 'path', MAX_PATH_CHARS),
    content,
    expectedVersion: stringField(request.expectedVersion, 'expectedVersion', MAX_VERSION_CHARS),
  }
}

/** Validate one `writeFile` result object. */
function parseWriteResult(value) {
  const result = objectField(value, 'result')
  return {
    version: stringField(result.version, 'version', MAX_VERSION_CHARS),
    absolutePath: stringField(result.absolutePath, 'absolutePath', MAX_PATH_CHARS),
  }
}

/** A strict codec exposing the `create().parse()` boundary the Gateway uses. */
function strictCodec(name, parse) {
  const schema = { parse }
  return {
    mode: 'strict',
    typeSymbol: 'dsh-text-annotator#' + name,
    schema,
    create: () => schema,
  }
}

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
      codec: strictCodec('WriteFileRequest', parseWriteRequest),
    }],
    result: strictCodec('WriteFileResult', parseWriteResult),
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
