// Release notes for 4.15.0 (written by hand from v4.14.2..HEAD).
export const version = '4.15.0';
export const date = '2026-12-18';

export const features = [
  {
    id: 1,
    category: 'DIAGNOSTICS',
    content: [
      {
        type: 'list',
        items: [
          "Histogram: clicking a bar now also filters Messages and Busiest sources to that bar - each message and source counted inside it, with the bar's errors, warnings, info and other - so neighbouring bars can be compared by clicking one after the other",
          "sosreport Processes: sort by Threads; ps listings without thread lines take each process's thread count from the thread-level ps capture",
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
          "Electron 45.7.0 (Chromium security fixes)",
          "Container image: ubi9-minimal base 9.9-1797315903, which carries the gnupg2 update of RHSA-2026:113965",
          "Caddy built with chi 5.5.0 (GO-2026-6824, CVE-2026-118681), x/net 0.65.0, x/crypto 0.61.0, go-jose 4.1.9, klauspost/compress 1.20.5 and OpenTelemetry 1.48.0",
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
          "Dependencies updated: vite 8.4.2, marked 18.4.1, js-yaml 5.6.0, lucide-react 1.89.0, playwright-core 1.66.0; openai 3.66.0, anthropic 2.19.0, google-genai 3.8.0, boto3 1.44.22; pip 26.3.1; Python 3.14.11 for the installers",
        ]
      }
    ]
  }
];
