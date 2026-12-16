/**
 * dsh-text-annotator — browser half.
 *
 * One right-Sidebar page type (`textAnnotator`) that renders a workspace text
 * file line by line, maps the user's line selection to a quote, and sends the
 * quote plus the written note into the Session that owns the tab.
 *
 * What it uses from the running Harness, and nothing else:
 * - `ctx.sidebarRightTabs` for the page type (stage one of a tab type, exactly
 *   as a shipped page does).
 * - `ctx.slots` for the body and chip title seats under this type's own id.
 * - `ctx.remote.workspaceFiles` (declared as that key, not just `remote`) for the
 *   line reads and the directory listing; the reads take the Session identity on
 *   the wire.
 * - `ctx.locale` for every visible string, and `--dsw-alias-*` theme tokens for
 *   every color, so light and dark themes both come from the host.
 * - the scope-addressed prompt: the Agent scope a Session is borrowed as carries
 *   no `inject` list, so `scope.conversation` is refused by the injection check
 *   and `scope.get('conversation').send(text)` is the form that resolves. Every
 *   other service this module touches is declared in the `inject` array below,
 *   and remote namespaces are declared as their own keys.
 *
 * Deliberate limits: reads are paged (400 lines a page) so a large file costs
 * one page of memory; the quote is capped in lines and characters; the sent
 * panel remembers only its open file per Session and tab; sent annotations live
 * only in the session log, never in a second panel-local history.
 *
 * The module is plain JavaScript for the browser module table: no build step,
 * no bundled copy of React, and no import of a Harness Client package.
 */
