import { useEffect, useState } from 'react';
import { Badge, Button, ButtonRow, Field, Group, InfoRow, InfoRows, Note, Section, Segmented, Select, StatusLine, TextInput } from './ui';
import { Collapsible } from '../../../ui';
import PathText from '../../PathText';
import FilesUnavailableText from '../../FilesUnavailableText';
import {
  chooseBlockFolder, chooseInterpreterBinary, deleteUserInterpreter, forgetRunTrust, markScanning, rescanInterpreters, runPanelAvailable, saveRunSettings, saveUserInterpreter, startRunPanel, useRunPanel,
} from '../../../../utils/runPanel';
import { terminalsAvailable } from '../../../../utils/runTerminals';
import { hostSession } from '../../../../transport/hostBridge';
import { filesUnavailable, runnerUnavailableHint } from '../../../../utils/filesAvailability';

/**
 * Settings > Interpreters: what runs the files of the Files section (the Run button of a code
 * file, the Run panel). Everything here is kept on this device by the main process (electron/run-ipc.cjs) - a
 * change is in use at once, there is nothing to save with the dialog's footer.
 *
 *   Running          whether this Files folder has been allowed to run code (asked once, natively, on the
 *                    first run), and the plain statement of what running code means.
 *   Advanced         (folded) where programs start - two settings and no other: "Run files from" (the file's
 *                    folder, or the top of the Files folder: for Run file and for the code blocks of a Markdown
 *                    file, in Output and in a terminal) and the "Folder for Document code blocks" (a document
 *                    of the database has no folder of its own: the Files folder, else the home folder, or one
 *                    chosen with the system's folder picker).
 *   Detected         the interpreters found on this computer with their versions, and Rescan (the scan never
 *                    blocks the dialog: the list shows what the last scan found meanwhile).
 *   Defaults         the interpreter each language uses when nothing was chosen for a file or its folder.
 *   Your interpreters  user-defined ones: a name, the program (chosen with the system's file picker - a path
 *                    is never typed here), arguments, environment variables and the file extensions it runs.
 *
 * ON A SELF-HOSTED SERVER (config.remote: the same page over src/transport/serverBridge.js) the interpreters are
 * the ones the server's RUNNER found in its own image - nothing of the app's container, nothing of the user's
 * computer - and the settings are the account's, kept by the server. There are no interpreters of one's own
 * there (nobody names a program on a server) and no folder to choose; a default that names an interpreter the
 * runner no longer has shows as missing; an administrator also sees the runner itself, read-only.
 */
export default function InterpretersSettings() {
  const available = runPanelAvailable();
  useEffect(() => { if (available) startRunPanel(); }, [available]);
  const { config } = useRunPanel();
  if (!available) {
    return (
      <Section title="Interpreters" testId="interpreters-settings">
        {/* (running files comes with Files: the same reason, and the same thing to do about it) */}
        <Note testId="interpreters-unavailable"><FilesUnavailableText reason={filesUnavailable()} /> Running files comes with Files: a browser cannot start programs on your computer.</Note>
      </Section>
    );
  }
  if (!config) {
    return <Section title="Interpreters" testId="interpreters-settings"><p className="text-xs text-os-text-secondary">Loading...</p></Section>;
  }
  return (
    <div className="space-y-6" data-testid="interpreters-settings">
      <RunningSection config={config} />
      <DetectedSection config={config} />
      <DefaultsSection config={config} />
      {!config.remote && <UserInterpretersSection config={config} />}
      <AdvancedSection config={config} />
      {config.remote && <RunnerSection />}
    </div>
  );
}

const RUN_IN_OPTIONS = [{ id: 'output', label: 'Output' }, { id: 'terminal', label: 'Terminal' }];
const TERMINAL_CWD_OPTIONS = [
  { id: 'root', label: 'The Files folder' },
  { id: 'file', label: "The active file's folder" },
];
const CWD_OPTIONS = [
  { id: 'file', label: "The file's folder" },
  { id: 'root', label: 'The top of the Files folder' },
];

