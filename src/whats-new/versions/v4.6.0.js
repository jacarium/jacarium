// Release notes for 4.6.0 (written by hand from v4.5.4..HEAD).
export const version = '4.6.0';
export const date = '2026-12-04';

export const features = [
  {
    id: 1,
    category: 'DOCUMENTS',
    content: [
      {
        type: 'list',
        items: [
          "Files: a folder on your computer beside Documents and Templates in the sidebar (desktop app only, not synced). Every file is listed, IDE-style, with type icons, nested folders, multi-select and bulk actions in the right-click menu",
          "Text files open in a code mode with syntax highlighting for 143 languages, completion and a language picker; images, PDFs and audio open in their own viewers",
          "Auto save for files in Settings, Editor (after a delay, on focus change, on window change or off, also by file size); an M on the tab marks a file with unsaved changes or one changed outside the app, and every file tab keeps its own unsaved text",
          "Find in Files searches Everywhere, all Documents or a category, or all Files or a top-level folder",
          "Run code blocks: a Run button on bash, sh, zsh, python, JavaScript, TypeScript, ruby, perl, php, go and PowerShell blocks in Documents and Markdown files. The first run asks, showing the code, the interpreter and the folder; documents shared with you always ask. Desktop app only",
        ]
      }
    ]
  },
  {
    id: 2,
    category: 'DESKTOP',
    content: [
      {
        type: 'list',
        items: [
          "Run panel under the editor: run a file with its interpreter and see the output, or open an integrated terminal. Settings, Interpreters picks the interpreter per file type and per folder, and where files run from",
          "Programs run with your own rights and are not sandboxed; each Files folder asks once before anything in it runs",
          "Ctrl+C in the terminal the app was started from quits it again",
        ]
      }
    ]
  },
  {
    id: 3,
    category: 'UI',
    content: [
      {
        type: 'list',
        items: [
          "One status bar for the whole app, under each page: cursor position, language, encoding, sync and the other indicators now live there instead of in a corner",
          "Zen mode keeps the status bar and the Run panel; a Zen item in the status bar leaves zen mode",
          "The Santa hat is gone from the logo",
        ]
      }
    ]
  },
  {
    id: 4,
    category: 'DIAGNOSTICS',
    content: [
      {
        type: 'list',
        items: [
          "Must-gather: Config Map and Secret pages under Workloads, with search and filters and a detail with the keys, events and the JSON viewer. Password-like values in config maps and every secret value stay masked until you choose Reveal; values must-gather did not collect are named as such",
          "Pod and Deployment details link to the config maps and secrets they use",
          "A click on the Namespace or Name text of a Pod Disruption Budget row now opens its detail",
        ]
      }
    ]
  },
  {
    id: 5,
    category: 'SECURITY',
    content: [
      {
        type: 'list',
        items: [
          "Base image ubi9-minimal 9.9 with the json-glib and libmodulemd security fixes",
          "Electron 45.6.1 (Chromium 156) and the Python packages updated, gunicorn 27 and cryptography 50 among them; pip 26.3 in the image",
        ]
      }
    ]
  },
  {
    id: 6,
    category: 'DEPLOY',
    content: [
      {
        type: 'list',
        items: [
          "Updated dependencies: vite 8.4.0, CodeMirror packages, @lezer/markdown, pkijs, react-colorful and the CodeQL workflow action. The editor view stays on 6.43.15, because 6.44 can delete a line break in long files",
        ]
      }
    ]
  }
];
