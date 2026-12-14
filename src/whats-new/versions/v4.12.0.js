// Release notes for 4.12.0 (written by hand from v4.11.0..HEAD).
export const version = '4.12.0';
export const date = '2026-12-14';

export const features = [
  {
    id: 1,
    category: 'DIAGNOSTICS',
    content: [
      {
        type: 'list',
        items: [
          "SOS Security: a Logs column in a check's details. Open logs opens the log in the Log Viewer, filtered by the address, account, program or service the row names",
          "Web access log rows link only the logs that client appears in",
          "Nested tables in SOS and MG details: search and filters over 10 rows, pages over 25",
          "Nested tables scroll sideways when too wide, and long paths are no longer cut off (e.g. nmcli as collected)",
          "SOS Package Changes: Transactions has search, Action, User and Date filters, pages and sorting",
        ]
      }
    ]
  },
  {
    id: 2,
    category: 'DOCUMENTS',
    content: [
      {
        type: 'list',
        items: [
          "The sidebar and the right-hand panels can be widened up to 900 px. The editor always keeps at least 480 px",
          "Long names are shortened in the middle, so the end and the file extension stay visible. Settings > Editor turns it off",
          "The sidebar handle works from the keyboard. Double-click fits the longest name",
          "Preview and side preview show the current section line, like the editor. Settings > Editor > Show current section",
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
          "chart.js 4.6.3, lucide-react 1.88.0, js-yaml 5.5.1 and other npm updates past seven days",
          "AI SDKs: openai 3.65.0, anthropic 2.17.0, google-genai 3.7.0",
          "Default Claude model: Sonnet 5.5 (claude-sonnet-5-5; on Bedrock global.anthropic.claude-sonnet-5-5). A model chosen in Settings stays",
        ]
      }
    ]
  }
];