function RunningSection({ config }) {
  return (
    <Section
      title="Running" testId="interpreters-running"
      description={config.remote
        ? 'A file of the Files section is run with its interpreter when you press Run; its output shows in the Run panel under the editor, which also has terminals. On this server programs run in the server\'s runner, in your own folder there. These settings are kept by the server, for your account.'
        : 'A file of the Files section is run with its interpreter when you press Run; its output shows in the Run panel under the editor, which also has terminals. Kept on this device only.'}
    >
      <Note tone="warning" testId="interpreters-trust-note">
        {config.remote
          ? 'Running a file starts it as a program in the server\'s runner, with your rights there, and so does every command typed into a terminal: they can read, change and delete everything in your folder on the server and use the network the runner has - not other people\'s folders, and not the app\'s own data. Only run files you trust. Jacarium starts a program only when you press Run or open a terminal, and asks once before the first one.'
          : 'Running a file starts it as a program with your rights, and so does every command typed into a terminal: they can read, change and delete what you can. Only run files you trust. Jacarium starts a program only when you press Run or open a terminal, and asks once per Files folder before the first one.'}
      </Note>
      {terminalsAvailable() && (
        <Field label="Run in" testId="run-in-field" hint="Output: the program's output in the panel's Output tab, with a line for its input. Terminal: the program runs in a terminal of its own in the Terminal tab, where it can ask questions, draw and use colours as in a terminal.">
          <Segmented testId="run-in" value={config.runIn} onChange={(id) => saveRunSettings({ runIn: id })} options={RUN_IN_OPTIONS} />
        </Field>
      )}
      {terminalsAvailable() && (
        <Field label="New terminals start in" htmlFor="terminal-cwd" hint={config.remote ? 'A terminal is a shell in the server\'s runner. It opens in your folder there, or in the folder of the file you are in.' : 'A terminal is your login shell. It opens in the Files folder, or in the folder of the file you are in.'} testId="terminal-cwd-field">
          <Select id="terminal-cwd" value={config.terminalCwd || 'root'} onChange={(e) => saveRunSettings({ terminalCwd: e.target.value })} data-testid="terminal-cwd">
            {TERMINAL_CWD_OPTIONS.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
          </Select>
        </Field>
      )}
      {config.folder && (
        <InfoRows testId="run-trust">
          <InfoRow>
            <div className="flex flex-wrap items-center gap-2">
              <span className="min-w-0 break-all">{config.remote ? 'Your folder on this server' : config.folder}</span>
              <Badge tone={config.trusted ? 'green' : 'neutral'}>{config.trusted ? 'Allowed to run code' : 'Asks before the first run or terminal'}</Badge>
              {config.trusted && <Button size="sm" className="ml-auto" onClick={() => forgetRunTrust()} data-testid="run-forget-trust">Ask again</Button>}
            </div>
          </InfoRow>
        </InfoRows>
      )}
    </Section>
  );
}

const SOURCE_LABEL = { server: 'In the runner', path: 'On the PATH', venv: 'Virtual environment', conda: 'Conda environment', pyenv: 'pyenv', nvm: 'nvm', rbenv: 'rbenv' };

function DetectedSection({ config }) {
  const when = config.scannedAt ? new Date(config.scannedAt).toLocaleString() : '';
  const rescan = () => { markScanning(); rescanInterpreters(); };
  return (
    <Section
      title="Detected interpreters" testId="interpreters-detected"
      description={config.remote
        ? 'Found by this server\'s runner in its own image, on its own PATH, with the paths they have there. Nothing of the app\'s own container or of your computer is listed, and nothing else can be run.'
        : 'Found on this computer: on your shell\'s PATH and in the usual places, pyenv, nvm and rbenv versions, conda environments, and Python virtual environments (.venv, venv) in the Files folder and the folders above it.'}
      actions={<Button size="sm" onClick={rescan} disabled={config.scanning} data-testid="interpreters-rescan">{config.scanning ? 'Scanning...' : 'Rescan'}</Button>}
    >
      <p className="text-xs text-os-text-muted" role="status" data-testid="interpreters-scan-status">
        {config.scanning ? 'Looking for interpreters...' : when ? `${config.detected.length} found. Last scan: ${when}.` : 'Not scanned yet.'}
        {!config.scanning && config.envSource === 'fallback' ? ' Your shell\'s environment could not be read: the PATH the app was started with was searched.' : ''}
      </p>
      {config.detected.length > 0 && (
        <InfoRows testId="interpreters-detected-list">
          {config.detected.map((interpreter) => (
            <InfoRow key={interpreter.id} testId="interpreter-detected">
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                <span data-testid="interpreter-name">{interpreter.name}</span>
                {!interpreter.version && <span className="text-os-text-muted">(version unknown)</span>}
                <Badge>{SOURCE_LABEL[interpreter.source] || interpreter.source}</Badge>
              </div>
              <div className="font-mono text-2xs text-os-text-muted break-all mt-0.5" data-testid="interpreter-path">{interpreter.path}</div>
            </InfoRow>
          ))}
        </InfoRows>
      )}
      {!config.scanning && config.detected.length === 0 && config.scannedAt > 0 && (
        <Note testId="interpreters-none">{config.remote ? 'The server\'s runner has no interpreter. Its image provides them: ask the administrator.' : 'No interpreter was found. Install one (Python, Node.js, ...) and Rescan, or add your own below.'}</Note>
      )}
    </Section>
  );
}

function DefaultsSection({ config }) {
  // an interpreter can be the default of a language it runs: a detected one by its languages, one of the user's by its extensions
  const optionsOf = (language) => [
    ...config.detected.filter((d) => d.languages.includes(language.id)),
    ...config.user.filter((u) => u.extensions.some((ext) => language.extensions.includes(ext))).map((u) => ({ id: u.id, label: u.name })),
  ];
  // (a server: the default that names an interpreter its runner does not have any more - shown, as missing, never replaced)
  const missingOf = (language) => (Array.isArray(config.missing) ? config.missing.find((m) => m.language === language.id) : null) || null;
  const languages = config.languages.map((language) => ({ language, options: optionsOf(language), missing: missingOf(language) })).filter((row) => row.options.length > 0 || row.missing);
  if (!languages.length) return null;
  return (
    <Section
      title="Default interpreter per language" testId="interpreters-defaults"
      description={config.remote
        ? 'What a file uses when no interpreter was chosen for it or for its folder (the interpreter in the status bar chooses those). Kept by the server for your account.'
        : 'What a file uses when no interpreter was chosen for it or for its folder (the interpreter in the status bar chooses those). Automatic prefers a virtual environment of the Files folder.'}
    >
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {languages.map(({ language, options, missing }) => {
          const value = missing ? missing.id : options.some((o) => o.id === config.defaults[language.id]) ? config.defaults[language.id] : '';
          return (
            <Field
              key={language.id} label={language.label} htmlFor={`run-default-${language.id}`} testId={`run-default-field-${language.id}`}
              hint={missing ? null : language.extensions.join(' ')}
              error={missing ? `Missing: ${missing.path} is not in the runner any more. Files that would use it are not run; choose another one.` : undefined}
            >
              <Select id={`run-default-${language.id}`} value={value} onChange={(e) => saveRunSettings({ defaults: { [language.id]: e.target.value || null } })} data-testid={`run-default-${language.id}`} data-missing={missing ? 'true' : undefined}>
                <option value="">Automatic</option>
                {missing && <option value={missing.id} disabled>{`${missing.path} (missing)`}</option>}
                {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
              </Select>
            </Field>
          );
        })}
      </div>
    </Section>
  );
}

/**
 * Advanced (folded): where programs start. Two settings, for every interpreter: where files run from, and the
 * folder a Document's code blocks run in. Each change is in use at once.
 */
function AdvancedSection({ config }) {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState(null);
  const custom = config.blockCwd === 'folder' && !!config.blockFolder;
  const change = async () => {
    const answer = await chooseBlockFolder();
    if (!answer.ok) setStatus({ ok: false, text: answer.message || 'That folder cannot be used.' });
    else if (!answer.cancelled) setStatus(null);
  };
  const summary = `${CWD_OPTIONS.find((o) => o.id === config.cwd)?.label || ''}`;
  return (
    <Collapsible id="interpreters-advanced-content" title="Advanced" open={open} onToggle={setOpen} summary={summary} testId="interpreters-advanced">
      <Field label="Run files from" htmlFor="run-cwd" hint="Where programs run: relative paths like data.csv are looked up here. For Run file and for the code blocks of a Markdown file, in Output and in a terminal." testId="run-cwd-field">
        <Select id="run-cwd" value={config.cwd} onChange={(e) => saveRunSettings({ cwd: e.target.value })} data-testid="run-cwd">
          {CWD_OPTIONS.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
        </Select>
      </Field>
      {!config.remote && <Field
        label="Folder for Document code blocks"
        hint={custom
          ? 'Where the code blocks of Documents run: a Document has no folder of its own.'
          : 'Where the code blocks of Documents run: a Document has no folder of its own. By default the Files folder when one is open, otherwise your home folder.'}
        testId="block-folder-field"
      >
        <div className="flex flex-wrap items-center gap-2">
          <span className="min-w-0 flex-1 text-xs text-os-text-primary" data-testid="block-folder" data-mode={custom ? 'folder' : 'auto'}>
            <PathText path={config.blockFolderNow || ''} max={48} testId="block-folder-path" />
          </span>
          {!custom && <Badge tone="neutral">Default</Badge>}
          <Button size="sm" onClick={change} data-testid="block-folder-change">Change…</Button>
          {custom && <Button size="sm" onClick={() => { setStatus(null); saveRunSettings({ blockCwd: 'auto' }); }} data-testid="block-folder-default">Use the default</Button>}
        </div>
      </Field>}
      {config.remote && <p className="text-xs text-os-text-muted" data-testid="block-folder-server">The code blocks of Documents run at the top of your folder on the server.</p>}
      {status && <StatusLine status={status} testId="block-folder-status" />}
    </Collapsible>
  );
}

/**
 * A server's runner as its administrator sees it: read-only. The container is the server's own (systemd starts,
 * stops and restarts it); this app has no way to do that, by design. Everyone sees the state of their own
 * session in the Run panel.
 */
function RunnerSection() {
  const [overview, setOverview] = useState(null);
  useEffect(() => {
    let alive = true;
    const api = hostSession();
    if (api) api.overview().then((answer) => { if (alive) setOverview(answer); }).catch(() => {});
    return () => { alive = false; };
  }, []);
  const runner = overview && overview.ok ? overview.runner : null;
  if (!runner) return null;   // (not an administrator, or not asked yet)
  const since = runner.startedAt ? new Date(runner.startedAt).toLocaleString() : '';
  return (
    <Section title="Runner" testId="interpreters-runner" description="The container of this server that runs everyone's programs and terminals. Shown to administrators; nothing here changes it.">
      <InfoRows testId="runner-overview">
        <InfoRow>
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={runner.reachable ? 'green' : 'red'}>{runner.reachable ? 'Reachable' : 'Not reachable'}</Badge>
            {!runner.reachable && <span data-testid="runner-overview-hint"><FilesUnavailableText reason={runnerUnavailableHint()} /></span>}
            {runner.reachable && <span data-testid="runner-overview-text">{`Version ${runner.version ?? '?'} · running since ${since || '?'} · ${runner.sessions ?? 0} active ${runner.sessions === 1 ? 'session' : 'sessions'} · ${runner.isolation === 'uid' ? 'a uid per user' : 'users NOT separated (shared)'}`}</span>}
          </div>
        </InfoRow>
      </InfoRows>
      <p className="text-xs text-os-text-muted">To restart the container, on the server: <span className="font-mono">systemctl --user restart jacarium-runner</span>. It ends every user&apos;s programs and terminals.</p>
    </Section>
  );
}

const EMPTY_DRAFT = { id: null, name: '', binary: '', picked: false, args: '', env: [], extensions: '' };

function UserInterpretersSection({ config }) {
  const [draft, setDraft] = useState(null);   // the interpreter being added or edited
  const [status, setStatus] = useState(null);
  const update = (patch) => setDraft((d) => ({ ...d, ...patch }));
  const edit = (u) => { setStatus(null); setDraft({ id: u.id, name: u.name, binary: u.path, picked: false, args: u.args, env: u.env.map((e) => ({ ...e })), extensions: u.extensions.join(' ') }); };
  const choose = async () => {
    const answer = await chooseInterpreterBinary();
    if (answer.ok && !answer.cancelled) update({ binary: answer.path, picked: true, ...(draft.name ? {} : { name: answer.name }) });
    else if (!answer.ok) setStatus({ ok: false, text: answer.message || 'That file cannot be used.' });
  };
  const save = async () => {
    const answer = await saveUserInterpreter({ id: draft.id, name: draft.name, usePickedBinary: draft.picked, args: draft.args, env: draft.env, extensions: draft.extensions });
    if (answer.ok) { setDraft(null); setStatus({ ok: true, text: 'Saved.' }); } else setStatus({ ok: false, text: answer.message || 'Not saved.' });
  };
  const remove = async (u) => { await deleteUserInterpreter(u.id); if (draft && draft.id === u.id) setDraft(null); setStatus({ ok: true, text: `${u.name} was deleted.` }); };
  const setEnv = (index, patch) => update({ env: draft.env.map((e, i) => (i === index ? { ...e, ...patch } : e)) });

  return (
    <Section
      title="Your interpreters" testId="interpreters-user"
      description="An interpreter of your own: for a language that is not detected, another version, or a program with its own arguments. It runs the files with the extensions you name."
      actions={!draft ? <Button size="sm" onClick={() => { setStatus(null); setDraft({ ...EMPTY_DRAFT }); }} data-testid="interpreter-add">Add interpreter</Button> : null}
    >
      {config.user.length > 0 && (
        <InfoRows testId="interpreters-user-list">
          {config.user.map((u) => (
            <InfoRow key={u.id} testId="interpreter-user">
              <div className="flex flex-wrap items-center gap-2">
                <span data-testid="interpreter-user-name">{u.name}</span>
                <span className="text-os-text-muted">{u.extensions.join(' ')}</span>
                <span className="ml-auto flex items-center gap-2">
                  <Button size="sm" onClick={() => edit(u)} data-testid="interpreter-edit">Edit</Button>
                  <Button size="sm" variant="danger" onClick={() => remove(u)} data-testid="interpreter-delete">Delete</Button>
                </span>
              </div>
              <div className="font-mono text-2xs text-os-text-muted break-all mt-0.5">{`${u.path}${u.args ? ` ${u.args}` : ''}`}</div>
            </InfoRow>
          ))}
        </InfoRows>
      )}
      {draft && (
        <Group title={draft.id ? 'Edit interpreter' : 'New interpreter'}>
          <div data-testid="interpreter-form" className="space-y-3">
            <Field label="Name" htmlFor="interpreter-name">
              <TextInput id="interpreter-name" value={draft.name} onChange={(e) => update({ name: e.target.value })} maxLength={80} data-testid="interpreter-form-name" />
            </Field>
            <Field label="Program" hint="The interpreter's executable, chosen with the file picker. It is started directly, never through a shell.">
              <div className="flex flex-wrap items-center gap-2">
                <Button onClick={choose} data-testid="interpreter-form-choose">{draft.binary ? 'Choose another...' : 'Choose...'}</Button>
                <span className="font-mono text-xs text-os-text-secondary break-all min-w-0" data-testid="interpreter-form-binary">{draft.binary || 'No program chosen'}</span>
              </div>
            </Field>
            <Field label="Arguments" htmlFor="interpreter-args" hint={'Placed before the file, split at spaces (quotes keep words together). Write {file} where the file should go instead.'}>
              <TextInput mono id="interpreter-args" value={draft.args} onChange={(e) => update({ args: e.target.value })} placeholder="-u" spellCheck={false} data-testid="interpreter-form-args" />
            </Field>
            <Field label="File extensions" htmlFor="interpreter-extensions" hint="The files it runs, separated by spaces: .lua .luau">
              <TextInput mono id="interpreter-extensions" value={draft.extensions} onChange={(e) => update({ extensions: e.target.value })} placeholder=".lua" spellCheck={false} data-testid="interpreter-form-extensions" />
            </Field>
            <div className="space-y-2" data-testid="interpreter-form-env">
              <p className="sc-label block text-xs text-os-text-primary">Environment variables</p>
              {draft.env.map((pair, index) => (
                <div key={index} className="flex items-center gap-2">
                  <TextInput mono size="sm" value={pair.key} onChange={(e) => setEnv(index, { key: e.target.value })} placeholder="NAME" aria-label={`Variable ${index + 1} name`} spellCheck={false} className="w-40! shrink-0" data-testid="interpreter-form-env-key" />
                  <TextInput mono size="sm" value={pair.value} onChange={(e) => setEnv(index, { value: e.target.value })} placeholder="value" aria-label={`Variable ${index + 1} value`} spellCheck={false} data-testid="interpreter-form-env-value" />
                  <Button size="sm" onClick={() => update({ env: draft.env.filter((_, i) => i !== index) })} aria-label={`Remove variable ${index + 1}`}>Remove</Button>
                </div>
              ))}
              <ButtonRow align="start">
                <Button size="sm" onClick={() => update({ env: [...draft.env, { key: '', value: '' }] })} data-testid="interpreter-form-env-add">Add variable</Button>
              </ButtonRow>
              <p className="text-xs text-os-text-muted" data-testid="interpreter-env-note">Added to your login environment for this interpreter. Values are stored on this device as plain text, in the app&apos;s settings file: do not put a password or a token here unless you accept that.</p>
            </div>
            <ButtonRow align="start">
              <Button variant="primary" onClick={save} disabled={!draft.name.trim() || !draft.binary || !draft.extensions.trim()} data-testid="interpreter-form-save">{draft.id ? 'Save interpreter' : 'Add interpreter'}</Button>
              <Button onClick={() => { setDraft(null); setStatus(null); }} data-testid="interpreter-form-cancel">Cancel</Button>
            </ButtonRow>
          </div>
        </Group>
      )}
      <StatusLine status={status} testId="interpreter-status" />
    </Section>
  );
}
