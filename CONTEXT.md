# open.md

Local-first Tauri desktop app. It opens a file on this machine. It does not fetch remote images. Opening a file does not write it.

## Terms

- **Document**: the local file that is open.
- **Read** and **Edit**: whether the document can be changed. Scene `.nfo` and `.log` stay Read only.
- **Rendered** and **Source**: whether Markdown is shown as formatted text or as raw text. These controls are independent of Read and Edit.
- **Classic**: Markdown Rendered Edit. The active line is source. The other lines stay rendered.
- **Companion**: JSON, CSV, config-style text, or a local raster image opened in the app.
- **Theme**: a named color set from the bundled catalog. The choice is remembered.
- **Single-instance**: optional mode that reuses one process. Multiple instances are the default.

## Surfaces

- The desktop window is the product. `pnpm run tauri dev` starts it.
- `pnpm run dev` serves the same UI in a browser, without the native window.
- The project site under `docs/` is a separate static page. It is not the reader.
