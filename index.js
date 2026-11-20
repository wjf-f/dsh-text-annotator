/**
 * Host half of dsh-text-annotator.
 *
 * The browser reads files through the shipped workspaceFiles Remote. Writes use
 * this package's own narrow `textAnnotator/writeFile` Remote, declared in
 * typert.host.js. Resolution and the write run under the Session's current
 * sandbox policy, and replaceIfVersion prevents an editor from overwriting a
 * file that changed after the editor loaded it.
 */
export const inject = ['fs', 'sessions', 'sandboxPolicy']

export function apply(ctx) {
  ctx.provide('textAnnotator', {
    /**
     * Replace one UTF-8 text file after checking its loaded version.
     * @param {object} request - Session, path, complete content, and read version.
     * @returns {Promise<{version: string, absolutePath: string}>} written version and path.
     */
    async writeFile(request) {
      const { sessionId, path, content, expectedVersion } = request
      const session = ctx.sessions.get(sessionId)
      if (session === undefined) throw new Error(`text-annotator: session "${sessionId}" is not live`)
      const cwd = session.header.cwd
      if (typeof cwd !== 'string' || cwd.length === 0) {
        throw new Error('text-annotator: the session has no workspace directory')
      }
      const target = await ctx.fs.resolve(path, { cwd })
      const stat = await ctx.fs.stat(target)
      if (stat === undefined || stat.type !== 'file') {
        throw new Error('text-annotator: the target is not a regular file')
      }
      const outcome = await ctx.fs.writeText(
        target,
        content,
        { kind: 'replaceIfVersion', version: expectedVersion },
        undefined,
        ctx.sandboxPolicy.resolve({ session }),
      )
      return { version: outcome.version, absolutePath: ctx.fs.processPath(target) }
    },
  })
}