window.__ModuleLoader__.load({
  id: 'dsh-text-annotator',
  factory(require) {
    'use strict'
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useLayoutEffect, useRef, useState } = React

    /** This bundle's locale namespace. */
    const NS = 'textAnnotator'
    /** Implementation identity in the tab system: the key its body and title register under. */
    const TAB_ID = 'dsh-text-annotator/annotations'
    /** The tab kind `openTab` names. */
    const TAB_KIND = 'textAnnotator'
    /** Storage prefix; one key per Session and tab holds that panel's state. */
    const STORAGE_PREFIX = 'dsh.text-annotator.v1.'
    /** Lines asked for per read; the Host's own page cap still wins. */
    const PAGE_LINES = 400
    /** Quote caps, so one selection cannot flood the prompt. */
    const MAX_QUOTE_LINES = 40
    const MAX_QUOTE_CHARS = 4000
    const MAX_LINE_CHARS = 400
    /** Complete-file editing cap, also enforced by the write schema. */
    const MAX_EDIT_BYTES = 2 * 1024 * 1024
    /**
     * Client-side contribution for this plugin's write Remote.
     *
     * DSH 0.3 mounts only the built-in Host-for-Client contributions in
     * `dsh-api-remotes`; a third-party namespace is not discovered at runtime.
     * The plugin mounts its own contribution through `ctx.remote.$mount()`, and
     * then `remote.textAnnotator` becomes a normal traced child service.
     * Client codecs are not executed for unary calls; they still carry the
     * strict shape the Gateway validates when mounting.
     */
    const passThroughCodec = function (name) {
      const schema = { parse: function (value) { return value } }
      return { mode: 'strict', typeSymbol: 'dsh-text-annotator#' + name, schema: schema, create: function () { return schema } }
    }
    const WRITE_REMOTE_CONTRIBUTION = {
      package: 'dsh-text-annotator',
      descriptors: [{
        id: 'dsh-text-annotator#textAnnotator/writeFile',
        service: 'textAnnotator',
        namespace: 'textAnnotator',
        method: 'writeFile',
        invocation: { kind: 'direct' },
        parameters: [{
          name: 'request',
          wire: 'request',
          source: 'json',
          codec: passThroughCodec('WriteFileRequest'),
        }],
        result: passThroughCodec('WriteFileResult'),
      }],
    }

    const zh = {
      'tab.title': '文本标注',
      'guide.description': '打开工作区里的文本，按行标注并发送到当前会话。',
      'panel.noFile': '未选择文件',
      'panel.browse': '浏览工作区文件',
      'panel.closePicker': '收起文件列表',
      'panel.reload': '重新读取',
      'panel.loading': '正在读取…',
      'panel.error': '无法读取这个文件',
      'panel.retry': '重试',
      'panel.loadMore': '加载更多（已加载 {count} 行）',
      'panel.loadingMore': '正在加载…',
      'panel.empty': '这个文件没有内容。',
      'picker.title': '选择文件',
      'picker.outsideWorkspace': '这个目录链接到了工作区外，无法在工作区树中展开。你仍可在路径框输入具体文件路径。',
      'picker.backRoot': '返回工作区根目录',
      'picker.entryCount': '{count} 项',
      'picker.placeholder': '工作区相对路径或绝对路径',
      'picker.open': '打开',
      'picker.empty': '这个目录里没有可显示的文件。',
      'picker.loading': '正在列出目录…',
      'picker.truncated': '目录条目过多，只显示了开头部分。',
      'picker.hint': '目录可就地展开或收起；文件会在新标签页打开，也可输入完整路径。',
      'composer.idle': '点一行选中，再点一次取消；Shift 点可连选，也可直接划选。',
      'composer.selected': '已选第 {line} 行',
      'composer.selectedRange': '已选第 {from}–{to} 行（{count} 行）',
      'composer.selectedMany': '已选 {count} 行（第 {list} 行）',
      'composer.placeholder': '添加评论…',
      'composer.dragHint': '拖动空白边缘移动评论框',
      'composer.send': '发送到会话',
      'composer.sending': '发送中…',
      'composer.sent': '已发送到当前会话',
      'composer.failed': '发送失败：{message}',
      'composer.notLoaded': '所选行还没加载，请先点「加载更多」。',
      'line.select': '选中第 {line} 行',
      'quote.header': '【文本标注】{file} · {range}',
      'quote.line': '第 {line} 行',
      'quote.range': '第 {from}–{to} 行',
      'quote.lines': '第 {list} 行',
      'list.separator': '、',
      'quote.note': '标注：{note}',
      'quote.bare': '标注：（无备注，仅引用以上内容）',
      'quote.truncated': '（选区较长，只引用前 {count} 行）',
      'error.noFiles': '当前连接无法读取工作区文件。',
      'error.unknown': '未知错误',
      'mode.annotate': '标注',
      'mode.annotateHint': '开启或关闭选行标注',
      'mode.edit': '编辑',
      'mode.editHint': '编辑并保存文件',
      'viewer.wrapOn': '开启自动换行',
      'viewer.wrapOff': '取消自动换行',
      'edit.loading': '正在加载完整文件…',
      'edit.loadFailed': '无法进入编辑：{message}',
      'edit.save': '保存',
      'edit.saving': '保存中…',
      'edit.discard': '放弃修改',
      'edit.dirty': '有未保存修改',
      'edit.clean': '已保存',
      'edit.unsaved': '有未保存修改，请先保存或放弃修改',
      'edit.saved': '文件已保存',
      'edit.failed': '保存失败：{message}',
      'edit.hint': '⌘/Ctrl + S 保存',
      'edit.stale': '文件已在别处修改，未覆盖。请重新打开后再编辑。',
      'edit.tooLarge': '文件超过 2 MiB，不能在面板中编辑。',
    }

    const en = {
      'tab.title': 'Text annotations',
      'guide.description': 'Open a workspace text, annotate its lines, and send them to this session.',
      'panel.noFile': 'No file selected',
      'panel.browse': 'Browse workspace files',
      'panel.closePicker': 'Hide the file list',
      'panel.reload': 'Read the file again',
      'panel.loading': 'Reading…',
      'panel.error': 'This file could not be read',
      'panel.retry': 'Retry',
      'panel.loadMore': 'Load more ({count} lines loaded)',
      'panel.loadingMore': 'Loading…',
      'panel.empty': 'This file is empty.',
      'picker.title': 'Choose a file',
      'picker.outsideWorkspace': 'This directory links outside the workspace and cannot be expanded here. You can still enter a full file path.',
      'picker.backRoot': 'Back to workspace root',
      'picker.entryCount': '{count} entries',
      'picker.placeholder': 'Workspace-relative or absolute path',
      'picker.open': 'Open',
      'picker.empty': 'No displayable file in this directory.',
      'picker.loading': 'Listing the directory…',
      'picker.truncated': 'The directory holds more entries than are listed here.',
      'picker.hint': 'Expand folders in place; files open in new tabs, and a full path can be typed.',
      'composer.idle': 'Click a line to select it, click it again to drop it; shift-click adds a range.',
      'composer.selected': 'Line {line} selected',
      'composer.selectedRange': 'Lines {from}–{to} selected ({count} lines)',
      'composer.selectedMany': '{count} lines selected (lines {list})',
      'composer.placeholder': 'Add a comment…',
      'composer.dragHint': 'Drag an empty edge to move the comment box',
      'composer.send': 'Send to session',
      'composer.sending': 'Sending…',
      'composer.sent': 'Sent to the current session',
      'composer.failed': 'Sending failed: {message}',
      'composer.notLoaded': 'Those lines are not loaded yet; use Load more first.',
      'line.select': 'Select line {line}',
      'quote.header': 'Text annotation · {file} · {range}',
      'quote.line': 'line {line}',
      'quote.range': 'lines {from}–{to}',
      'quote.lines': 'lines {list}',
      'list.separator': ', ',
      'quote.note': 'Note: {note}',
      'quote.bare': 'Note: (none — the quoted lines are the annotation)',
      'quote.truncated': '(long selection; only the first {count} lines are quoted)',
      'error.noFiles': 'This connection cannot read workspace files.',
      'error.unknown': 'Unknown error',
      'mode.annotate': 'Annotate',
      'mode.annotateHint': 'Toggle line annotations',
      'mode.edit': 'Edit',
      'mode.editHint': 'Edit and save this file',
      'viewer.wrapOn': 'Wrap long lines',
      'viewer.wrapOff': 'Disable line wrapping',
      'edit.loading': 'Loading the complete file…',
      'edit.loadFailed': 'Cannot start editing: {message}',
      'edit.save': 'Save',
      'edit.saving': 'Saving…',
      'edit.discard': 'Discard changes',
      'edit.dirty': 'Unsaved changes',
      'edit.clean': 'Saved',
      'edit.unsaved': 'Save or discard your changes before leaving edit mode',
      'edit.saved': 'File saved',
      'edit.failed': 'Saving failed: {message}',
      'edit.hint': '⌘/Ctrl + S saves',
      'edit.stale': 'The file changed elsewhere and was not overwritten. Reopen it before editing.',
      'edit.tooLarge': 'Files over 2 MiB cannot be edited in this panel.',
    }

    /** File extensions the picker lists; anything else can still be typed as a path. */
    const TEXT_EXTENSIONS = [
      'txt', 'text', 'md', 'markdown', 'mdx', 'rst', 'log', 'csv', 'tsv', 'json', 'jsonl',
      'yaml', 'yml', 'toml', 'ini', 'cfg', 'conf', 'env', 'properties', 'gradle',
      'js', 'jsx', 'mjs', 'cjs', 'ts', 'tsx', 'mts', 'cts', 'py', 'pyi', 'rb', 'go', 'rs',
      'java', 'kt', 'kts', 'scala', 'c', 'h', 'cc', 'cpp', 'hpp', 'm', 'mm', 'cs', 'swift',
      'php', 'pl', 'lua', 'r', 'jl', 'ex', 'exs', 'erl', 'hs', 'clj', 'sql', 'sh', 'bash',
      'zsh', 'fish', 'ps1', 'bat', 'cmd', 'html', 'htm', 'css', 'scss', 'sass', 'less',
      'vue', 'svelte', 'xml', 'svg', 'proto', 'graphql', 'gql', 'diff', 'patch', 'ipynb',
    ]

    /* ------------------------------------------------------------------ */
    /* small helpers                                                       */
    /* ------------------------------------------------------------------ */

    /** Identity translate, used only when the slot supplies none. */
    function identity(key) {
      return key
    }

    /** Last path segment. */
    function basename(path) {
      const text = String(path === undefined || path === null ? '' : path)
      const cut = Math.max(text.lastIndexOf('/'), text.lastIndexOf('\\'))
      return cut >= 0 ? text.slice(cut + 1) || text : text
    }

    /** Parent of a workspace-relative or absolute path, or '' at the top. */
    function parentOf(path) {
      const text = String(path || '').replace(/\/+$/, '')
      const cut = text.lastIndexOf('/')
      return cut > 0 ? text.slice(0, cut) : ''
    }

    /** Join a directory and a child name. */
    function joinPath(directory, name) {
      const head = String(directory || '').replace(/\/+$/, '')
      return head ? head + '/' + name : name
    }

    /** Compare two directory paths ignoring trailing separators. */
    function samePath(left, right) {
      return String(left || '').replace(/[/\\]+$/, '') === String(right || '').replace(/[/\\]+$/, '')
    }

    /** Whether the picker offers this file name. */
    function looksLikeText(name) {
      const text = String(name || '')
      const dot = text.lastIndexOf('.')
      if (dot < 0 || dot === text.length - 1) return true
      return TEXT_EXTENSIONS.indexOf(text.slice(dot + 1).toLowerCase()) >= 0
    }

    /** Human byte size for one listing row. */
    function formatBytes(size) {
      const value = Number(size)
      if (!Number.isFinite(value) || value < 0) return ''
      if (value < 1024) return value + ' B'
      if (value < 1024 * 1024) return (value / 1024).toFixed(1) + ' KB'
      return (value / (1024 * 1024)).toFixed(1) + ' MB'
    }

    /** Error text for a rejected call or a Remote failure. */
    function messageOf(error, t) {
      if (error && typeof error === 'object' && typeof error.message === 'string' && error.message) return error.message
      if (typeof error === 'string' && error) return error
      return t('error.unknown')
    }

    /** Human guidance for a directory the Host cannot list. */
    function pickerMessageOf(error, t) {
      const code = error && typeof error === 'object' ? error.code : undefined
      const raw = messageOf(error, t)
      if (code === 'workspace-file/outside-workspace' || raw.indexOf('outside the workspace') >= 0) {
        return t('picker.outsideWorkspace')
      }
      return raw
    }

    /**
     * Read a Remote result as a value.
     *
     * `ctx.remote` namespaces answer with `{ ok, value } | { ok: false, error }`;
     * the plain shape is accepted too, so the panel does not depend on which one
     * this deployment's generated client exposes.
     */
    function unwrap(result) {
      if (result && typeof result === 'object' && typeof result.ok === 'boolean') {
        if (result.ok) return result.value
        const failure = result.error || {}
        const error = new Error(failure.message || failure.code || 'request failed')
        if (typeof failure.code === 'string') error.code = failure.code
        throw error
      }
      return result
    }

    /** The page's lines, honoring the Host's empty-page and single-empty-line cases. */
    function pageLines(data) {
      const lines = Number(data && data.lines)
      if (!Number.isFinite(lines) || lines <= 0) return []
      return String(data.text === undefined ? '' : data.text).split('\n')
    }

    /** One stored panel document, or null. */
    function readStored(storageKey) {
      if (typeof localStorage === 'undefined') return null
      try {
        const raw = localStorage.getItem(STORAGE_PREFIX + storageKey)
        if (!raw) return null
        const parsed = JSON.parse(raw)
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
        const path = typeof parsed.path === 'string' ? parsed.path : ''
        return {
          path: path,
          pickerRoot: typeof parsed.pickerRoot === 'string' ? parsed.pickerRoot : '',
          wrap: parsed.wrap !== false,
          pickerExpanded: Array.isArray(parsed.pickerExpanded)
            ? parsed.pickerExpanded.filter(function valid(value) { return typeof value === 'string' }).slice(0, 200)
            : [],
        }
      } catch (_error) {
        return null
      }
    }

    /** Sorted, unique, 1-based line numbers. */
    function sortedLines(numbers) {
      const seen = Object.create(null)
      const kept = []
      for (const value of numbers) {
        if (typeof value !== 'number' || !Number.isFinite(value) || value < 1) continue
        const key = String(value)
        if (seen[key] === true) continue
        seen[key] = true
        kept.push(value)
      }
      kept.sort(function asc(left, right) { return left - right })
      return kept
    }

    /** Contiguous runs of a sorted line list, as inclusive [first, last] pairs. */
    function describeRuns(numbers) {
      const runs = []
      let first = 0
      let last = 0
      for (const line of numbers) {
        if (first === 0) {
          first = line
          last = line
          continue
        }
        if (line === last + 1) {
          last = line
          continue
        }
        runs.push([first, last])
        first = line
        last = line
      }
      if (first !== 0) runs.push([first, last])
      return runs
    }

    /** A compact "3、7–9、12" style list of the selected runs. */
    function compactRuns(numbers, t) {
      return describeRuns(numbers).map(function runText(run) {
        return run[0] === run[1] ? String(run[0]) : run[0] + '–' + run[1]
      }).join(t('list.separator'))
    }

    /** The header phrase naming a selection: one line, one range, or a list. */
    function rangeLabel(numbers, t) {
      const runs = describeRuns(numbers)
      if (runs.length === 1) {
        return runs[0][0] === runs[0][1]
          ? t('quote.line', { line: String(runs[0][0]) })
          : t('quote.range', { from: String(runs[0][0]), to: String(runs[0][1]) })
      }
      return t('quote.lines', { list: compactRuns(numbers, t) })
    }

    /** The composer's one-line summary of a selection. */
    function selectionSummary(numbers, t) {
      if (numbers.length === 0) return t('composer.idle')
      const runs = describeRuns(numbers)
      if (runs.length === 1 && runs[0][0] === runs[0][1]) {
        return t('composer.selected', { line: String(runs[0][0]) })
      }
      if (runs.length === 1) {
        return t('composer.selectedRange', {
          from: String(runs[0][0]), to: String(runs[0][1]), count: String(numbers.length),
        })
      }
      return t('composer.selectedMany', { count: String(numbers.length), list: compactRuns(numbers, t) })
    }

    /** Add one line to a selection, or drop it when it is already there. */
    function toggleLine(numbers, line) {
      return numbers.indexOf(line) >= 0
        ? numbers.filter(function keep(value) { return value !== line })
        : sortedLines(numbers.concat([line]))
    }

    /** Union a selection with an inclusive range. */
    function unionRange(numbers, from, to) {
      const extra = []
      for (let line = Math.min(from, to); line <= Math.max(from, to); line += 1) extra.push(line)
      return sortedLines(numbers.concat(extra))
    }

    /** Replace one panel's stored state; failures leave the panel working. */
    function writeStored(storageKey, state) {
      if (typeof localStorage === 'undefined') return
      try {
        localStorage.setItem(STORAGE_PREFIX + storageKey, JSON.stringify({
          path: state.path,
          pickerRoot: state.pickerRoot || '',
          wrap: state.wrap !== false,
          pickerExpanded: state.pickerExpanded || [],
        }))
      } catch (_error) {
        /* A full or blocked storage keeps the panel usable in memory. */
      }
    }

    /**
     * Build the prompt text for one annotation.
     *
     * Only the selected lines are quoted, in file order, with a `> …` marker
     * wherever the selection skips lines, so a note on two distant passages
     * still reads as two passages.
     */
    function buildMessage(target, numbers, sourceLines, note, t) {
      const range = rangeLabel(numbers, t)
      const quoted = []
      let budget = MAX_QUOTE_CHARS
      let previous = 0
      let count = 0
      for (const line of numbers) {
        if (count >= MAX_QUOTE_LINES) break
        if (previous !== 0 && line !== previous + 1) quoted.push('> …')
        const raw = String(sourceLines[line - 1] === undefined ? '' : sourceLines[line - 1])
        const clipped = raw.length > MAX_LINE_CHARS ? raw.slice(0, MAX_LINE_CHARS) + '…' : raw
        if (count > 0 && clipped.length > budget) break
        budget -= clipped.length
        quoted.push('> ' + line + ' | ' + clipped)
        previous = line
        count += 1
      }
      const parts = [t('quote.header', { file: target, range: range }), quoted.join('\n')]
      if (count < numbers.length) parts.push(t('quote.truncated', { count: String(count) }))
      const trimmed = String(note || '').trim()
      parts.push(trimmed ? t('quote.note', { note: trimmed }) : t('quote.bare'))
      return parts.join('\n\n')
    }

    /* ------------------------------------------------------------------ */
    /* artwork                                                            */
    /* ------------------------------------------------------------------ */

    /** Annotation mode glyph: a quiet, readable comment bubble. */
    function AnnotateIcon(props) {
      const size = props && typeof props.size === 'number' ? props.size : 16
      return h('svg', {
        viewBox: '0 0 24 24', width: size, height: size, fill: 'none',
        'aria-hidden': true, focusable: false, className: props && props.className,
      },
        h('path', {
          d: 'M5 4.75h14a2.25 2.25 0 0 1 2.25 2.25v8.5A2.25 2.25 0 0 1 19 17.75h-8.2l-4.9 3.35v-3.35H5A2.25 2.25 0 0 1 2.75 15.5V7A2.25 2.25 0 0 1 5 4.75z',
          stroke: 'currentColor', strokeWidth: 1.65, strokeLinecap: 'round', strokeLinejoin: 'round',
        }),
        h('path', {
          d: 'M7.5 9.25h9M7.5 13h6',
          stroke: 'currentColor', strokeWidth: 1.65, strokeLinecap: 'round',
        }),
      )
    }

    /** Edit mode glyph, drawn on the same 24-unit grid and stroke as annotation. */
    function EditIcon(props) {
      const size = props && typeof props.size === 'number' ? props.size : 16
      return h('svg', {
        viewBox: '0 0 24 24', width: size, height: size, fill: 'none',
        'aria-hidden': true, focusable: false, className: props && props.className,
      },
        h('path', {
          d: 'm16.8 3.6 3.6 3.6a1.8 1.8 0 0 1 0 2.55l-9.9 9.9L5.2 21l1.35-5.3 9.9-9.9a1.8 1.8 0 0 1 2.55 0z',
          stroke: 'currentColor', strokeWidth: 1.65, strokeLinecap: 'round', strokeLinejoin: 'round',
        }),
        h('path', {
          d: 'm14.9 7.25 3.85 3.85M5.2 21h14.3',
          stroke: 'currentColor', strokeWidth: 1.65, strokeLinecap: 'round',
        }),
      )
    }

    /** Paper-plane glyph for the floating composer's send action. */
    function SendIcon() {
      return h('svg', { viewBox: '0 0 24 24', width: 16, height: 16, fill: 'none', 'aria-hidden': true, focusable: false },
        h('path', { d: 'm21 3-7.2 18-3.8-8.2L2 9l19-6z', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round' }),
        h('path', { d: 'M21 3 10 12.8', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' }),
      )
    }

    /** Folder glyph for the browse control. */
    function FolderIcon() {
      return h('svg', { viewBox: '0 0 20 20', width: 15, height: 15, fill: 'none', 'aria-hidden': true, focusable: false },
        h('path', {
          d: 'M2.6 5.4c0-.8.6-1.4 1.4-1.4h3l1.6 1.8h6.8c.8 0 1.4.6 1.4 1.4v6.4c0 .8-.6 1.4-1.4 1.4H4c-.8 0-1.4-.6-1.4-1.4V5.4z',
          stroke: 'currentColor', strokeWidth: 1.4, strokeLinejoin: 'round',
        }),
      )
    }

    /** Document glyph shared by the file bar and file rows. */
    function FileIcon() {
      return h('svg', { viewBox: '0 0 20 20', width: 15, height: 15, fill: 'none', 'aria-hidden': true, focusable: false },
        h('path', { d: 'M5 2.8h5.2L14.8 7v10.2H5V2.8z', stroke: 'currentColor', strokeWidth: 1.35, strokeLinejoin: 'round' }),
        h('path', { d: 'M10.2 2.8V7h4.6M7.5 10h5M7.5 12.8h5', stroke: 'currentColor', strokeWidth: 1.35, strokeLinecap: 'round', strokeLinejoin: 'round' }),
      )
    }

    /** Forward chevron for a directory row. */
    function ChevronRightIcon() {
      return h('svg', { viewBox: '0 0 16 16', width: 13, height: 13, fill: 'none', 'aria-hidden': true, focusable: false },
        h('path', { d: 'm6 3.5 4.5 4.5L6 12.5', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round' }),
      )
    }

    /** Wrap and reload glyphs in the same 24-grid family as the mode icons. */
    function WrapIcon(props) {
      const size = props && typeof props.size === 'number' ? props.size : 16
      return h('svg', {
        viewBox: '0 0 24 24', width: size, height: size, fill: 'none',
        'aria-hidden': true, focusable: false, className: props && props.className,
      },
        h('path', {
          d: 'M4 6h16M4 12h11a3.5 3.5 0 0 1 0 7H9M4 19h2',
          stroke: 'currentColor', strokeWidth: 1.65, strokeLinecap: 'round', strokeLinejoin: 'round',
        }),
        h('path', {
          d: 'm11.5 16-3 3 3 3',
          stroke: 'currentColor', strokeWidth: 1.65, strokeLinecap: 'round', strokeLinejoin: 'round',
        }),
      )
    }

    /** Circular arrow for re-reading the current file. */
    function ReloadIcon(props) {
      const size = props && typeof props.size === 'number' ? props.size : 16
      return h('svg', {
        viewBox: '0 0 24 24', width: size, height: size, fill: 'none',
        'aria-hidden': true, focusable: false, className: props && props.className,
      },
        h('path', {
          d: 'M19.2 8.2A8 8 0 1 0 20 14',
          stroke: 'currentColor', strokeWidth: 1.65, strokeLinecap: 'round',
        }),
        h('path', {
          d: 'M20 4.5v4.8h-4.8',
          stroke: 'currentColor', strokeWidth: 1.65, strokeLinecap: 'round', strokeLinejoin: 'round',
        }),
      )
    }

    /* ------------------------------------------------------------------ */
    /* styles                                                             */
    /* ------------------------------------------------------------------ */

    // Every color is a host token: `interactive-bg-*` for hovers and active
    // rows, `state-business-primary` for the selection band, the button tokens
    // for the primary action, and `label-*` for text. The literal values are
    // only fallbacks for a renamed token.
    const CSS = `
      .dta-root{display:flex;flex-direction:column;height:100%;min-height:0;font-size:13px;line-height:20px;color:var(--dsw-alias-label-primary,inherit);}
      .dta-bar{display:flex;align-items:center;gap:6px;min-height:40px;box-sizing:border-box;padding:6px 10px;flex:none;border-bottom:.5px solid var(--dsw-alias-border-l3,rgba(128,128,128,.28));background:var(--dsw-alias-bg-layer-1,transparent);}
      .dta-file-icon{display:inline-flex;align-items:center;justify-content:center;flex:none;color:var(--dsw-alias-label-secondary,inherit);}
      .dta-file{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px;font-weight:500;line-height:18px;color:var(--dsw-alias-label-primary,inherit);}
      .dta-iconbtn{display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;flex:none;padding:0;border:0;border-radius:var(--dsw-radius-sm,6px);background:transparent;color:var(--dsw-alias-label-secondary,inherit);cursor:pointer;}
      @media (hover:hover){.dta-iconbtn:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.14));color:var(--dsw-alias-label-primary,inherit);}}
      .dta-iconbtn:disabled{opacity:.45;cursor:default;}
      .dta-iconbtn:disabled:hover{background:transparent;}
      .dta-iconbtn.is-active{color:var(--dsw-alias-state-business-primary,#4176e6);background:rgba(65,118,230,.1);background:color-mix(in srgb,var(--dsw-alias-state-business-primary,#4176e6) 10%,transparent);}
      .dta-editor-wrap{position:relative;flex:1 1 auto;min-height:120px;display:flex;align-items:stretch;padding:8px;overflow:hidden;}
      .dta-editor-frame{flex:1 1 auto;min-width:0;min-height:0;display:flex;align-items:stretch;box-sizing:border-box;border:1px solid var(--dsw-alias-border-l3,rgba(128,128,128,.3));border-radius:var(--dsw-radius-md,8px);background:var(--dsw-alias-bg-layer-1,transparent);overflow:hidden;}
      .dta-editor-frame:focus-within{border-color:var(--dsw-alias-state-business-primary,#4176e6);}
      .dta-editor-gutter{flex:none;box-sizing:border-box;overflow:hidden;padding:10px 8px 10px 6px;border-right:.5px solid var(--dsw-alias-border-l3,rgba(128,128,128,.25));background:var(--dsw-alias-bg-layer-2,transparent);color:var(--dsw-alias-label-caption,var(--dsw-alias-label-secondary,inherit));font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;line-height:1.65;text-align:right;font-variant-numeric:tabular-nums;user-select:none;-webkit-user-select:none;}
      .dta-editor-gutter-inner{display:flex;flex-direction:column;will-change:transform;}
      .dta-editor-lineno{flex:none;height:auto;line-height:1.65;white-space:pre;}
      .dta-editor{flex:1;min-width:0;min-height:100%;box-sizing:border-box;resize:none;padding:10px 12px;border:0;outline:none;background:transparent;color:var(--dsw-alias-label-primary,CanvasText);-webkit-text-fill-color:var(--dsw-alias-label-primary,CanvasText);font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;line-height:1.65;tab-size:2;white-space:pre;overflow:auto;}
      .dta-editor.is-wrap{white-space:pre-wrap;overflow-wrap:anywhere;word-break:break-word;}
      .dta-editor:disabled{opacity:.6;}
      .dta-editor-mirror{position:absolute;left:-99999px;top:0;visibility:hidden;pointer-events:none;box-sizing:border-box;margin:0;padding:0;border:0;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;line-height:1.65;tab-size:2;white-space:pre-wrap;overflow-wrap:anywhere;word-break:break-word;}
      .dta-editor-mirror-line{display:block;width:100%;box-sizing:border-box;white-space:pre-wrap;overflow-wrap:anywhere;word-break:break-word;}
      .dta-editor-dock{flex:none;display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:8px 10px;border-top:.5px solid var(--dsw-alias-border-l3,rgba(128,128,128,.28));font-size:12px;}
      .dta-editor-state{color:var(--dsw-alias-state-warn-primary,#b7791f);}
      .dta-editor-state.is-clean{color:var(--dsw-alias-label-tertiary,var(--dsw-alias-label-secondary,inherit));}
      .dta-editor-spacer{flex:1;}
      .dta-small-button{padding:4px 10px;border:.5px solid var(--dsw-alias-border-l3,rgba(128,128,128,.35));border-radius:var(--dsw-radius-sm,6px);background:transparent;color:inherit;font:inherit;font-size:12px;cursor:pointer;}
      .dta-small-button.is-primary{border-color:transparent;background:var(--dsw-alias-state-business-primary,#4176e6);color:var(--dsw-alias-label-primary-foreground,#fff);}
      .dta-small-button:disabled{opacity:.45;cursor:default;}
      .dta-iconbtn:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary,#4176e6));outline-offset:1px;}
      .dta-scroll{position:relative;flex:1 1 auto;min-height:120px;overflow:auto;padding:4px 0;}
      .dta-line{display:flex;gap:8px;align-items:baseline;box-sizing:border-box;padding:1px 10px 1px 0;border-top:1px solid transparent;border-bottom:1px solid transparent;white-space:pre;cursor:text;}
      @media (hover:hover){.dta-line:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.1));}}
      .dta-line.is-sel{background:rgba(65,118,230,.07);background:color-mix(in srgb,var(--dsw-alias-state-business-primary,#4176e6) 7%,transparent);}
      .dta-line.is-run-start{border-radius:3px 3px 0 0;}
      .dta-line.is-run-end{border-radius:0 0 3px 3px;}
      .dta-line.is-run-start.is-run-end{border-radius:3px;}
      .dta-ln{flex:none;width:3.6em;padding:0 4px 0 2px;border:0;border-radius:var(--dsw-radius-xs,4px);background:transparent;text-align:right;color:var(--dsw-alias-label-caption,var(--dsw-alias-label-secondary,inherit));font:inherit;font-size:12px;font-variant-numeric:tabular-nums;cursor:pointer;user-select:none;}
      @media (hover:hover){.dta-ln:hover{color:var(--dsw-alias-label-primary,inherit);background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.14));}}
      .dta-ln:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary,#4176e6));outline-offset:-1px;}
      .dta-tx{flex:1;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;line-height:19px;}
      .dta-scroll.is-wrap .dta-line{align-items:flex-start;white-space:pre-wrap;overflow-wrap:anywhere;}
      .dta-scroll.is-wrap .dta-tx{min-width:0;white-space:pre-wrap;overflow-wrap:anywhere;word-break:break-word;}
      .dta-center{padding:18px 14px;color:var(--dsw-alias-label-secondary,inherit);}
      .dta-center-error{color:var(--dsw-alias-state-error-primary,#d34b4b);}
      .dta-more-wrap{display:flex;justify-content:center;padding:8px 0 12px;}
      .dta-more{padding:4px 12px;border:.5px solid var(--dsw-alias-border-l3,rgba(128,128,128,.4));border-radius:var(--dsw-radius-sm,6px);background:transparent;color:var(--dsw-alias-label-primary,inherit);font:inherit;font-size:12px;cursor:pointer;}
      @media (hover:hover){.dta-more:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.14));}}
      .dta-picker{display:flex;flex-direction:column;flex:1 1 auto;min-height:0;gap:10px;padding:12px;}
      .dta-picker-heading{display:flex;align-items:center;justify-content:space-between;gap:8px;flex:none;}
      .dta-caption{font-size:13px;font-weight:550;line-height:20px;color:var(--dsw-alias-label-primary,inherit);}
      .dta-picker-count{flex:none;font-size:11px;color:var(--dsw-alias-label-tertiary,var(--dsw-alias-label-secondary,inherit));}
      .dta-pathrow{display:flex;flex:none;align-items:center;gap:6px;height:34px;padding:3px 4px 3px 10px;box-sizing:border-box;border:1px solid var(--dsw-alias-border-l3,rgba(128,128,128,.35));border-radius:var(--dsw-radius-md,8px);background:var(--dsw-alias-bg-layer-1,transparent);}
      .dta-pathrow:focus-within{border-color:var(--dsw-alias-state-business-primary,#4176e6);box-shadow:0 0 0 1px color-mix(in srgb,var(--dsw-alias-state-business-primary,#4176e6) 18%,transparent);}
      .dta-input{flex:1;min-width:0;height:26px;padding:0;border:0;outline:none;background:transparent;color:var(--dsw-alias-label-primary,inherit);font:inherit;font-size:12px;line-height:26px;}
      .dta-input::placeholder{color:var(--dsw-alias-label-secondary,inherit);}
      .dta-picker-open{flex:none;height:26px;padding:0 10px;border:0;border-radius:var(--dsw-radius-sm,6px);background:rgba(65,118,230,.1);background:color-mix(in srgb,var(--dsw-alias-state-business-primary,#4176e6) 10%,transparent);color:var(--dsw-alias-state-business-primary,#4176e6);font:inherit;font-size:12px;font-weight:500;cursor:pointer;}
      @media (hover:hover){.dta-picker-open:hover:enabled{background:rgba(65,118,230,.16);background:color-mix(in srgb,var(--dsw-alias-state-business-primary,#4176e6) 16%,transparent);}}
      .dta-picker-open:disabled{opacity:.4;cursor:default;}
      .dta-location{display:flex;align-items:center;gap:6px;min-width:0;margin-top:-4px;color:var(--dsw-alias-label-secondary,inherit);font-size:11px;line-height:18px;}
      .dta-location-path{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;}
      .dta-list{flex:1 1 auto;min-height:100px;overflow:auto;display:flex;flex-direction:column;gap:1px;padding:4px;border:1px solid var(--dsw-alias-border-l3,rgba(128,128,128,.24));border-radius:var(--dsw-radius-md,8px);background:var(--dsw-alias-bg-layer-1,transparent);}
      .dta-row{display:flex;align-items:center;gap:8px;width:100%;min-height:32px;box-sizing:border-box;padding:5px 8px;border:0;border-radius:var(--dsw-radius-sm,6px);background:transparent;color:var(--dsw-alias-label-primary,inherit);font:inherit;text-align:left;cursor:pointer;}
      @media (hover:hover){.dta-row:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.14));}}
      .dta-row:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary,#4176e6));outline-offset:-1px;}
      .dta-entry-icon{display:inline-flex;align-items:center;justify-content:center;width:18px;height:18px;flex:none;color:var(--dsw-alias-label-secondary,inherit);}
      .dta-entry-icon.is-folder{color:var(--dsw-alias-state-business-primary,#4176e6);}
      .dta-entry-chevron{display:inline-flex;align-items:center;width:13px;flex:none;color:var(--dsw-alias-label-caption,var(--dsw-alias-label-secondary,inherit));transition:transform .12s ease;}
      .dta-entry-chevron.is-open{transform:rotate(90deg);}
      .dta-tree-spacer{width:13px;flex:none;}
      .dta-tree-status{display:flex;align-items:flex-start;gap:8px;padding:7px 8px;color:var(--dsw-alias-label-secondary,inherit);font-size:11px;line-height:18px;}
      .dta-tree-status.is-error{color:var(--dsw-alias-state-error-primary,#d34b4b);}
      .dta-tree-retry{flex:none;padding:0;border:0;background:transparent;color:var(--dsw-alias-link,#4176e6);font:inherit;cursor:pointer;text-decoration:underline;}
      .dta-picker-actions{display:inline-flex;align-items:center;gap:4px;}
      .dta-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px;line-height:20px;}
      .dta-size{flex:none;color:var(--dsw-alias-label-tertiary,var(--dsw-alias-label-secondary,inherit));font-size:11px;font-variant-numeric:tabular-nums;}
      .dta-hint{flex:none;color:var(--dsw-alias-label-tertiary,var(--dsw-alias-label-secondary,inherit));font-size:11px;line-height:18px;}
      .dta-dock{flex:none;padding:6px 10px;}
      .dta-inline-composer{position:absolute;left:44px;width:min(340px,calc(100% - 52px));display:flex;align-items:center;gap:8px;box-sizing:border-box;height:38px;padding:5px 5px 5px 12px;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.28));border-radius:var(--dsw-radius-lg,10px);background:var(--dsw-alias-bg-layer-1,Canvas);box-shadow:0 4px 14px rgba(0,0,0,.13);z-index:3;}
      .dta-inline-composer:focus-within{border-color:var(--dsw-alias-state-business-primary,#4176e6);}
      .dta-inline-composer{cursor:grab;touch-action:none;}
      .dta-inline-composer.is-dragging{cursor:grabbing;user-select:none;z-index:4;}
      .dta-inline-input,.dta-send-action{touch-action:auto;}
      .dta-inline-input{flex:1;min-width:0;width:0;height:26px;cursor:text;padding:0;border:0;outline:none;background:transparent;color:var(--dsw-alias-label-primary,CanvasText);-webkit-text-fill-color:var(--dsw-alias-label-primary,CanvasText);caret-color:var(--dsw-alias-state-business-primary,#4176e6);font:inherit;font-size:13px;font-weight:400;line-height:26px;}
      .dta-inline-input::placeholder{color:var(--dsw-alias-label-secondary,GrayText);-webkit-text-fill-color:var(--dsw-alias-label-secondary,GrayText);opacity:1;}
      .dta-send-action{display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;flex:none;padding:0;border:0;border-radius:50%;background:transparent;color:var(--dsw-alias-state-business-primary,#4176e6);cursor:pointer;}
      @media (hover:hover){.dta-send-action:hover:enabled{background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.14));}}
      .dta-send-action:disabled{opacity:.45;cursor:default;}
      .dta-send-action:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary,#4176e6));outline-offset:1px;}
      .dta-note{color:var(--dsw-alias-label-tertiary,var(--dsw-alias-label-secondary,inherit));font-size:12px;}
      .dta-status{font-size:12px;color:var(--dsw-alias-state-success-primary,#2f9e63);}
      .dta-status.is-error{color:var(--dsw-alias-state-error-primary,#d34b4b);}
    `

    /* ------------------------------------------------------------------ */
    /* components                                                         */
    /* ------------------------------------------------------------------ */

    /** The tab chip: the shown file's name, from the tab's navigation parameters. */
    function TabTitle(props) {
      const t = typeof props.t === 'function' ? props.t : identity
      let navigation = null
      try {
        if (typeof props.useTabInfo === 'function') navigation = props.useTabInfo().tab.navigation
      } catch (_error) {
        navigation = null
      }
      const params = navigation && typeof navigation === 'object' ? navigation.params : null
      const path = params && typeof params === 'object' && typeof params.path === 'string' ? params.path : ''
      return h('span', null, path ? basename(path) : t('picker.title'))
    }

    /**
     * The page body: file bar, picker or text, and the floating comment box.
     * @param props - the slot's session identity, copy, tab hooks, and the plugin face.
     * @returns the panel.
     */
    function AnnotatorTab(props) {
      const sessionId = props.sessionId
      const api = props.api
      const t = typeof props.t === 'function' ? props.t : identity

      // The seat supplies `useTabInfo`; the guard only keeps a missing hook from
      // blanking the slot, and every later use tolerates its absence.
      let tabInfo = null
      try {
        if (typeof props.useTabInfo === 'function') tabInfo = props.useTabInfo()
      } catch (_error) {
        tabInfo = null
      }
      const tab = tabInfo && tabInfo.tab ? tabInfo.tab : null
      const tabId = tab && typeof tab.id === 'string' ? tab.id : ''
      const tabActions = tab && tab.actions ? tab.actions : null
      const navigation = tab && tab.navigation ? tab.navigation : null
      const params = navigation && typeof navigation === 'object' ? navigation.params : null
      const navPath = params && typeof params === 'object' && typeof params.path === 'string' ? params.path : ''

      // One storage key per Session and tab: two panes may show this page at once.
      const storageKey = String(sessionId) + (tabId ? '/' + tabId : '')

      const storedRef = useRef(null)
      if (storedRef.current === null) storedRef.current = readStored(storageKey) || { path: '', pickerRoot: '', pickerExpanded: [] }

      // Navigation parameters win: a restored tab keeps the file its opener named,
      // even before the storage write for the new file has settled.
      const initialPath = navPath || storedRef.current.path || ''

      const [path, setPath] = useState(initialPath)
      const [pathDraft, setPathDraft] = useState(initialPath)
      const [reloadToken, setReloadToken] = useState(0)
      const [wrap, setWrap] = useState(storedRef.current.wrap !== false)
      const [page, setPage] = useState({ status: 'idle', lines: [], absolutePath: '', eof: true, error: null, loadingMore: false })
      // Selected line numbers, sorted and unique: a click toggles one line, so
      // the selection is a set rather than one contiguous range.
      const [selection, setSelection] = useState([])
      // New tabs are read-only. Annotation and editing are explicit, exclusive modes.
      const [mode, setMode] = useState('read')
      const [draft, setDraft] = useState('')
      const [original, setOriginal] = useState('')
      const [editVersion, setEditVersion] = useState('')
      const [editLoading, setEditLoading] = useState(false)
      const [savingEdit, setSavingEdit] = useState(false)
      const [comment, setComment] = useState('')
      const [sending, setSending] = useState(false)
      const [status, setStatus] = useState(null)
      const [popover, setPopover] = useState(null)
      const [manualPosition, setManualPosition] = useState(null)
      const [dragging, setDragging] = useState(false)
      const [viewport, setViewport] = useState({ left: 0, width: 0 })
      const [picker, setPicker] = useState({
        open: false,
        root: storedRef.current.pickerRoot || '',
        expanded: storedRef.current.pickerExpanded || [],
        levels: {},
      })

      const anchorRef = useRef(null)
      const pickerRequestsRef = useRef({})
      const pickerRef = useRef(picker)
      pickerRef.current = picker
      const popoverRef = useRef(null)
      const manualPositionRef = useRef(null)
      const dragRef = useRef(null)
      const composerWasOpenRef = useRef(false)
      const pressRef = useRef({ text: '', line: null })
      const sendingRef = useRef(false)
      const generationRef = useRef(0)
      const editSeqRef = useRef(0)
      const scrollRef = useRef(null)
      const editorRef = useRef(null)
      const gutterInnerRef = useRef(null)
      const editorMirrorRef = useRef(null)
      // One remembered reading position shared by the read-only viewer, the
      // annotation viewer, and the editor. It stores a line anchor plus raw
      // scroll offsets: text rows and editor lines have different heights, so a
      // mode change maps by line instead of copying pixels directly.
      const viewAnchorRef = useRef({ surface: 'text', line: 1, offset: 0, top: 0, left: 0 })
      const scrollPathRef = useRef(path)
      const commentRef = useRef(null)
      const dirty = mode === 'edit' && draft !== original

      /** Editor line height from computed style (the fallback matches the CSS). */
      function editorLineHeight(element) {
        try {
          if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
            const computed = parseFloat(window.getComputedStyle(element).lineHeight)
            if (Number.isFinite(computed) && computed > 0) return computed
          }
        } catch (_error) { /* keep the CSS-derived fallback */ }
        return 19.8
      }

      /** Move the editor's line-number gutter with the textarea's vertical scroll. */
      function syncEditorGutter(field) {
        const inner = gutterInnerRef.current
        if (!inner || !field) return
        inner.style.transform = 'translateY(' + (-(field.scrollTop || 0)) + 'px)'
      }

      /**
       * Align each gutter row with the height its logical line occupies in the
       * textarea. With soft wrap off every row uses the CSS line-height; with
       * soft wrap on, a hidden mirror with the same width/font measures wrapped
       * line heights and the gutter copies them.
       */
      function layoutEditorGutter() {
        const field = editorRef.current
        const inner = gutterInnerRef.current
        if (!field || !inner) return
        const rows = inner.children
        if (wrap) {
          const mirror = editorMirrorRef.current
          if (mirror) {
            try {
              const style = typeof window !== 'undefined' && typeof window.getComputedStyle === 'function'
                ? window.getComputedStyle(field)
                : null
              const paddingLeft = style ? parseFloat(style.paddingLeft) || 0 : 0
              const paddingRight = style ? parseFloat(style.paddingRight) || 0 : 0
              const contentWidth = Math.max(20, field.clientWidth - paddingLeft - paddingRight)
              mirror.style.width = contentWidth + 'px'
              const mirrorRows = mirror.children
              for (let index = 0; index < rows.length; index += 1) {
                const measured = mirrorRows[index] && typeof mirrorRows[index].getBoundingClientRect === 'function'
                  ? mirrorRows[index].getBoundingClientRect().height
                  : 0
                rows[index].style.height = (measured > 0 ? measured : 19.8) + 'px'
              }
            } catch (_error) { /* keep uniform line-height rows */ }
          }
        } else {
          for (let index = 0; index < rows.length; index += 1) rows[index].style.height = ''
        }
        syncEditorGutter(field)
      }

      /** Describe the viewer's top visible line and offsets. */
      function readTextAnchor(container) {
        const top = container.scrollTop || 0
        const left = container.scrollLeft || 0
        const rows = typeof container.querySelectorAll === 'function' ? container.querySelectorAll('[data-line]') : []
        if (rows.length === 0) return { surface: 'text', line: 1, offset: 0, top, left }
        let target = rows[0]
        for (let index = 0; index < rows.length; index += 1) {
          const row = rows[index]
          if (row.offsetTop + row.offsetHeight > top + 0.5) { target = row; break }
          target = row
        }
        const line = Number(target.dataset && target.dataset.line) || 1
        const offset = Math.max(0, top - target.offsetTop)
        return { surface: 'text', line, offset, top, left }
      }

      /** Describe the editor's approximate top line and offsets. */
      function readEditorAnchor(field) {
        const top = field.scrollTop || 0
        const left = field.scrollLeft || 0
        const lineHeight = editorLineHeight(field)
        const line = Math.floor(top / lineHeight) + 1
        const offset = top - (line - 1) * lineHeight
        return { surface: 'edit', line, offset, top, left }
      }

      /** A different file starts at its own top, not at the previous file's offset. */
      useEffect(function resetScrollOnFileChange() {
        if (scrollPathRef.current === path) return
        scrollPathRef.current = path
        viewAnchorRef.current = { surface: 'text', line: 1, offset: 0, top: 0, left: 0 }
      }, [path])

      /** Capture the active surface before a mode change or reload unmounts it. */
      function captureCurrentScroll() {
        if (mode === 'edit') {
          if (editorRef.current) viewAnchorRef.current = readEditorAnchor(editorRef.current)
        } else if (scrollRef.current) {
          viewAnchorRef.current = readTextAnchor(scrollRef.current)
        }
      }

      /** Restore the text viewer from the shared anchor. */
      function restoreTextView(element) {
        if (!element) return
        const saved = viewAnchorRef.current
        let top = saved.top || 0
        if (saved.surface !== 'text') {
          const rows = typeof element.querySelectorAll === 'function' ? element.querySelectorAll('[data-line]') : []
          let target = rows.length > 0 ? rows[0] : null
          for (let index = 0; index < rows.length; index += 1) {
            const line = Number(rows[index].dataset && rows[index].dataset.line) || 0
            target = rows[index]
            if (line >= saved.line) break
          }
          top = target ? target.offsetTop + Math.min(saved.offset || 0, Math.max(0, target.offsetHeight - 1)) : 0
        }
        const maxTop = Math.max(0, element.scrollHeight - element.clientHeight)
        const maxLeft = Math.max(0, element.scrollWidth - element.clientWidth)
        element.scrollTop = Math.min(Math.max(0, top), maxTop)
        element.scrollLeft = Math.min(Math.max(0, saved.left || 0), maxLeft)
      }

      /** Restore the editor from the shared anchor. */
      function restoreEditorView(element) {
        if (!element) return
        const saved = viewAnchorRef.current
        let top = saved.top || 0
        if (saved.surface !== 'edit') {
          const lineHeight = editorLineHeight(element)
          top = (Math.max(1, saved.line || 1) - 1) * lineHeight + Math.min(saved.offset || 0, Math.max(0, lineHeight - 1))
        }
        const maxTop = Math.max(0, element.scrollHeight - element.clientHeight)
        const maxLeft = Math.max(0, element.scrollWidth - element.clientWidth)
        element.scrollTop = Math.min(Math.max(0, top), maxTop)
        element.scrollLeft = Math.min(Math.max(0, saved.left || 0), maxLeft)
      }

      /** Restore the text viewer after returning from edit mode or a reload. */
      useLayoutEffect(function restoreTextViewScroll() {
        if (mode === 'edit' || page.status !== 'ready') return
        restoreTextView(scrollRef.current)
      }, [mode, page.status])

      /** Restore the editor after its complete file finishes loading. */
      useLayoutEffect(function restoreEditorViewScroll() {
        if (mode !== 'edit' || editLoading || page.status !== 'ready') return
        restoreEditorView(editorRef.current)
      }, [mode, editLoading, page.status])

      /** Re-align line numbers with the textarea after edits, wrap changes, or mounting. */
      useLayoutEffect(function alignEditorLineNumbers() {
        if (mode !== 'edit' || editLoading || page.status !== 'ready') return
        layoutEditorGutter()
      }, [mode, editLoading, page.status, wrap, draft])

      /** Re-measure wrapped line heights when the editor column changes width. */
      useEffect(function observeEditorWidth() {
        if (mode !== 'edit' || editLoading || page.status !== 'ready') return undefined
        const field = editorRef.current
        if (!field || typeof ResizeObserver !== 'function') return undefined
        const observer = new ResizeObserver(function resized() { layoutEditorGutter() })
        observer.observe(field)
        return function stop() { observer.disconnect() }
      }, [mode, editLoading, page.status, wrap])

      /** Open the file named by a navigation parameter, when an opener passes one. */
      useEffect(function followNavigation() {
        if (!navPath) return
        setPath(navPath)
        setPathDraft(navPath)
      }, [navPath])

      /** Read the first page whenever the shown file changes. */
      useEffect(function readFirstPage() {
        const generation = generationRef.current + 1
        generationRef.current = generation
        if (!path) {
          setPage({ status: 'idle', lines: [], absolutePath: '', eof: true, error: null, loadingMore: false })
          return undefined
        }
        let cancelled = false
        const controller = typeof AbortController === 'function' ? new AbortController() : null
        setPage({ status: 'loading', lines: [], absolutePath: '', eof: true, error: null, loadingMore: false })
        setSelection([])
        anchorRef.current = null
        Promise.resolve()
          .then(function read() {
            return api.readPage(sessionId, path, 1, PAGE_LINES, controller ? controller.signal : undefined)
          })
          .then(unwrap)
          .then(function apply(data) {
            if (cancelled || generationRef.current !== generation) return
            setPage({
              status: 'ready',
              lines: pageLines(data),
              absolutePath: (data && typeof data.absolutePath === 'string' && data.absolutePath) || path,
              eof: !data || data.eof !== false,
              error: null,
              loadingMore: false,
            })
          })
          .catch(function failed(error) {
            if (cancelled || generationRef.current !== generation) return
            setPage({ status: 'error', lines: [], absolutePath: '', eof: true, error: messageOf(error, t), loadingMore: false })
          })
        return function cancel() {
          cancelled = true
          if (controller) controller.abort()
        }
      }, [sessionId, path, reloadToken, api])

      /** Keep this panel's state across a remount of the tab body. */
      useEffect(function persist() {
        writeStored(storageKey, { path: path, pickerRoot: picker.root, pickerExpanded: picker.expanded, wrap: wrap })
      }, [storageKey, path, picker.root, picker.expanded, wrap])

      /** Clear a success receipt after a moment; a failure stays until the next action. */
      useEffect(function clearStatus() {
        if (!status || status.kind === 'error') return undefined
        const timer = setTimeout(function expire() { setStatus(null) }, 4000)
        return function stop() { clearTimeout(timer) }
      }, [status])

      /**
       * Place the floating composer beside the first selected line.
       *
       * The composer lives inside the scrolling text, so it moves with the passage
       * it annotates the way the selection does. When the card would run past the
       * visible bottom edge it flips above the line instead of being clipped.
       */
      useLayoutEffect(function placePopover() {
        const container = scrollRef.current
        if (mode !== 'annotate' || selection.length === 0 || !container) {
          setPopover(null)
          return
        }
        // Once the user drags the box, keep that position for this selection.
        if (manualPositionRef.current) {
          setPopover(function keep(current) { return current || { top: manualPositionRef.current.top } })
          return
        }
        const row = container.querySelector('[data-line="' + selection[0] + '"]')
        if (!row) {
          setPopover(null)
          return
        }
        const measured = popoverRef.current && popoverRef.current.offsetHeight ? popoverRef.current.offsetHeight : 36
        const viewTop = container.scrollTop
        const viewBottom = viewTop + container.clientHeight
        const above = row.offsetTop - measured - 6
        const below = row.offsetTop + row.offsetHeight + 6
        const top = above >= viewTop + 6
          ? above
          : Math.min(below, Math.max(viewTop + 6, viewBottom - measured - 6))
        setPopover({ top: top })
      }, [selection, page, mode, wrap])

      /**
       * Track the text's horizontal viewport.
       *
       * Lines render unwrapped, so the scroller can move sideways; the composer is
       * positioned in content coordinates vertically (it follows its passage) but
       * must stay inside the visible width, which is what these two numbers give.
       */
      useEffect(function trackHorizontalViewport() {
        const container = scrollRef.current
        if (!container || typeof container.addEventListener !== 'function') return undefined
        const sync = function sync() {
          const left = container.scrollLeft
          const width = container.clientWidth
          setViewport(function keep(previous) {
            return previous.left === left && previous.width === width ? previous : { left: left, width: width }
          })
        }
        sync()
        container.addEventListener('scroll', sync, { passive: true })
        const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(sync) : null
        if (observer) observer.observe(container)
        return function stop() {
          container.removeEventListener('scroll', sync)
          if (observer) observer.disconnect()
        }
      }, [page.status])

      /** A closed composer forgets its dragged position. */
      useEffect(function resetDraggedPosition() {
        if (selection.length > 0) return
        manualPositionRef.current = null
        setManualPosition(null)
        dragRef.current = null
        setDragging(false)
      }, [selection.length === 0])

      /** Focus the comment field when a new selection opens it. */
      useEffect(function focusComposer() {
        const open = selection.length > 0
        if (open && !composerWasOpenRef.current) {
          const field = commentRef.current
          if (field && typeof field.focus === 'function') {
            try { field.focus({ preventScroll: true }) } catch (_error) { field.focus() }
          }
        }
        composerWasOpenRef.current = open
      }, [selection])

      /** Dismiss the floating composer before an outer Escape handler sees it. */
      useEffect(function escapeDismissesComposer() {
        if (selection.length === 0 || typeof document === 'undefined') return undefined
        const onKeyDown = function onKeyDown(event) {
          if (event.key !== 'Escape') return
          event.preventDefault()
          event.stopPropagation()
          if (typeof event.stopImmediatePropagation === 'function') event.stopImmediatePropagation()
          clearSelection()
        }
        document.addEventListener('keydown', onKeyDown, true)
        return function cleanup() { document.removeEventListener('keydown', onKeyDown, true) }
      }, [selection.length > 0])

      /** The lines asked for next, appended in file order. */
      const loadMore = useCallback(function loadMore() {
        if (page.status !== 'ready' || page.loadingMore || page.eof) return
        const generation = generationRef.current
        const offset = page.lines.length + 1
        setPage(function markLoading(previous) { return Object.assign({}, previous, { loadingMore: true }) })
        const controller = typeof AbortController === 'function' ? new AbortController() : null
        Promise.resolve()
          .then(function read() {
            return api.readPage(sessionId, path, offset, PAGE_LINES, controller ? controller.signal : undefined)
          })
          .then(unwrap)
          .then(function append(data) {
            if (generationRef.current !== generation) return
            const more = pageLines(data)
            setPage(function merged(previous) {
              return Object.assign({}, previous, {
                lines: previous.lines.concat(more),
                // A page that adds nothing ends the paging instead of leaving a
                // button that would ask for the same empty page forever.
                eof: !data || data.eof !== false || more.length === 0,
                loadingMore: false,
              })
            })
          })
          .catch(function failed(error) {
            if (generationRef.current !== generation) return
            setPage(function settled(previous) { return Object.assign({}, previous, { loadingMore: false }) })
            setStatus({ kind: 'error', message: messageOf(error, t) })
          })
      }, [api, sessionId, path, page])

      /** Load one directory level without disturbing any other expanded level. */
      const loadDirectory = useCallback(function loadDirectory(directory) {
        const current = pickerRef.current
        const root = current.root || api.workspaceRoot(sessionId) || '.'
        const target = String(directory || '') || root
        const requests = pickerRequestsRef.current
        const seq = (requests[target] || 0) + 1
        requests[target] = seq
        setPicker(function markLoading(previous) {
          const old = previous.levels[target] || { entries: [], loading: false, error: null, truncated: false }
          return Object.assign({}, previous, {
            open: true,
            root: root,
            levels: Object.assign({}, previous.levels, {
              [target]: Object.assign({}, old, { loading: true, error: null }),
            }),
          })
        })
        const controller = typeof AbortController === 'function' ? new AbortController() : null
        Promise.resolve()
          .then(function list() {
            return api.listDir(sessionId, target, controller ? controller.signal : undefined)
          })
          .then(unwrap)
          .then(function listed(listing) {
            if (requests[target] !== seq) return
            const entries = listing && Array.isArray(listing.entries) ? listing.entries : []
            setPicker(function settled(previous) {
              return Object.assign({}, previous, {
                levels: Object.assign({}, previous.levels, {
                  [target]: {
                    entries: entries,
                    loading: false,
                    error: null,
                    truncated: !!(listing && listing.truncated),
                  },
                }),
              })
            })
          })
          .catch(function failed(error) {
            if (requests[target] !== seq) return
            setPicker(function settled(previous) {
              const old = previous.levels[target] || { entries: [], truncated: false }
              return Object.assign({}, previous, {
                levels: Object.assign({}, previous.levels, {
                  [target]: Object.assign({}, old, { loading: false, error: pickerMessageOf(error, t) }),
                }),
              })
            })
          })
      }, [api, sessionId])

      /** Reveal the tree and fetch only levels that are not loaded yet. */
      const ensureTree = useCallback(function ensureTree() {
        const current = pickerRef.current
        const root = current.root || api.workspaceRoot(sessionId) || '.'
        if (!current.open || current.root !== root) {
          setPicker(function reveal(previous) { return Object.assign({}, previous, { open: true, root: root }) })
        }
        if (!current.levels[root]) loadDirectory(root)
        current.expanded.forEach(function loadExpanded(directory) {
          if (!current.levels[directory]) loadDirectory(directory)
        })
      }, [api, sessionId, loadDirectory])

      /** Expand or collapse one directory inline. */
      const toggleDirectory = useCallback(function toggleDirectory(directory) {
        const current = pickerRef.current
        const expanded = current.expanded.indexOf(directory) >= 0
        setPicker(function toggled(previous) {
          return Object.assign({}, previous, {
            open: true,
            expanded: expanded
              ? previous.expanded.filter(function keep(value) { return value !== directory })
              : previous.expanded.concat([directory]),
          })
        })
        if (!expanded && !current.levels[directory]) loadDirectory(directory)
      }, [loadDirectory])

      /** Refresh every expanded level while retaining the expansion state. */
      const refreshTree = useCallback(function refreshTree() {
        const root = pickerRef.current.root || api.workspaceRoot(sessionId) || '.'
        pickerRequestsRef.current = {}
        setPicker(function cleared(previous) {
          return Object.assign({}, previous, { open: true, root: root, levels: {} })
        })
        loadDirectory(root)
      }, [api, sessionId, loadDirectory])

      /** Load the root and any restored expanded directories. */
      useEffect(function initialTree() {
        if (path && !picker.open) return
        ensureTree()
      }, [path, picker.open, picker.root, picker.expanded, picker.levels, ensureTree])

      /** Open a file in its own tab, leaving this directory tab intact. */
      const chooseFile = useCallback(function chooseFile(target) {
        const next = String(target || '').trim()
        if (!next) return
        setPathDraft(next)
        if (!tabActions || typeof tabActions.openTab !== 'function') return
        try {
          tabActions.openTab(TAB_KIND, { params: { path: next } })
        } catch (error) {
          setPicker(function failed(previous) {
            return Object.assign({}, previous, { open: true, loading: false, error: pickerMessageOf(error, t) })
          })
        }
      }, [tabActions])

      /** Map a DOM node of the text to its 1-based line number. */
      function lineOfNode(node) {
        let element = node && node.nodeType === 1 ? node : (node && node.parentElement) || null
        const root = scrollRef.current
        while (element && element !== root) {
          if (element.dataset && element.dataset.line) return Number(element.dataset.line)
          element = element.parentElement
        }
        return null
      }

      /** Add or drop one line, the way a click on it does. */
      function toggleSelectionLine(line) {
        if (mode !== 'annotate') return
        anchorRef.current = line
        setSelection(function toggled(previous) { return toggleLine(previous, line) })
      }

      /**
       * Turn a finished gesture into a selection.
       *
       * A drag that changed the native selection replaces the selection with the
       * dragged range; a click toggles the clicked line; a shift-click unions the
       * range from the last clicked line. The release may land outside the text,
       * so the line the press started on is the fallback target.
       */
      function settleGesture(event, press) {
        if (mode !== 'annotate') return
        const active = typeof window !== 'undefined' && window.getSelection ? window.getSelection() : null
        const selectedText = active && active.isCollapsed === false ? String(active) : ''
        if (selectedText && selectedText !== press.text && active.rangeCount > 0) {
          const head = lineOfNode(active.anchorNode)
          const tail = lineOfNode(active.focusNode)
          if (head !== null && tail !== null) {
            anchorRef.current = press.line === null ? Math.min(head, tail) : press.line
            setSelection(unionRange([], Math.min(head, tail), Math.max(head, tail)))
            return
          }
        }
        const row = event.target && event.target.closest ? event.target.closest('[data-line]') : null
        const clicked = row ? Number(row.dataset.line) : press.line
        if (clicked === null || clicked === undefined || !Number.isFinite(clicked)) return
        if (event.shiftKey && anchorRef.current !== null) {
          const anchor = anchorRef.current
          setSelection(function unioned(previous) { return unionRange(previous, anchor, clicked) })
          return
        }
        anchorRef.current = clicked
        setSelection(function toggled(previous) { return toggleLine(previous, clicked) })
      }

      /**
       * Remember where a gesture started and settle it on release.
       *
       * The release is watched on the document: a drag that ends over the
       * composer or outside the panel must still become a selection, because the
       * text area itself never sees that mouseup.
       */
      function handlePress(event) {
        if (mode !== 'annotate') return
        const active = typeof window !== 'undefined' && window.getSelection ? window.getSelection() : null
        const press = {
          text: active && active.isCollapsed === false ? String(active) : '',
          line: lineOfNode(event.target),
        }
        pressRef.current = press
        if (typeof document === 'undefined' || typeof document.addEventListener !== 'function') return
        document.addEventListener('mouseup', function release(releaseEvent) {
          // A release that never reached the document (the pointer left the window)
          // leaves this listener armed; a later press replaces the reference, so an
          // old listener settles nothing.
          if (pressRef.current !== press) return
          settleGesture(releaseEvent, press)
        }, { once: true, capture: true })
      }

      /** Enable or disable annotation without changing the file. */
      function toggleAnnotate() {
        if (mode === 'edit' && dirty) {
          setStatus({ kind: 'error', message: t('edit.unsaved') })
          return
        }
        captureCurrentScroll()
        setStatus(null)
        if (mode === 'edit') editSeqRef.current += 1
        clearSelection()
        setMode(mode === 'annotate' ? 'read' : 'annotate')
      }

      /** Enter editing with the complete file, or leave a clean editor. */
      function toggleEdit() {
        if (mode === 'edit') {
          if (dirty) {
            setStatus({ kind: 'error', message: t('edit.unsaved') })
            return
          }
          captureCurrentScroll()
          editSeqRef.current += 1
          setMode('read')
          setStatus(null)
          return
        }
        if (page.status !== 'ready') return
        captureCurrentScroll()
        clearSelection()
        setMode('edit')
        setEditLoading(true)
        setStatus(null)
        const seq = editSeqRef.current + 1
        editSeqRef.current = seq
        Promise.resolve()
          .then(function read() { return api.readWhole(sessionId, page.absolutePath || path) })
          .then(unwrap)
          .then(function loaded(data) {
            if (editSeqRef.current !== seq) return
            setDraft(data.text)
            setOriginal(data.text)
            setEditVersion(data.version)
            setEditLoading(false)
          })
          .catch(function failed(error) {
            if (editSeqRef.current !== seq) return
            setEditLoading(false)
            setMode('read')
            setStatus({ kind: 'error', message: t('edit.loadFailed', { message: messageOf(error, t) }) })
          })
      }

      /** Atomically save the editor, refusing to overwrite a newer file version. */
      function saveEdit() {
        if (!dirty || savingEdit || editLoading) return
        captureCurrentScroll()
        setSavingEdit(true)
        setStatus(null)
        Promise.resolve()
          .then(function write() {
            return api.writeFile(sessionId, page.absolutePath || path, draft, editVersion)
          })
          .then(unwrap)
          .then(function written(result) {
            setOriginal(draft)
            setEditVersion(result.version)
            setSavingEdit(false)
            setStatus({ kind: 'sent', message: t('edit.saved') })
            setReloadToken(function bump(token) { return token + 1 })
          })
          .catch(function failed(error) {
            setSavingEdit(false)
            const raw = messageOf(error, t)
            setStatus({
              kind: 'error',
              message: /stale|version/i.test(raw) && /stale|changed|newer/i.test(raw)
                ? t('edit.stale')
                : t('edit.failed', { message: raw }),
            })
          })
      }

      /** Restore the loaded text and leave edit mode. */
      function discardEdit() {
        captureCurrentScroll()
        editSeqRef.current += 1
        setDraft(original)
        setMode('read')
        setStatus(null)
        clearSelection()
      }

      /** Drop every selected line and the native selection. */
      function clearSelection() {
        setSelection([])
        anchorRef.current = null
        const active = typeof window !== 'undefined' && window.getSelection ? window.getSelection() : null
        if (active && typeof active.removeAllRanges === 'function') active.removeAllRanges()
      }

      /** Send the selected lines and the note into this Session. */
      function sendAnnotation() {
        if (mode !== 'annotate' || selection.length === 0 || sendingRef.current || page.status !== 'ready') return
        const numbers = selection.slice()
        if (numbers[numbers.length - 1] > page.lines.length) {
          setStatus({ kind: 'error', message: t('composer.notLoaded') })
          return
        }
        const target = page.absolutePath || path
        const text = buildMessage(target, numbers, page.lines, comment, t)
        sendingRef.current = true
        setSending(true)
        setStatus(null)
        Promise.resolve()
          .then(function send() { return api.send(sessionId, text) })
          .then(function sent() {
            setComment('')
            clearSelection()
            setStatus({ kind: 'sent', message: t('composer.sent') })
          })
          .catch(function failed(error) {
            setStatus({ kind: 'error', message: t('composer.failed', { message: messageOf(error, t) }) })
          })
          .then(function done() {
            sendingRef.current = false
            setSending(false)
          })
      }

      const showPicker = picker.open || !path

      // The plugin face arrives through the slot's `inject`; without it nothing
      // can be read or sent, so say which capability is missing instead of
      // rendering an empty panel.
      if (!api || typeof api.readPage !== 'function') {
        return h(React.Fragment, null,
          h('style', null, CSS),
          h('div', { className: 'dta-root' },
            h('div', { className: 'dta-center dta-center-error' }, t('error.noFiles')),
          ),
        )
      }

      return h(React.Fragment, null,
        h('style', null, CSS),
        h('div', { className: 'dta-root' },
          renderBar(),
          showPicker ? renderPicker() : null,
          !showPicker && page.status === 'loading' ? h('div', { className: 'dta-center' }, t('panel.loading')) : null,
          !showPicker && page.status === 'error' ? h('div', { className: 'dta-center dta-center-error' },
            h('div', null, t('panel.error')),
            h('div', { className: 'dta-hint' }, String(page.error || '')),
            h('button', { className: 'dta-more', type: 'button', onClick: function retry() { captureCurrentScroll(); setReloadToken(function bump(token) { return token + 1 }) } }, t('panel.retry')),
          ) : null,
          !showPicker && page.status === 'ready' && page.lines.length === 0 ? h('div', { className: 'dta-center' }, t('panel.empty')) : null,
          !showPicker && page.status === 'ready' && mode === 'edit' ? renderEditor() : null,
          !showPicker && page.status === 'ready' && mode !== 'edit' && page.lines.length > 0 ? renderText() : null,
          !showPicker && page.status === 'ready' ? renderDock() : null,
        ),
      )

      /** File bar: what is open, browse, re-read. */
      function renderBar() {
        return h('div', { className: 'dta-bar' },
          h('span', { className: 'dta-file-icon', 'aria-hidden': true }, h(FileIcon, null)),
          h('span', { className: 'dta-file', title: page.absolutePath || path || t('panel.noFile') },
            path ? basename(path) : t('panel.noFile')),
          path ? h('button', {
            className: mode === 'annotate' ? 'dta-iconbtn is-active' : 'dta-iconbtn',
            type: 'button',
            title: t('mode.annotateHint'),
            'aria-label': t('mode.annotate'),
            'aria-pressed': mode === 'annotate',
            onClick: toggleAnnotate,
          }, h(AnnotateIcon, { size: 17 })) : null,
          path ? h('button', {
            className: mode === 'edit' ? 'dta-iconbtn is-active' : 'dta-iconbtn',
            type: 'button',
            title: t('mode.editHint'),
            'aria-label': t('mode.edit'),
            'aria-pressed': mode === 'edit',
            disabled: page.status !== 'ready',
            onClick: toggleEdit,
          }, h(EditIcon, { size: 17 })) : null,
          path ? h('button', {
            className: wrap ? 'dta-iconbtn is-active' : 'dta-iconbtn',
            type: 'button',
            title: wrap ? t('viewer.wrapOff') : t('viewer.wrapOn'),
            'aria-label': wrap ? t('viewer.wrapOff') : t('viewer.wrapOn'),
            'aria-pressed': wrap,
            onClick: function toggleWrap() { setWrap(function toggle(value) { return !value }) },
          }, h(WrapIcon, { size: 17 })) : null,
          path ? h('button', {
            className: 'dta-iconbtn', type: 'button',
            title: picker.open ? t('panel.closePicker') : t('panel.browse'),
            'aria-label': picker.open ? t('panel.closePicker') : t('panel.browse'),
            'aria-expanded': picker.open,
            onClick: function browse() {
              if (picker.open) setPicker(function closed(previous) { return Object.assign({}, previous, { open: false }) })
              // Reveal the existing tree; only unloaded levels are fetched.
              else ensureTree()
            },
          }, h(FolderIcon, null)) : null,
          h('button', {
            className: 'dta-iconbtn', type: 'button', title: t('panel.reload'), 'aria-label': t('panel.reload'),
            disabled: !path || mode === 'edit',
            onClick: function reload() { captureCurrentScroll(); setReloadToken(function bump(token) { return token + 1 }) },
          }, h(ReloadIcon, { size: 17 })),
        )
      }

      /** Workspace file tree with inline, lazily loaded directory levels. */
      function renderPicker() {
        const rows = []
        let count = 0
        const root = picker.root || api.workspaceRoot(sessionId) || '.'

        /** Append one directory and, while expanded, its descendants. */
        function renderLevel(directory, depth) {
          const level = picker.levels[directory]
          if (!level) {
            rows.push(h('div', {
              key: 'pending:' + directory, className: 'dta-tree-status',
              style: { paddingLeft: (28 + depth * 16) + 'px' },
            }, t('picker.loading')))
            return
          }
          if (level.loading && level.entries.length === 0) {
            rows.push(h('div', {
              key: 'loading:' + directory, className: 'dta-tree-status',
              style: { paddingLeft: (28 + depth * 16) + 'px' },
            }, t('picker.loading')))
          }
          if (level.error) {
            rows.push(h('div', {
              key: 'error:' + directory, className: 'dta-tree-status is-error',
              style: { paddingLeft: (28 + depth * 16) + 'px' },
            },
              h('span', null, level.error),
              h('button', {
                className: 'dta-tree-retry', type: 'button',
                onClick: function retry() { loadDirectory(directory) },
              }, depth === 0 ? t('picker.backRoot') : t('panel.retry')),
            ))
          }
          const entries = level.entries || []
          const folders = entries.filter(function isFolder(entry) { return entry && entry.type === 'directory' }).sort(byName)
          const files = entries.filter(function isFile(entry) {
            return entry && entry.type === 'file' && looksLikeText(entry.name)
          }).sort(byName)
          if (!level.loading && !level.error && folders.length === 0 && files.length === 0) {
            rows.push(h('div', {
              key: 'empty:' + directory, className: 'dta-tree-status',
              style: { paddingLeft: (28 + depth * 16) + 'px' },
            }, t('picker.empty')))
          }
          folders.forEach(function folderRow(entry) {
            const child = joinPath(directory, entry.name)
            const expanded = picker.expanded.indexOf(child) >= 0
            count += 1
            rows.push(h('button', {
              key: 'd:' + child,
              className: 'dta-row',
              type: 'button',
              style: { paddingLeft: (8 + depth * 16) + 'px' },
              'aria-expanded': expanded,
              onClick: function toggle() { toggleDirectory(child) },
            },
              h('span', { className: expanded ? 'dta-entry-chevron is-open' : 'dta-entry-chevron' }, h(ChevronRightIcon, null)),
              h('span', { className: 'dta-entry-icon is-folder' }, h(FolderIcon, null)),
              h('span', { className: 'dta-name' }, entry.name),
            ))
            if (expanded) renderLevel(child, depth + 1)
          })
          files.forEach(function fileRow(entry) {
            const child = joinPath(directory, entry.name)
            count += 1
            rows.push(h('button', {
              key: 'f:' + child,
              className: 'dta-row',
              type: 'button',
              style: { paddingLeft: (8 + depth * 16) + 'px' },
              onClick: function open() { chooseFile(child) },
            },
              h('span', { className: 'dta-tree-spacer', 'aria-hidden': true }),
              h('span', { className: 'dta-entry-icon' }, h(FileIcon, null)),
              h('span', { className: 'dta-name' }, entry.name),
              h('span', { className: 'dta-size' }, formatBytes(entry.size)),
            ))
          })
          if (level.truncated) {
            rows.push(h('div', {
              key: 'truncated:' + directory, className: 'dta-tree-status',
              style: { paddingLeft: (28 + depth * 16) + 'px' },
            }, t('picker.truncated')))
          }
        }

        renderLevel(root, 0)
        return h('div', { className: 'dta-picker' },
          h('div', { className: 'dta-picker-heading' },
            h('span', { className: 'dta-caption' }, t('picker.title')),
            h('span', { className: 'dta-picker-actions' },
              h('span', { className: 'dta-picker-count' }, t('picker.entryCount', { count: String(count) })),
              h('button', {
                className: 'dta-iconbtn', type: 'button',
                title: t('panel.reload'), 'aria-label': t('panel.reload'),
                onClick: function refresh() { refreshTree() },
              }, h(ReloadIcon, { size: 17 })),
            ),
          ),
          h('form', {
            className: 'dta-pathrow',
            onSubmit: function submit(event) {
              event.preventDefault()
              chooseFile(pathDraft)
            },
          },
            h('input', {
              className: 'dta-input', type: 'text', value: pathDraft,
              placeholder: t('picker.placeholder'), 'aria-label': t('picker.placeholder'),
              onChange: function change(event) { setPathDraft(event.target.value) },
            }),
            h('button', { className: 'dta-picker-open', type: 'submit', disabled: !pathDraft.trim() }, t('picker.open')),
          ),
          h('div', { className: 'dta-location', title: root },
            h(FolderIcon, null),
            h('span', { className: 'dta-location-path' }, root),
          ),
          h('div', { className: 'dta-list' }, rows),
          h('div', { className: 'dta-hint' }, t('picker.hint')),
        )
      }

      /** The text, its outlined selections, and the floating comment box. */
      function renderText() {
        const chosen = new Set(selection)
        const rows = page.lines.map(function lineRow(line, index) {
          const number = index + 1
          const selected = chosen.has(number)
          const classes = ['dta-line']
          if (selected) {
            classes.push('is-sel')
            if (!chosen.has(number - 1)) classes.push('is-run-start')
            if (!chosen.has(number + 1)) classes.push('is-run-end')
          }
          return h('div', {
            key: number,
            className: classes.join(' '),
            'data-line': number,
          },
            h('button', {
              type: 'button',
              className: 'dta-ln',
              disabled: mode !== 'annotate',
              title: t('line.select', { line: String(number) }),
              'aria-label': t('line.select', { line: String(number) }),
              // A keyboard-activated button produces a click with detail 0 and no
              // mouse gesture; the pointer path is settled by the document listener.
              onClick: function pick(event) { if (event.detail === 0) toggleSelectionLine(number) },
            }, number),
            h('span', { className: 'dta-tx' }, line === '' ? '\u200b' : line),
          )
        })
        if (mode === 'annotate' && popover) rows.push(renderComposerCard())
        if (!page.eof) {
          rows.push(h('div', { key: 'more', className: 'dta-more-wrap' },
            h('button', {
              className: 'dta-more', type: 'button', disabled: page.loadingMore,
              onClick: function more() { loadMore() },
            }, page.loadingMore ? t('panel.loadingMore') : t('panel.loadMore', { count: String(page.lines.length) })),
          ))
        }
        return h('div', { className: wrap ? 'dta-scroll is-wrap' : 'dta-scroll', ref: scrollRef, onMouseDown: handlePress }, rows)
      }

      /** Begin dragging from the card's padding or gaps, never from its controls. */
      function beginComposerDrag(event) {
        if (event.button !== 0 || !popoverRef.current || !scrollRef.current) return
        const target = event.target
        if (target && typeof target.closest === 'function' && target.closest('input,button,textarea,a')) return
        const offset = viewport.width >= 520 ? 44 : 8
        const currentLeft = manualPosition ? manualPosition.left : offset
        const currentTop = manualPosition ? manualPosition.top : popover.top
        const card = event.currentTarget
        dragRef.current = {
          pointerId: event.pointerId,
          startX: event.clientX,
          startY: event.clientY,
          left: currentLeft,
          top: currentTop,
          width: popoverRef.current.offsetWidth,
          height: popoverRef.current.offsetHeight,
          card: card,
        }
        setDragging(true)
        event.preventDefault()
        event.stopPropagation()
        try { card.setPointerCapture(event.pointerId) } catch (_error) { /* capture is optional */ }
      }

      /** Move within the visible text viewport, in content coordinates. */
      function moveComposer(event) {
        const drag = dragRef.current
        const container = scrollRef.current
        if (!drag || drag.pointerId !== event.pointerId || !container) return
        const leftLimit = Math.max(6, container.clientWidth - drag.width - 6)
        const topLimit = Math.max(container.scrollTop + 6, container.scrollTop + container.clientHeight - drag.height - 6)
        const next = {
          left: Math.min(leftLimit, Math.max(6, drag.left + event.clientX - drag.startX)),
          top: Math.min(topLimit, Math.max(container.scrollTop + 6, drag.top + event.clientY - drag.startY)),
        }
        manualPositionRef.current = next
        setManualPosition(next)
        event.preventDefault()
      }

      /** Finish a drag and release the pointer held by the card. */
      function endComposerDrag(event) {
        const drag = dragRef.current
        if (!drag || drag.pointerId !== event.pointerId) return
        dragRef.current = null
        setDragging(false)
        try {
          if (drag.card.hasPointerCapture(event.pointerId)) drag.card.releasePointerCapture(event.pointerId)
        } catch (_error) { /* the browser may already have released it */ }
      }

      /** Complete-file editor with a synchronized line-number gutter. */
      function renderEditor() {
        if (editLoading) return h('div', { className: 'dta-center' }, t('edit.loading'))
        const lines = draft.split('\n')
        const lineCount = Math.max(1, lines.length)
        const gutterWidth = Math.max(3.2, String(lineCount).length + 2.2) + 'em'
        return h('div', { className: 'dta-editor-wrap' },
          h('div', { className: 'dta-editor-frame' },
            h('div', { className: 'dta-editor-gutter', style: { width: gutterWidth }, 'aria-hidden': true },
              h('div', { className: 'dta-editor-gutter-inner', ref: gutterInnerRef },
                lines.map(function gutterLine(_line, index) {
                  return h('div', { key: index, className: 'dta-editor-lineno' }, index + 1)
                }),
              ),
            ),
            h('textarea', {
              ref: editorRef,
              className: wrap ? 'dta-editor is-wrap' : 'dta-editor',
              wrap: wrap ? 'soft' : 'off',
              value: draft,
              disabled: savingEdit,
              spellCheck: false,
              'aria-label': t('mode.edit'),
              onChange: function change(event) { setDraft(event.target.value) },
              onScroll: function scrollEditor() { syncEditorGutter(editorRef.current) },
              onKeyDown: function keyDown(event) {
                if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
                  event.preventDefault()
                  saveEdit()
                  return
                }
                if (event.key === 'Tab') {
                  event.preventDefault()
                  const field = event.currentTarget
                  const start = field.selectionStart
                  const end = field.selectionEnd
                  const next = draft.slice(0, start) + '  ' + draft.slice(end)
                  setDraft(next)
                  requestAnimationFrame(function restoreCaret() {
                    field.selectionStart = start + 2
                    field.selectionEnd = start + 2
                  })
                }
              },
            }),
          ),
          wrap ? h('div', { className: 'dta-editor-mirror', ref: editorMirrorRef, 'aria-hidden': true },
            lines.map(function mirrorLine(line, index) {
              return h('div', { key: index, className: 'dta-editor-mirror-line' }, line === '' ? '\u200b' : line)
            }),
          ) : null,
        )
      }

      /** One horizontal comment box, shown directly beside the selection. */
      function renderComposerCard() {
        const summary = selectionSummary(selection, t)
        const offset = viewport.width >= 520 ? 44 : 8
        const width = Math.max(180, Math.min(340, viewport.width - offset - 8))
        const top = manualPosition ? manualPosition.top : popover.top
        const left = viewport.left + (manualPosition ? manualPosition.left : offset)
        return h('div', {
          key: 'composer-card',
          className: dragging ? 'dta-inline-composer is-dragging' : 'dta-inline-composer',
          style: viewport.width > 0
            ? { top: top + 'px', left: left + 'px', right: 'auto', width: width + 'px' }
            : { top: top + 'px' },
          ref: popoverRef,
          role: 'group',
          'aria-label': summary,
          title: t('composer.dragHint'),
          onPointerDown: beginComposerDrag,
          onPointerMove: moveComposer,
          onPointerUp: endComposerDrag,
          onPointerCancel: endComposerDrag,
          onLostPointerCapture: endComposerDrag,
        },
          h('input', {
            ref: commentRef,
            className: 'dta-inline-input',
            type: 'text',
            value: comment,
            placeholder: t('composer.placeholder'),
            'aria-label': t('composer.placeholder'),
            onChange: function change(event) { setComment(event.target.value) },
            onKeyDown: function keyDown(event) {
              if (event.key === 'Enter') {
                event.preventDefault()
                sendAnnotation()
                return
              }
              if (event.key === 'Escape') {
                event.preventDefault()
                event.stopPropagation()
                clearSelection()
              }
            },
          }),
          h('button', {
            className: 'dta-send-action',
            type: 'button',
            disabled: sending,
            title: sending ? t('composer.sending') : t('composer.send'),
            'aria-label': sending ? t('composer.sending') : t('composer.send'),
            onClick: function send() { sendAnnotation() },
          }, h(SendIcon, null)),
        )
      }

      /** Edit actions, or a last annotation result / start hint. */
      function renderDock() {
        if (mode === 'edit') {
          return h('div', null,
            h('div', { className: 'dta-editor-dock' },
              h('span', { className: dirty ? 'dta-editor-state' : 'dta-editor-state is-clean' },
                dirty ? t('edit.dirty') : t('edit.clean')),
              h('span', { className: 'dta-note' }, t('edit.hint')),
              h('span', { className: 'dta-editor-spacer' }),
              h('button', {
                className: 'dta-small-button', type: 'button',
                disabled: editLoading || savingEdit,
                onClick: discardEdit,
              }, t('edit.discard')),
              h('button', {
                className: 'dta-small-button is-primary', type: 'button',
                disabled: !dirty || editLoading || savingEdit,
                onClick: saveEdit,
              }, savingEdit ? t('edit.saving') : t('edit.save')),
            ),
            status === null ? null : h('div', { className: 'dta-dock' }, h('div', {
              className: status.kind === 'error' ? 'dta-status is-error' : 'dta-status',
              role: status.kind === 'error' ? 'alert' : 'status',
            }, status.message)),
          )
        }
        if (status !== null) {
          return h('div', { className: 'dta-dock' }, h('div', {
            className: status.kind === 'error' ? 'dta-status is-error' : 'dta-status',
            role: status.kind === 'error' ? 'alert' : 'status',
          }, status.message))
        }
        if (mode === 'annotate' && selection.length === 0) {
          return h('div', { className: 'dta-dock' }, h('div', { className: 'dta-note' }, t('composer.idle')))
        }
        return null
      }
    }

    /** The same natural, case-insensitive name order as DSH's built-in file tree. */
    const NAME_COLLATOR = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

    /** Directory rows sort naturally, so file2 precedes file10. */
    function byName(left, right) {
      return NAME_COLLATOR.compare(String(left.name), String(right.name))
    }

    /* ------------------------------------------------------------------ */
    /* plugin                                                             */
    /* ------------------------------------------------------------------ */

    /**
     * Register the page type, its body and chip, and the header entry.
     * @param ctx - client root context carrying slots, copy, the right Sidebar, Remote, and Sessions.
     */
    async function apply(ctx) {
      const translate = function translate(key, params) {
        return ctx.locale.bind(NS)(key, params)
      }
      ctx.effect(function dictionaries() {
        return ctx.locale.register(NS, { zh: zh, en: en })
      }, 'dsh-text-annotator: dictionaries')

      const api = {
        readPage: function readPage(sessionId, path, offset, limit, signal) {
          const files = ctx.remote && ctx.remote.workspaceFiles
          if (!files) return Promise.reject(new Error(translate('error.noFiles')))
          return files.read(sessionId, path, { offset: offset, limit: limit }, signal)
        },
        listDir: function listDir(sessionId, path, signal) {
          const files = ctx.remote && ctx.remote.workspaceFiles
          if (!files) return Promise.reject(new Error(translate('error.noFiles')))
          return files.list(sessionId, path, signal)
        },
        readWhole: function readWhole(sessionId, path, signal) {
          const files = ctx.remote && ctx.remote.workspaceFiles
          if (!files) return Promise.reject(new Error(translate('error.noFiles')))
          return files.readBytes(sessionId, path, {}, signal).then(function decoded(result) {
            const data = unwrap(result)
            if (typeof data.bytes === 'number' && data.bytes > MAX_EDIT_BYTES) {
              throw new Error(translate('edit.tooLarge'))
            }
            return Object.assign({}, data, { text: new TextDecoder('utf-8', { fatal: true }).decode(data.data) })
          })
        },
        writeFile: function writeFile(sessionId, path, content, expectedVersion) {
          // Optional on purpose: a write-registration problem must not disable the
          // whole annotation UI. If unavailable, only the save action reports it.
          const remote = ctx.get('remote.textAnnotator')
          if (!remote) return Promise.reject(new Error('text-annotator write Remote is unavailable'))
          return remote.writeFile({
            sessionId: sessionId,
            path: path,
            content: content,
            expectedVersion: expectedVersion,
          })
        },
        workspaceRoot: function workspaceRoot(sessionId) {
          try {
            const snapshot = ctx.sessions.list ? ctx.sessions.list.getSnapshot() : undefined
            const row = snapshot && snapshot.byId ? snapshot.byId[sessionId] : undefined
            return row && typeof row.cwd === 'string' ? row.cwd : ''
          } catch (_error) {
            return ''
          }
        },
        send: function send(sessionId, text) {
          // The Agent scope a Session is borrowed as carries no `inject` list, so
          // `scope.conversation` is refused by the injection check. `get()` returns
          // the same service bound to that scope, which is how a caller addresses
          // one Session's conversation.
          const scope = ctx.sessions.scope(sessionId)
          const conversation = scope === undefined || typeof scope.get !== 'function' ? undefined : scope.get('conversation')
          if (conversation !== undefined && typeof conversation.send === 'function') return conversation.send(text)
          // A Session whose generation was released between render and send still
          // accepts the prompt through a retained reference.
          return ctx.sessions.using(sessionId, { source: 'controllerOperation' }, function prompt(reference) {
            return reference.binding.session.prompt([{ type: 'text', text: text }], 'queue').then(function accepted(result) {
              if (result && result.ok === false) {
                const failure = result.error || {}
                throw new Error(failure.message || failure.code || 'prompt rejected')
              }
            })
          })
        },
      }

      ctx.effect(function tabType() {
        return ctx.sidebarRightTabs.register({
          id: TAB_ID,
          kind: TAB_KIND,
          // Every chosen file gets its own tab; visited directory and file bodies
          // stay mounted so switching tabs does not erase their state.
          multiple: true,
          keepMounted: true,
          priority: 'extension',
          title: function title() { return translate('tab.title') },
          guide: [{
            id: 'annotations',
            // Right after the guide's own "工作区文件" card (files: 10, context and
            // terminal: 20), because this page opens a workspace file too.
            order: 15,
            title: function title() { return translate('tab.title') },
            description: function description() { return translate('guide.description') },
            icon: AnnotateIcon,
          }],
        })
      }, 'dsh-text-annotator: tab type')

      ctx.effect(function tabBody() {
        return ctx.slots.inject('sidebar.right.pane.tab', function injectBody() {
          return ctx.slots.register({
            name: 'sidebar.right.pane.tab',
            key: TAB_ID,
            locale: NS,
            inject: function face() { return { api: api } },
          }, AnnotatorTab)
        })
      }, 'dsh-text-annotator: tab body')

      ctx.effect(function tabTitle() {
        return ctx.slots.inject('sidebar.right.pane.tab.title', function injectTitle() {
          return ctx.slots.register({
            name: 'sidebar.right.pane.tab.title',
            key: TAB_ID,
            locale: NS,
            inject: function face() { return {} },
          }, TabTitle)
        })
      }, 'dsh-text-annotator: tab title')

      // Expose `textAnnotator/writeFile` to this plugin's own client fiber.
      // Keep a failure contained: reading and annotation still work without it.
      if (ctx.remote && typeof ctx.remote.$mount === 'function') {
        try {
          await ctx.remote.$mount(WRITE_REMOTE_CONTRIBUTION)
        } catch (error) {
          if (typeof console !== 'undefined' && typeof console.error === 'function') {
            console.error('dsh-text-annotator: failed to mount write Remote', error)
          }
        }
      }
    }

    return {
      name: 'dsh-text-annotator',
      // Declared, not merely used: `remote.workspaceFiles` is a namespace service of
      // its own, and `conversation` / `sidebarRight` are the services this page
      // exists for, so a profile without them leaves the plugin inactive instead of
      // throwing when a panel is opened.
      inject: [
        'slots', 'locale', 'sessions', 'conversation', 'remote', 'remote.workspaceFiles',
        'sidebarRight', 'sidebarRightTabs',
      ],
      apply: apply,
    }
  },
})
