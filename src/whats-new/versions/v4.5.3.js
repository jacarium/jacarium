// Release notes for 4.5.3 (written by hand from v4.5.2..HEAD).
export const version = '4.5.3';
export const date = '2026-12-02';

export const features = [
  {
    id: 1,
    category: 'DOCUMENTS',
    content: [
      {
        type: 'list',
        items: [
          "Preview a document beside its editor: right-click a document tab and choose Preview in Right Pane (or Left Pane). The preview follows your typing and your scrolling; the toolbar Preview button is unchanged",
          "Much faster live preview for long documents: only the part you changed is redrawn, updates keep up while you type, scrolling follows smoothly inside long blocks, and documents with [[toc]], headers and footers are fast too",
          "Very large documents, up to about two million lines, stay usable: the preview draws only what is on screen, reads the document in the background so opening never freezes the app, and copy, select all, Find and text size work across the whole document",
          "Mermaid diagrams no longer flicker while you type; a diagram you are editing keeps its last drawing until the new one is ready",
          "A thin line under the toolbar shows the section you are in (its heading path); click a heading to jump to it. It can be switched off in Settings, Editor",
          "PDF export of long documents no longer freezes the app and shows its progress",
          "Text you have just typed is no longer replaced when the document list refreshes or when an update arrives from another device",
          "Pages that wrap everything in html and body tags no longer slow typing down",
        ]
      }
    ]
  },
  {
    id: 2,
    category: 'SETTINGS',
    content: [
      {
        type: 'list',
        items: [
          "The theme editor is now a panel beside the app: theme selection, colours and text sizes in one place, changes shown live on the real app, a sample dialog, and Save as new theme in its footer. Settings, Theme opens it",
          "Two text sizes: Interface (menus, tabs, buttons) and Documents (editor and preview), in Accessibility and in the theme editor. Your current size carries over unchanged",
          "Settings, Performance has a new Documents and preview section: Responsive, Balanced and Battery saver presets, switches for the live side preview and the background reader, and advanced limits with Reset to defaults. They are kept per device",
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
          "Code blocks show no lines between their rows on iPhone, also while typing or zoomed",
          "Renaming an item in any sidebar lets you select its text by dragging; the row no longer starts to move",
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
          "The sosreport Log Viewer lists the pod logs under var/log/pods by namespace, pod, container and file, including rotated and compressed files, each once, with split container log lines joined",
        ]
      }
    ]
  },
  {
    id: 5,
    category: 'SYNC',
    content: [
      {
        type: 'list',
        items: [
          "A document larger than the home server accepts (16 MB) is kept on the device and marked as too large in the sync status, instead of blocking sync and being sent again and again; all other documents keep syncing",
        ]
      }
    ]
  },
  {
    id: 6,
    category: 'DESKTOP',
    content: [
      {
        type: 'list',
        items: [
          "Electron 45.5.0 (Chromium 156.0.8078.109)",
          "The macOS app is now signed as a whole, so a download is no longer reported as damaged: macOS asks once, open it from System Settings, Privacy and Security, Open Anyway",
        ]
      }
    ]
  },
  {
    id: 7,
    category: 'SECURITY',
    content: [
      {
        type: 'list',
        items: [
          "Container base image ubi9-minimal 9.9-1796072640 with the fixed sqlite (RHSA-2026:104830)",
          "json-glib in the container image is updated to Red Hat's fixed build (CVE-2026-120194)",
          "ws 8.23.0 and engine.io 6.6.13 for the server and sync connections, and minimatch, cross-spawn 7.1.2 and tar 7.5.24 in the build tools",
          "The remaining tar advisories affect only the build tools, never the app; each is documented in the VEX and an automated check keeps confirming the build does not reach them",
        ]
      }
    ]
  },
  {
    id: 8,
    category: 'TESTS',
    content: [
      {
        type: 'list',
        items: [
          "New tests for the side preview, long and huge documents (including the packaged app), the theme editor, text sizes, performance settings, the Log Viewer pod logs, oversized sync records and the macOS signature",
        ]
      }
    ]
  }
];
