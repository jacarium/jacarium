// Release notes for 4.13.0 (written by hand from v4.12.0..HEAD).
export const version = '4.13.0';
export const date = '2026-12-15';

export const features = [
  {
    id: 1,
    category: 'DIAGNOSTICS',
    content: [
      {
        type: 'list',
        items: [
          "Log Viewer search operators: words separated by a space must all match; OR, | or a comma matches either; -word or NOT excludes; \"quotes\" match an exact phrase; parentheses group",
          "The ? button next to the Log Viewer search shows examples. An invalid search says why under the field",
          "Log Viewer search matches the timestamp too (Oct 20 15:46, Oct 5, 2026-10-20), also when loading logs, and highlights matches in every column",
          "Filter out is replaced by -word or -\"phrase\" in the search",
          "SOS System > Command Line: every command the logs recorded (sudo, su, pkexec, cron, audit, systemd-run) with search, Source, User, As and Date filters, pages and Open logs. Passwords and tokens in command lines show as <redacted>",
          "SOS Package Changes: Transactions show the whole command line where the report has dnf history info; a line cut by dnf history is marked",
          "Command Line and Transactions: cleaner headers with space above the filters",
        ]
      }
    ]
  }
];
