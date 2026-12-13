// Release notes for 4.11.0 (written by hand from v4.10.0..HEAD).
export const version = '4.11.0';
export const date = '2026-12-13';

export const features = [
  {
    id: 1,
    category: 'DIAGNOSTICS',
    content: [
      {
        type: 'list',
        items: [
          "MG Security: a new category with checks on eight pages, plus RBAC and Node Configuration pages. The Audit page gets a Security section with preset filters",
          "MG: R1 lists the platform's own cluster-admins at Info level, including leftovers in openshift-* namespaces",
          "MG Workloads: SCC, a table of every SecurityContextConstraints and its settings",
          "MG Cluster: Control Plane, with etcd members, leader, database size against quota and log warnings, and the revisions and pods of kube-apiserver, kube-controller-manager and kube-scheduler",
          "SOS Security: a new category with 79 checks on eight pages: SSH, Logins, Processes & Persistence, Scheduled Jobs, SELinux & Audit, Firewall, Web Server TLS and Web Access Logs",
          "SOS Security checks include crypto-miner signs, post-quantum SSH key exchange, SHA-1 signatures, audit.log activity and password brute force",
          "SOS Security links open the log the check read, searched for the matching term. The Log Viewer now lists the secure, mail and web access logs",
          "SOS Network: Connections, with charts",
          "SOS System: Scheduled Jobs, Package Changes, and Subscription & Repos. Kernel: Kdump. Disk: Multipath",
          "File paths of the new SOS and MG pages were checked against the sos, must-gather and oc source code",
          "MG Log Viewer and Log Collection list rotated container logs",
          "Processes: a click on a chart bar shows only that process, not its children",
          "Security: Tracked Issues, for MG and SOS. A short, hand-picked list of public CVEs and bulletins, each marked Affected, Mitigated, Not affected or Can't tell from the report. The first entries are CVE-2026-130877 (External Secrets Operator), glibc and openssl",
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
          "Links to Files: /file and [[file:...]] from Documents and Files, and /link in Files",
        ]
      }
    ]
  },
  {
    id: 3,
    category: 'SETTINGS',
    content: [
      {
        type: 'list',
        items: [
          "Shorter, plainer texts in Settings and across the app",
        ]
      }
    ]
  },
  {
    id: 4,
    category: 'SECURITY',
    content: [
      {
        type: 'list',
        items: [
          "Server image: ubi9-minimal 9.9-1796881798 (glibc RHSA-2026:110819, openssl RHSA-2026:111466, rpm RHSA-2026:111400, libzstd RHSA-2026:109348, glib2 RHSA-2026:109517)",
          "Node.js 26.15.0 (17 CVEs, four High). Go 1.27.5 and golang.org/x/net 0.64.0 for the Caddy build",
        ]
      }
    ]
  },
  {
    id: 5,
    category: 'MISC',
    content: [
      {
        type: 'list',
        items: [
          "AI SDKs: openai 3.60.0, anthropic 2.14.0, google-genai 3.6.1. Other npm and Python updates past seven days",
        ]
      }
    ]
  }
];
