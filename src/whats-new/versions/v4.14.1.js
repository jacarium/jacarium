// Release notes for 4.14.1 (written by hand from v4.14.0..HEAD).
export const version = '4.14.1';
export const date = '2026-12-17';

export const features = [
  {
    id: 1,
    category: 'DIAGNOSTICS',
    content: [
      {
        type: 'list',
        items: [
          "Log Viewer: From and To times beside the Date Range (hh:mm or hh:mm:ss) read just part of a day, for the viewer and the histogram",
          "Log Viewer: Load Logs over a very large log no longer greys out or freezes the viewer; a load stops at 1,000,000 entries and says so (Limit Reached)",
          "Log Viewer: To is honoured for logs whose lines are not in time order",
          "Log Viewer: a log's parser is chosen by its path inside the report, not by the folder the report sits in",
          "Security: Open logs on a row with a time opens the log at that moment, filtered to the event",
        ]
      }
    ]
  },
  {
    id: 2,
    category: 'SECURITY',
    content: [
      {
        type: 'list',
        items: [
          "semver updated to fixed versions (GHSA-rfgr-cjwv-66j6)",
        ]
      }
    ]
  }
];
