# Markdown WYSIWYG changes

This local branch adds basic Markdown file support to Excalidraw by treating an
opened `.md` file as a native Excalidraw text element. Editing still uses the
raw Markdown source, while the element renders formatted Markdown when it is not
actively being edited.

## User-facing behavior

- Open Markdown files from the app menu or welcome screen.
- Markdown content is inserted as a normal Excalidraw text element.
- Double-click/edit mode shows the raw Markdown text.
- Clicking outside edit mode renders basic Markdown formatting on the canvas.
- Existing Excalidraw text controls still apply because the Markdown document is
  backed by a text element.
- Task list checkboxes can be toggled directly on the canvas without entering
  text edit mode.
- The cursor changes to a pointer when hovering over a rendered task checkbox.

## Supported Markdown rendering

The renderer currently supports:

- Headings: `#`, `##`, `###`
- Bold: `**text**` and `__text__`
- Italic: `*text*` and `_text_`
- Underline: `++text++` and `<u>text</u>`
- Inline code: `` `code` ``
- Fenced code blocks
- Unordered lists
- Ordered lists
- Blockquotes
- Task list items: `- [ ] task` and `- [x] task`
- Basic pipe tables:

```md
| Name | Status |
| --- | :---: |
| Alpha | **Done** |
| Beta | _Todo_ |
```

Tables render with bordered cells, a subtle header fill, separator-row alignment
support, and inline formatting inside cells. Wide table content is clipped to
the text element width instead of spilling outside the box.

## Main files

- `excalidraw-app/components/MarkdownEditor/file.ts`
  - File picker helpers for opening Markdown files.
- `excalidraw-app/App.tsx`
  - Creates the Markdown-backed text element when a Markdown file is opened.
- `excalidraw-app/components/AppMainMenu.tsx`
  - Adds the menu entry for opening Markdown.
- `excalidraw-app/components/AppWelcomeScreen.tsx`
  - Adds the welcome-screen entry for opening Markdown.
- `packages/element/src/markdownText.ts`
  - Parses, lays out, caches, renders, hit-tests, and toggles rendered Markdown
    text.
- `packages/element/src/renderElement.ts`
  - Routes Markdown text elements through the custom renderer.
- `packages/element/src/index.ts`
  - Exports the Markdown text helpers.
- `packages/excalidraw/components/App.tsx`
  - Handles checkbox click toggling and checkbox hover cursor behavior.
- `packages/excalidraw/components/canvases/StaticCanvas.tsx`
  - Passes the active text-editing state into static canvas rendering.
- `packages/excalidraw/types.ts`
  - Adds the static render state shape needed by the Markdown renderer.

## Rendering model

Markdown support is intentionally implemented as a custom render path for
Excalidraw text elements, not as an HTML overlay. This keeps Markdown documents
inside the scene model and allows the normal canvas transform, zoom, selection,
and text tooling to continue working.

Markdown elements are identified with custom data:

```ts
customData: {
  markdownText: true;
  sourceFileName?: string;
}
```

When the element is being edited, Excalidraw uses its normal text editing flow.
When the element is not being edited, `renderMarkdownTextElement()` draws the
formatted version directly onto the canvas.

## How the changes were made

The implementation follows the existing Excalidraw text-element flow as much as
possible:

1. Markdown file opening was added at the app level.
   - `excalidraw-app/components/MarkdownEditor/file.ts` wraps the browser file
     picker and reads `.md` files as text.
   - `excalidraw-app/components/AppMainMenu.tsx` and
     `excalidraw-app/components/AppWelcomeScreen.tsx` expose the action in the
     UI.
   - `excalidraw-app/App.tsx` creates a normal text element from the Markdown
     file contents and marks it with `customData.markdownText`.

2. Markdown rendering was added in the element package.
   - `packages/element/src/markdownText.ts` owns the Markdown parsing, wrapping,
     layout caching, canvas rendering, checkbox hit-testing, and task toggling.
   - The parser is intentionally small and local. It does not use a full
     Markdown AST library.
   - The renderer produces canvas text and shapes directly, matching Excalidraw's
     scene transform instead of layering HTML above the canvas.

3. The regular renderer was taught to recognize Markdown text elements.
   - `packages/element/src/renderElement.ts` detects Markdown text elements and
     calls `renderMarkdownTextElement()` when the text element is not actively
     being edited.
   - Markdown text is drawn directly to the visible canvas in non-export renders
     so zooming stays crisp. This avoids the aliasing that happened when the text
     was cached as a bitmap and scaled.

