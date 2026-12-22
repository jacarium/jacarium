// Release notes for 4.16.0 (written by hand from the previous release..HEAD).
export const version = '4.16.0';
export const date = '2026-12-23';

export const features = [
  {
    id: 1,
    category: 'DOCUMENTS',
    content: [
      {
        type: 'list',
        items: [
          'New: Sheets - spreadsheets beside your documents, in Documents and as .jsheet files in Files: tabs, formulas with the usual functions and references to other tabs, number formats, bold / italic / strikethrough, alignment, borders, Wrap text and line breaks in a cell, a filter with dropdowns, sorting, the fill handle with Fill down / Fill right, copy, cut and paste, and a phone layout',
          'Sheets rows and columns: insert, delete, clear, hide and show from the row number\'s or column letter\'s menu; merge and unmerge cells (Merge all, Merge rows, Merge columns); freeze a row and a column so they stay in view while scrolling; double-click the border between two column letters to fit the column to its content',
          'Sheets formulas: suggestions while you type (=SU offers SUM and SUMIF) with the function\'s syntax and the current argument in bold; click a cell, also on another tab, to insert its reference; missing closing brackets are added when you press Enter; a range where one value is expected, too many or too few arguments and unknown function names are underlined while you type',
          'Sheets charts: a Charts panel beside the grid (under it on a phone) whose charts are saved with the sheet and update as the cells change - bars, lines or pie, a name and X / Y axis labels for each, Download PNG, and rows added below the data included',
          'Large sheets work like large documents: a sheet is limited only by where it is kept (about 1,000,000 rows of five columns in the Local Database, 32 MB as a file in Files, at most 2,097,152 rows a tab), and one larger than 16 MB stays on this device instead of syncing to the home server',
          'Sheets import CSV and export CSV (one tab) and XLSX (the whole sheet); the ZIP, JSON, Base64 and PDF exports, Find in Files and the AI context include them',
          'Sharing a sheet with the team sends the whole sheet on each save; there is no live co-editing of sheets yet. Sharing sheets needs the home server updated to this release',
          'Files: the status bar says how a large file is saved - Auto save (3 s), Auto save on tab change or ⌘S, or Auto save off (large file) – press ⌘S to save - and the size settings are in lines/rows',
          'A save the Local Database refuses because the item is too large (about 127 MB) is now reported as Save Failed and tried again, instead of being counted as saved',
        ]
      }
    ]
  },
  {
    id: 2,
    category: 'UI',
    content: [
      {
        type: 'list',
        items: [
          'Sidebars and side panels open and close with the same motion as the Run panel; Settings > Accessibility > Reduce motion makes it instant',
          'Pages opened in their own window (Tools, Diagnostics, AI Chat, Calendars, Kanban, Workflow, Tasks) now follow Reduce motion and the other Accessibility settings, and pick up a change made in the main window straight away',
        ]
      }
    ]
  },
  {
    id: 3,
    category: 'DEPLOY',
    content: [
      {
        type: 'list',
        items: [
          'Files and the code runner as a pod file for podman kube play (deploy/jacarium.kube.files-run.yaml), described in docs/SELF_HOSTING.md',
          'jacarium-server recognises a pod started by podman kube play and updates it through its pod file (--kube); a pod file that a systemd unit plays is updated by restarting the unit',
          'New guide for moving a deployment that root runs to rootless podman: deploy/MIGRATE-ROOTLESS.md',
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
          'must-gather certificates: with cryptography 51.0.1, a certificate whose subject holds a non-ASCII IA5String can no longer be read and is shown as no certificate; DSA keys are still named',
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
          'Electron 45.8.2: fixes CVE-2026-143945 in V8\'s JSON parser (Chromium 156.0.8078.159)',
          'Container image: ubi9-minimal base 9.9-1797496055 with the glibc (RHSA-2026:115930) and libxml2 (RHSA-2026:117416) updates',
          'CI: github/codeql-action 4.39.7 (GHSA-r4rr-x8p7-qv2x)',
          'VEX: plist (GHSA-rwwr-mcmf-whxp) and Pillow (GHSA-rr9w-vmjp-9cg9, ImageMath) are declared not affected, each with a check that keeps it true',
        ]
      }
    ]
  },
  {
    id: 6,
    category: 'MISC',
    content: [
      {
        type: 'list',
        items: [
          'RAG: fastembed 0.10.0 - indexing needs far less memory and time (864 chunks: 520 MiB in 6.5 s instead of 7.5 GB in 50 s) with the same search results; existing indexes keep working',
          'Dependencies updated: vite 8.4.3, lucide-react 1.91.0, marked 18.4.2, eslint 10.17.0 with @eslint/js 10.0.1, prettier 3.10.3, asn1js 4.1.0 and pkijs 4.0.1, concurrently 10.1.0, wait-on 9.5.1, @lydell/node-pty 1.2.0-beta.19; openai 3.69.1, anthropic 2.21.0, boto3 1.45.0, python-socketio 5.20.0, google-auth 2.63.6, python-dateutil 4.0.0, huggingface-hub 2.7.0; Caddy built with klauspost/compress 1.21.0',
        ]
      }
    ]
  }
];
