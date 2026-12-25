// Release notes for 4.16.3 (written by hand from the previous release..HEAD).
export const version = '4.16.3';
export const date = '2026-12-25';

export const features = [
  {
    id: 1,
    category: 'DOCUMENTS',
    content: [
      {
        type: 'list',
        items: [
          'A locked document keeps its editing toolbar, greyed out, with the same Locked notice as a sheet: "Locked: this document is read-only. Unlock it from its menu to edit."',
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
          'Settings > Audit is reworked: repeated entries are grouped with a count (hover for the first and last time), with a summary at the top, filters by kind of event, account and time range plus a search, paging instead of an ever-longer Show more, and export of the matching events as CSV or JSON',
          'Settings > Audit marks a sign-in from a new address or a new device, and a revoked device, and shows the device\'s name; reading the settings with their secrets now shows as needs attention',
        ]
      }
    ]
  },
  {
    id: 3,
    category: 'SECURITY',
    content: [
      {
        type: 'list',
        items: [
          'Container image: ubi9-minimal base 9.9-1797957508 with the shadow-utils update (RHSA-2026:121299, CVE-2026-150246, High), the sqlite update of RHSA-2026:120656 now from the base, and gnutls 3.8.10-10.el9_9 (CVE-2026-127039, CVE-2026-127040, both Low)',
          'Server: a desktop\'s central sign-in ticket is logged once an hour per account, address and device, so a new address or device is never left out of the log; each linked desktop carries a non-secret device id',
          'Audit: every value written to the audit log is kept to one word on one line, so a crafted value cannot forge a log line',
          'Build scripts install pip and PyInstaller by exact version and sha256 hash, and use npm ci instead of npm install (OpenSSF Scorecard pinned dependencies)',
          'Workflow tools: syft 1.58.0, grype 0.124.0, cosign 3.1.7 and osv-scanner 2.8.0, each with its signed checksums or provenance verified',
          'Go module check: verify-go-module.sh reads the HTTP status instead of curl\'s exit code, which macOS curl reports as success after a failed request when retrying',
        ]
      }
    ]
  },
  {
    id: 4,
    category: 'DEPLOY',
    content: [
      {
        type: 'list',
        items: [
          'Caddy build: golang.org/x/crypto 0.62.0',
        ]
      }
    ]
  },
  {
    id: 5,
    category: 'TESTS',
    content: [
      {
        type: 'list',
        items: [
          'Tests that clean up container images keep every Jacarium image already on the machine, whatever its registry or tag, and fail if one is lost',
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
          'Dependencies updated: playwright-core 1.66.1, lucide-react 1.94.0, PyYAML 6.0.5, google-auth 2.63.7, google-auth-oauthlib 1.6.0, google-genai 3.11.1, openai 3.72.0, anthropic 2.22.0, boto3 1.45.3, Flask-SocketIO 5.7.3',
        ]
      }
    ]
  }
];