4. Editing remains native Excalidraw text editing.
   - While editing, the raw Markdown source is shown in the normal text editor.
   - After editing ends, the custom renderer displays the formatted version.
   - `packages/excalidraw/components/canvases/StaticCanvas.tsx` and
     `packages/excalidraw/types.ts` pass enough app state into the static canvas
     path so the renderer can tell when a text element is actively being edited.

5. Checkbox interaction was added at the app layer.
   - `packages/excalidraw/components/App.tsx` checks pointer down events against
     rendered Markdown task checkbox bounds.
   - When a checkbox is clicked, the source line is toggled between `[ ]` and
     `[x]`, the text dimensions are refreshed, and the updated element is pushed
     back through `updateScene()`.
   - Pointer hover also uses the checkbox hit-test so the cursor changes over
     interactive task boxes.

6. Layout caching was added after large files proved slow.
   - Markdown parsing, word wrapping, table measurement, baselines, and checkbox
     bounds are cached in `packages/element/src/markdownText.ts`.
   - The cache key uses the element version, version nonce, text length, width,
     font size, font family, line height, and text alignment.
   - Rendering and checkbox hit-testing both reuse the cached layout.

7. Basic table rendering was layered into the same cached layout.
   - Pipe tables are detected before ordinary paragraph/list parsing.
   - The separator row supplies column alignment.
   - Column widths are measured from cell text and scaled down to fit the text
     element width.
   - Cells are rendered with canvas `strokeRect()`, clipped content, a subtle
     header fill, and inline span formatting.

## Performance notes

The Markdown renderer keeps a layout cache keyed by the text element's version,
version nonce, width, font size, font family, line height, text alignment, and
text length. The cached layout includes wrapped lines, table geometry, baselines,
and task checkbox bounds.

This cache is important because Markdown layout requires canvas text measurement.
Without caching, large Markdown files could be reparsed and rewrapped on every
render and pointer move. Checkbox hover and click hit-testing now reuse cached
checkbox bounds.

The cache is capped at 100 text elements.

## Things to watch out for

- There are two git repos on disk. The real repo for this work is
  `/Users/danbenyamin/Documents/Excalidraw/excalidraw`. The parent directory is
  also a git repo, but it only sees `excalidraw/` as an untracked folder.
- `excalidraw-app/` is not a separate repo here. It is a package inside the
  Excalidraw monorepo.
- Keep Markdown elements as normal text elements. Moving this to an HTML overlay
  will likely reintroduce zoom, selection, export, and transform mismatches.
- The direct canvas draw path was chosen to keep Markdown text crisp while
  zooming. Replacing it with bitmap element caching may make the text look
  aliased again.
- Pointer hover is a hot path. Do not reparse or rewrap Markdown from pointer
  move handlers. Use the cached layout and cached checkbox bounds.
- Checkbox toggling must update `originalText` and refresh text dimensions. If
  dimensions are not refreshed, selection boxes and hit-tests can drift from the
  rendered content.
- Table support is intentionally basic. Escaped pipes, multiline cells, nested
  block content, and cell wrapping are not implemented.
- The parser is order-sensitive. Table detection happens before list parsing so
  pipe-table rows do not fall through as plain paragraphs.
- The layout cache depends on element versioning. If future code mutates text
  element fields without bumping version/versionNonce, stale Markdown layout is
  possible.
- The dev server watches build output. Running `yarn build:app` while the dev
  server is active can cause a burst of Vite reload chatter from generated
  `build/` files, even when the build succeeds.

## Current limitations

- This is a small Markdown renderer, not a full CommonMark implementation.
- Nested inline styles are not deeply parsed.
- Escaped pipe characters inside table cells are not handled.
- Tables do not wrap cell text; oversized cell content is clipped.
- Images, links, Mermaid, HTML blocks, footnotes, and complex Markdown extensions
  are not rendered.
- Saving back to the original `.md` file is not implemented here.

## Verification commands

These commands passed after the Markdown cache and table rendering changes:

```sh
./node_modules/.bin/eslint --ext .ts,.tsx packages/element/src/markdownText.ts packages/excalidraw/components/App.tsx
yarn test:typecheck
yarn build:app
```

The local dev server can be run with:

```sh
yarn --cwd ./excalidraw-app start --host 127.0.0.1 --port 3001
```
