// Release notes for 4.9.0 (written by hand from v4.8.0..HEAD).
export const version = '4.9.0';
export const date = '2026-12-07';

export const features = [
  {
    id: 1,
    category: 'DOCUMENTS',
    content: [
      {
        type: 'list',
        items: [
          "Files on Linux follows outside changes again when the system's file watch limit is used up by another program, such as an editor: Files then checks the folder every few seconds, and goes back to watching by itself once watches are free again. Files on Linux now watches only the folders it shows, never .git or node_modules, so it uses a handful of watches instead of thousands",
          "The status bar says File watch limit reached while that lasts; a click shows the limit, how many watches are in use, which program holds most of them, and how to raise the limit",
          "Files on the desktop: Trash in the Files menu opens the system's Trash, in Finder, the file manager or the Recycle Bin",
        ]
      }
    ]
  },
  {
    id: 2,
    category: 'DIAGNOSTICS',
    content: [
      {
        type: 'list',
        items: [
          "Sosreport System, Open Files: a File watchers (inotify) view with status cards for the watches in use against the report's own max_user_watches, the watchers per user and per process against max_user_instances, the inotify limits and where they are set, and the log messages of a limit that was hit",
          "Must-gather Config Map and Secret: the Used by rows are as tall as their content again, with each use on its own line",
        ]
      }
    ]
  },
  {
    id: 3,
    category: 'MISC',
    content: [
      {
        type: 'list',
        items: [
          "Icons: lucide-react 1.83.0",
        ]
      }
    ]
  }
];
