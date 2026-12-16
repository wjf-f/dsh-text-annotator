# dsh-text-annotator

Annotate a text file in the right sidebar of the DeepSeek Harness Web GUI and send the
selected lines into the current session.

## Install from GitHub

Clone or download this repository, then open **Plugins → Add plugin** in DeepSeek Harness and
select the `text-annotator` directory. No build step or dependency installation is required.
The plugin was initially built for DSH 0.2.2 and updated for **DSH 0.3.0-rc.2**. Other releases
are not verified. After upgrading DSH across a major release, restart the web server so the Host
Typert manifest and Client Remote contribution are reloaded.

## What it adds

One right-sidebar page type, **文本标注 / Text annotations**, that renders a workspace text file
line by line and turns a line selection plus a note into one message for the session.

## Use it

1. Open the right sidebar's start page and click the **文本标注 / Text annotations** card (second
   card, right after **工作区文件 / Workspace files**). The panel opens in that spot with a
   workspace file chooser.
2. Pick a file: expand folders inline in the workspace tree, or type a workspace-relative or
   absolute path and press **打开 / Open**. Directory children load lazily on first expansion and
   stay cached when collapsed. Each level uses DSH's built-in natural order: directories first,
   then case-insensitive numeric-aware names, so `file2` and `第2章` precede `file10` and
   `第10章`. The tree stays in its own **选择文件** tab and each file opens in a new tab named
   after it. Switching between directory and file tabs preserves each tab's expanded
   folders, file, selection, and comment state; the expanded folders are also restored after a
   remount. Reopening the browser reveals the same tree rather than resetting to the root.
3. Select lines: click a line to select it and click it again to drop it — a click anywhere on the
   line, or on its line number, toggles that line, so a selection does not have to be contiguous.
   Shift-click adds a range; dragging over text replaces the selection with the dragged range. Each
   contiguous selected run has a quiet tinted background.
4. A horizontal comment box appears directly beside the selection: type into **添加评论… / Add a
   comment…** and press **Enter** or the send icon to send. There is no separate button to
   open first. The box opens above the first selected line when there is room and stays
   inside the visible width when the text scrolls sideways. Drag the box by an empty edge to move it;
   its position is bounded to the visible area and resets when the selection closes. **Escape**
   clears the selection. One user message enters the session:

   ```
   【文本标注】/abs/path/to/file.md · 第 12–15 行

   > 12 | line twelve
   > 13 | line thirteen
   > 14 | line fourteen
   > 15 | line fifteen

   标注：the note you wrote
   ```

   A selection that skips lines quotes them in file order with a `> …` marker between groups, and
   its header names them compactly (`第 3、7–9 行`).



## Read, annotate, and edit modes

Every file tab starts **read-only**. The file bar also provides a soft-wrap control and a reload
control. Soft wrap is enabled by default: long lines fold to the
panel width without changing file content; turn it off to scroll horizontally. The preference is
remembered per tab and also applies to the editor.

Switching between read-only, annotation, and edit modes keeps the current scroll position, and
reloading the same file does not jump back to the top either. Opening a different file starts at
its own top. The two independent mode toggles are:

- **标注 / Annotate** enables line selection and the floating comment box. Click it again to return to
  read-only mode; without it, clicking or dragging text does not create an annotation.
- **编辑 / Edit** loads the complete file into an editor with a synchronized line-number gutter
  (wrapped lines stay aligned when soft wrap is on). **⌘/Ctrl + S** or **保存 / Save** writes it;
  **放弃修改 / Discard changes** restores the loaded text and leaves edit mode. Annotation and editing
  are mutually exclusive, and a dirty editor cannot be left silently.

Writes go through this bundle's `textAnnotator/writeFile` Host Remote. DSH 0.3 mounts only its
built-in Remote namespaces by default, so the browser half mounts this plugin's own
`TypertRemoteContribution` through `ctx.remote.$mount()` before offering Save. The Host resolves the
path against the Session workspace, applies the Session's current sandbox policy, and atomically
replaces the file only when its version still matches the editor's loaded version. A newer external
change is reported instead of overwritten. Editing is limited to files up to **2 MiB**.

## How it works

- The page type registers through the public right-sidebar path: the definition into
  `ctx.sidebarRightTabs`, the body and chip title into the `sidebar.right.pane.tab` and
  `sidebar.right.pane.tab.title` seats under the same id. It declares `multiple: true` so every file
  opens independently, and `keepMounted: true` so tab switches retain each tab's state.
- File content comes from the shipped `workspaceFiles` Remote
  (`ctx.remote.workspaceFiles.read/list`), so reads are line-paged and the Session identity
  travels with every call. A listing always names a real directory: the root is the Session's
  workspace directory, with `.` as the second attempt.
- Picking a file also records it in the tab's navigation parameters, which is what the tab chip
  shows, so two panes are distinguishable.
- The prompt is sent with the scope-addressed conversation face,
  `ctx.sessions.scope(sessionId).conversation.send(text)`.
- Every visible string runs through `ctx.locale`, and every color is a host theme token
  (`--dsw-alias-interactive-bg-*`, `-button-primary-*`, `-state-business-primary`, `-label-*`), so
  light and dark themes both come from the host.

## Limits

- Reads are paged at 400 lines; **加载更多 / Load more** appends the next page. A send refuses a
  selection whose lines are not loaded yet instead of quoting empty lines.
- One quote is capped at 40 lines / 4000 characters (400 per line), and the message says so when
  it is cut.
- The chooser lists common text files; other files can still be opened by typing their path, and
  a non-UTF-8 file reports the Host's read failure instead of rendering. Browsing always starts at
  the Session workspace root; an absolute file outside that workspace can be read, but its parent
  directory cannot be browsed as workspace content.
- The panel remembers only its open file, one key per Session and tab. Sent annotations exist only
  as real session messages; there is no second panel-local annotation history.
- Turning the plugin off removes the guide card and any open annotation tab.
