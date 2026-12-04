# Files: opening untrusted files

The Files section opens whatever is in the folder the user picked: text,
images, PDFs and audio. Those files are **untrusted input** - a folder may be
a Git checkout, a download, a shared drive. This note says what each kind of
file can and cannot do once it is opened, and where that is enforced.

## One way in

Every byte of a file reaches the window through the main process
(`electron/fs-library.cjs`, called over the IPC of
`electron/fs-library-ipc.cjs`). The renderer never builds a path and never
sees an absolute one: it names a file by its path **relative to the chosen
folder**, and `resolveInside()` refuses anything that is not a plain path
below that folder - `..`, absolute paths, backslashes, NULs, the excluded
names (`.git`, `node_modules`, ...), and any path that passes through a
symbolic link or ends in one. There is no `file://` URL, no custom protocol
and no `webSecurity` exception: a viewer gets **bytes**, which it turns into
a `blob:` URL (images, audio) or hands to a parser as data (PDF).

| Call | Kinds | Size limit | Returns |
| --- | --- | --- | --- |
| `read` | text (decided on the bytes) | 32 MB | text, encoding, BOM, line endings |
| `readImage` / `readMedia` | png jpg jpeg gif webp svg bmp ico avif | 64 MB | bytes + the MIME type of the extension |
| `readMedia` | pdf | 128 MB | bytes |
| `readMedia` | mp3 m4a aac wav ogg oga opus flac weba webm | 128 MB | bytes + the MIME type of the extension |
| `write` | text only | 32 MB | - |

The MIME type comes from the main process's table, by the file's extension -
never from the file's content and never from the renderer. A file over its
limit is refused with a message; nothing is half-read. Images, PDFs and audio
are never written: `write` refuses their names in the main process, and the
renderer's `writeFsDocument` refuses them before it calls.

## Text

A file is text when its **bytes** are: valid UTF-8 with no NUL byte, or
UTF-16 with a byte order mark. Everything else is refused (`not-text`), so a
binary renamed `.txt` never reaches the editor, and a file in an encoding the
app cannot round-trip is never rewritten in another one. Text is shown in
CodeMirror as text; nothing in a code file is rendered as HTML or executed.
Syntax highlighting and completion are local parsers
(`@codemirror/language-data`); there is no language server and no network.

## Images, SVG in particular

An image is shown in an `<img>` whose source is a `blob:` URL
(`src/components/features/documents/ImageViewer.jsx`). **An SVG is only ever
an image**: its markup is never parsed into the page. In an `<img>`, a
browser runs no script from an SVG, fires none of its event handlers into the
page, and loads none of its external references - so `<script>`, `onload`,
`<foreignObject>` and remote `href`s are inert.
`tests/documents-files-text-images-electron.test.mjs` opens an SVG with a
script, an `onload` handler and a remote image and checks that nothing ran.

## PDF

PDFs are drawn by pdf.js (`pdfjs-dist`), not by Chromium's built-in viewer:
the built-in viewer needs plugins enabled in the window and decides for
itself what a PDF may do. With pdf.js the app asks for exactly two things -
the drawing of a page and its text - and nothing else exists:

- **No JavaScript.** PDF scripts run only in pdf.js's scripting sandbox,
  which a viewer has to create. This one never does (`pdf.sandbox` is not
  loaded, not even bundled into the page's chunk).
- **No live links, no forms.** The annotation layer and the XFA / AcroForm
  layers are not rendered (`annotationMode: DISABLE`, `enableXfa: false`), so
  a link in a PDF is ink on the page: there is no anchor to click, and
  nothing reaches `shell.openExternal`.
- **No network.** The document is given as bytes with range requests,
  streaming, auto-fetch and worker fetches off; no remote character maps or
  fonts are configured (a font the PDF does not embed is drawn with a system
  font).
- **The worker is the app's own file**, bundled by the build and loaded from
  the app's origin.
- Only the pages near the view hold a canvas; password-protected PDFs are
  not opened.

`tests/documents-files-pdf-audio-electron.test.mjs` opens a PDF with a
JavaScript open action and a URI link and checks that `alert` / `print` /
`open` were never called, that there is no anchor, that a click on the link
navigates nothing and opens no browser, and that no resource was requested
from outside the app.

## Audio

An audio file plays in an `<audio>` element that is never attached to the
page (`src/utils/audioTabs.js`), from a `blob:` URL. Decoding is Chromium's;
a file that is not audio simply fails to load and the player says so. A
`.webm` may be audio or video, which its name cannot say: the main process
reads the head of the file (`mediaKind`, `webmHasVideo`: a video track type
or a video codec id) and a `.webm` with a video track is refused - by
`readMedia` too - and reported as unsupported.

## What is not covered

- The decoders themselves (Chromium's image and audio decoders, pdf.js's
  parser) are third-party code processing untrusted bytes. They are kept
  current through the normal dependency updates (Electron, `pdfjs-dist`).
- A text file is shown as text, but its *content* may still be misleading
  (bidirectional control characters, look-alike names). The editor shows
  special characters (`highlightSpecialChars`), nothing more.
