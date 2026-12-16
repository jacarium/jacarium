// Release notes for 4.14.0 (written by hand from v4.13.0..HEAD).
export const version = '4.14.0';
export const date = '2026-12-16';

export const features = [
  {
    id: 1,
    category: 'DIAGNOSTICS',
    content: [
      {
        type: 'list',
        items: [
          "SOS Package Changes: a transaction's command line shows exactly what the history file holds; the cut marker and the dnf history info fill-in are gone",
          "Diagnostics reads stay inside the chosen report: a link in a report that points outside it is not followed",
          "SOS Network Configuration no longer fails on a report without NetworkManager data",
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
          "Central server: one malformed message from a client no longer stops the server; client IDs are checked and client values are cleaned before they are logged",
          "A crafted sosreport can no longer hang or exhaust the DPDK parser (CPU masks and CPU lists); slow text patterns in AI chat, document indexing and workflow variables are replaced",
          "Unexpected backend errors answer with a short message and an error id; the details go to the backend log",
          "Jira proxy answers JSON or plain text only, with nosniff",
          "Diagnostics pages take messages from the app window only, and chart options ignore prototype keys",
          "CodeQL scans the app's code with its configuration in the repository; COPR installs its tools by checksum",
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
          "Tools and AI Chat: the search sits in its own band like the Workflows Node Library, with a clear button and Escape",
          "Theme editor: typing straight after opening keeps the text",
        ]
      }
    ]
  }
];
