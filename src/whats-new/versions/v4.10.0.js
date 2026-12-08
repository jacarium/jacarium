// Release notes for 4.10.0 (written by hand from v4.9.0..HEAD).
export const version = '4.10.0';
export const date = '2026-12-08';

export const features = [
  {
    id: 1,
    category: 'DIAGNOSTICS',
    content: [
      {
        type: 'list',
        items: [
          "Must-gather Workloads: ClusterServiceVersion and Subscription pages, with the same table and detail view as Pod and Deployment. A failed install, a pending upgrade or a Subscription waiting for approval is flagged, and the copies OLM makes of an operator in each namespace can be hidden",
          "Must-gather Workloads: InstallPlan, CatalogSource and OperatorGroup pages, flagging a failed InstallPlan or one waiting for manual approval, a CatalogSource whose connection is not ready, more than one OperatorGroup in a namespace, and a Subscription whose catalog or install plan is missing",
          "Must-gather Workloads: Job, CronJob and PersistentVolumeClaim pages, flagging failed Jobs, suspended CronJobs and CronJobs that missed their schedule, and claims that are Pending, Lost or name a storage class that does not exist",
          "Must-gather Network: Service, Route and Ingress pages. A Service whose selector matches no pod or that has no ready endpoints, a Route or Ingress pointing at a Service that does not exist, a Route that was not admitted and a Route certificate that has expired or expires soon are flagged; a Route's private key is never shown",
          "Must-gather Storage: a new group with PersistentVolume and StorageClass pages, flagging Released or Failed volumes, and no default storage class or more than one",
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
          "Server image: libzstd 1.5.5-1.el9_9.1 from Red Hat (RHSA-2026:109348), fixing CVE-2026-124851",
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
          "Node.js 26.14.0 for the UI build and the central server",
        ]
      }
    ]
  }
];
