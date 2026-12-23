// Release notes for 4.16.2 (written by hand from the previous release..HEAD).
export const version = '4.16.2';
export const date = '2026-12-23';

export const features = [
  {
    id: 1,
    category: 'DOCUMENTS',
    content: [
      {
        type: 'list',
        items: [
          'A sheet\'s tab no longer shows an icon, the same as a document\'s tab; "<category> · Sheet" under the name says what it is',
          'Code blocks: highlight.js 11.13.0 colours a bash command\'s options (-la, --color), highlights more of Go (methods with a receiver, min, max, clear, any, comparable), and handles Python f-strings and YAML anchors better',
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
          'highlight.js 11.13.0 fixes slow highlighting of crafted bash and YAML code (ReDoS)',
          'Central server: log lines with values from a request remove line breaks in the form CodeQL recognises (js/log-injection)',
          'Sheets: a filter\'s columns and a tab\'s column widths are built without writing a property named by the file; tests show a sheet with prototype-polluting names (constructor, prototype and the like) is refused',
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
          'Dependencies updated: vite 8.4.4 (with rolldown 1.5.0), lucide-react 1.92.0',
        ]
      }
    ]
  }
];
