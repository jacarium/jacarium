// Release notes for 4.14.2 (written by hand from v4.14.1..HEAD).
export const version = '4.14.2';
export const date = '2026-12-18';

export const features = [
  {
    id: 1,
    category: 'DIAGNOSTICS',
    content: [
      {
        type: 'list',
        items: [
          "Log Viewer and Histogram: messages such as Limit Reached open over the whole window, centred, instead of far down a long log",
          "Histogram: clicking a bar names its period (the day, or the date and time), a bar with no anomaly says so, and bars start on round times",
          "must-gather Pods per Node: a large cluster's nodes scroll inside the chart, every node name readable",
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
          "Container image: gnupg2 updated (RHSA-2026:113965, CVE-2026-105712)",
          "Caddy's go-jose v3 GO-2026-6813 recorded as not affected (the code is never used by Jacarium's Caddy configuration)",
        ]
      }
    ]
  }
];
