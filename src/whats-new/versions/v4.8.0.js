// Release notes for 4.8.0 (written by hand from v4.7.0..HEAD).
export const version = '4.8.0';
export const date = '2026-12-06';

export const features = [
  {
    id: 1,
    category: 'DEPLOY',
    content: [
      {
        type: 'list',
        items: [
          "Terminal and Run output on a self-hosted server behind a reverse proxy: the live connection is no longer refused when the proxy replaces the Host header (the names the server was deployed under count as its own), and the browser falls back to a slower connection when the live one cannot open. When nothing gets through, the Run panel says so, with a link to the guide",
          "jacarium-server files storage: put Files on a disk of its own (--path) or a fixed-size disk image (--size), so Files can never fill the disk the system and the database live on. If that disk is missing, the runner does not start; moving existing files is a separate, verified step (--migrate) that keeps the old volume",
          "The runner state in the Run panel is the control: click Running for Terminate or Restart, click Stopped for Start. Both Terminate and Restart ask first when programs or terminals are running",
          "Your own domain behind your own reverse proxy: jacarium-server install --public-url, or jacarium-server config --public-url on an existing install; deploys pass the public address to the app, so live connections work for any domain",
          "jacarium-server adopt keeps the volume options of the website quick start on SELinux hosts; the self-hosting guide has a new section, Updating from a version before 4.8.0, tested from the published 4.6.0 image",
          "The self-hosting guide explains how to trust a reverse proxy's own certificate on macOS, Windows, Linux and iOS",
        ]
      }
    ]
  },
  {
    id: 2,
    category: 'DIAGNOSTICS',
    content: [
      {
        type: 'list',
        items: [
          "Sosreport System, Open Files: the lsof listing per file and per process, with search, filters, sorting on every column, charts by type, top processes and user, deleted files still holding disk space, and processes near their open-file limit. Large listings are read once and paged from the server",
          "Sosreport Memory Accounting: Hugepages Reserved and Hugepages Used in the Total Memory Usage chart, for every page size, shown as part of Used, with the pools per size below the chart",
          "DPDK: the Instances table fits its box, vCPU Pinning is one short line with the full mapping on hover and in the details, memory is shown in GiB with KiB on hover, every column sorts, and columns without a value in any row are hidden with a note. Instance details written with the older nova metadata version and instances pinned to a CPU range are read again; the OVS NUMA column shows its value",
          "Wide tables in Diagnostics always show their scrollbar on macOS",
        ]
      }
    ]
  },
  {
    id: 3,
    category: 'DOCUMENTS',
    content: [
      {
        type: 'list',
        items: [
          "Files hides hidden files and folders by default, names starting with a dot and the folders an explorer hides such as .git and node_modules; Show hidden files in the Files menu shows all of them, except SSH keys, stored Git credentials and the server Trash folder. Find in Files never searches .git or node_modules",
          "Files on a server has a Trash: the Files menu shows how many items and how much space, and the Trash view lists what was deleted, where from and when, with Restore, Delete permanently and Empty Trash",
          "Files on a server shows your own usage and the free space on the server at the bottom of the Files menu",
        ]
      }
    ]
  }
];
