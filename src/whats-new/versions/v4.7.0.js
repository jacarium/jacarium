// Release notes for 4.7.0 (written by hand from v4.6.0..HEAD).
export const version = '4.7.0';
export const date = '2026-12-06';

export const features = [
  {
    id: 1,
    category: 'DEPLOY',
    content: [
      {
        type: 'list',
        items: [
          "Files and running code on a self-hosted server: the Files sidebar, the Run panel, the terminal and the Run buttons on code blocks now also work in the browser. Off by default; an administrator turns it on, and then every signed-in user gets their own folder",
          "Everything users run goes to a separate runner container that sees only the Files volume, never the app's data or keys. Each user runs as their own account in it, so users cannot reach each other's files. It runs with the runner's rights and network and is not sandboxed",
          "The Run panel shows the runner's state for you, Running, Stopped or Unavailable, with Start, Stop and Restart for your own session. Closing the browser stops nothing; signing out of your last browser does, and long idle terminals and sessions end on their own",
          "Interpreters are found in the runner itself; bash, sh, Python 3.14 and git are there, with pip through a venv in your own folder",
          "jacarium-server, one command on the server: install, update with automatic rollback, backup, restore, files on or off, files import and export, users (list, reset password, disable, enable, delete), doctor and uninstall, on podman or Docker. It also adopts an existing installation instead of installing a second copy",
          "deploy-to-host.sh: --files-run on installs the runner (podman or Docker) and is remembered; deploys and tests now remove only images they made themselves",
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
          "Move to Category for several selected items now uses the same submenu as for one item, with search and Create New, on every page; the old dialogs are gone, and a long category list scrolls inside the menu",
          "Multi-select in Workflows, Kanban and the Tasks lists works like Documents: Cmd or Ctrl-click, Shift-click, Cmd or Ctrl+A, long press on a phone, and a right-click menu for the selection. The N selected line in the status bar shows on every page, and the Select multiple header buttons are gone",
          "Clicking the empty area under the Files tree selects the top level without changing its colour",
          "In a browser, Files says what is true: turned off on this server, with the command an administrator runs to turn it on",
        ]
      }
    ]
  },
  {
    id: 3,
    category: 'DIAGNOSTICS',
    content: [
      {
        type: 'list',
        items: [
          "Must-gather Audit log: pages with First, Previous, Page N of M, Next and Last and a rows-per-page choice, instead of Load older; pages are read from the server, so huge logs stay bounded. The sort marker no longer spins while sorting",
          "Config Map and Secret details show Used by: the workloads and pods that read them and how, linked both ways; workload details get a Volumes section. Secret values never appear there",
          "A click on a report without log files no longer raises an error",
        ]
      }
    ]
  },
  {
    id: 4,
    category: 'DESKTOP',
    content: [
      {
        type: 'list',
        items: [
          "Help, Give Feedback opens the GitHub issues page; Check for Updates always answers, with the result, the latest version or the reason it could not check",
        ]
      }
    ]
  },
  {
    id: 5,
    category: 'SECURITY',
    content: [
      {
        type: 'list',
        items: [
          "minimatch 11.0.10; documented not-affected decisions for the build-only tar and glob advisories. The shipped app has no known npm advisories",
          "git-core in the container image for the runner, without perl",
        ]
      }
    ]
  },
  {
    id: 6,
    category: 'UI',
    content: [
      {
        type: 'list',
        items: [
          "Updated dependencies: lucide-react 1.82 (some icons redrawn), js-yaml 5.5, he 2.0, @vitejs/plugin-react 6.3, mermaid 12.4 and eslint 10.16. YAML output in the JSON to YAML tool and the Diagnostics YAML view now leaves strings starting with a dash unquoted",
        ]
      }
    ]
  }
];
