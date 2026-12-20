// Release notes for 4.15.1 (written by hand from v4.15.0..HEAD).
export const version = '4.15.1';
export const date = '2026-12-20';

export const features = [
  {
    id: 1,
    category: 'SECURITY',
    content: [
      {
        type: 'list',
        items: [
          "Node.js 26.15.1 in the server image: fixes CVE-2026-143945 (Critical), memory corruption in JSON.parse() on malformed input that the central server could receive before sign-in",
          "Central server: an unexpected error is answered with a short sentence and an error id; the details go to the server log only",
          "Log Viewer: the From / To time is checked in linear time (a crafted value could make it slow)",
        ]
      }
    ]
  },
  {
    id: 2,
    category: 'MISC',
    content: [
      {
        type: 'list',
        items: [
          "Settings > About > Verify this release opens the verification steps, now in SECURITY.md",
          "Shorter README; the details are in the docs (new docs/ACCESSIBILITY.md, Downloads and Installing on Linux in docs/DESKTOP.md)",
          "Python packages updated: anthropic 2.20.0, google-genai 3.9.0, selenium 4.55.0, google-auth 2.63.5, google-api-python-client 2.204.1, boto3 1.44.23",
          "Building from source: rebuild.sh always builds on the host; the old Linux builder container is gone (--no-container is still accepted)",
        ]
      }
    ]
  }
];
