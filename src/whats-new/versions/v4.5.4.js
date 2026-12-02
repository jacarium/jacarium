// Release notes for 4.5.4 (written by hand from v4.5.3..HEAD).
export const version = '4.5.4';
export const date = '2026-12-02';

export const features = [
  {
    id: 1,
    category: 'SECURITY',
    content: [
      {
        type: 'list',
        items: [
          "DOMPurify 3.5.0, which cleans the HTML of every document preview, with its latest sanitizer hardening",
          "LanceDB 0.41.0 for the AI document index: it no longer trusts embedding settings stored in a table by default; Jacarium's index never stores them, so existing indexes open as before",
          "The documented not affected decisions for the build tools are now also published in the form OpenSSF Scorecard and OSV-Scanner read, generated from the same decisions and kept in sync by a test",
        ]
      }
    ]
  },
  {
    id: 2,
    category: 'DEPLOY',
    content: [
      {
        type: 'list',
        items: [
          "Updated dependencies: marked 18.3.0, boto3 1.44.3, flask-socketio 5.7.2 with python-socketio 5.18.1, google-auth 2.62.2, selenium 4.52.0, certifi, lib0 for the central server, the Go build image, and the CodeQL and Scorecard workflow actions",
        ]
      }
    ]
  }
];
