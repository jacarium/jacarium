import { Field, Group, Select, Toggle } from './ui';
import { ACCEPT_KEYS, completionLineLimit, setCodeEditor, useCodeEditor } from '../../../../utils/codeEditorSettings';
import { useFilesAutoSave } from '../../../../utils/filesAutoSave';

/**
 * Settings > Editor > "Code completion": the suggestions of the editor's code mode (text files of the Files
 * section that are not Markdown) - on or off, which key takes a suggestion, and whether Markdown gets the
 * "words of this document" suggestions too (off by default: Markdown is then exactly as it was).
 * Per device (src/utils/codeEditorSettings.js); the open editors follow at once.
 */
export default function CodeCompletionSettings() {
  const settings = useCodeEditor();
  const limit = completionLineLimit(useFilesAutoSave());
  return (
    <Group title="Code completion" testId="code-completion-group">
      <Toggle
        label="Code completion" checked={settings.completion} onChange={(on) => setCodeEditor({ completion: on })} testId="code-completion-toggle"
        hint={`Suggest names, keywords and words while you type in a code file (JavaScript, CSS, HTML, Python, SQL, and the words of the file for other text). Ctrl+Space opens the list, Esc closes it. Off in files of more than ${limit.toLocaleString()} lines.`}
      />
      <Field label="Accept with" htmlFor="code-completion-accept" hint="The key that inserts the highlighted suggestion. The other key keeps its usual meaning while the list is open." testId="code-completion-accept-field">
        <Select id="code-completion-accept" value={settings.acceptWith} disabled={!settings.completion && !settings.markdownWords} onChange={(e) => setCodeEditor({ acceptWith: e.target.value })} data-testid="code-completion-accept">
          {ACCEPT_KEYS.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}
        </Select>
      </Field>
      <Toggle
        label="Suggest words in Markdown" checked={settings.markdownWords} onChange={(on) => setCodeEditor({ markdownWords: on })} testId="code-completion-markdown-toggle"
        hint="Also suggest the words of the document in Markdown files and Documents. The / menu and document links are not affected."
      />
    </Group>
  );
}
