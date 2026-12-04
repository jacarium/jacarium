import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Button, TextInput } from '../../ui';
import { endLabel, endRunInput, sendRunInput } from '../../../utils/runPanel';

/**
 * The Output tab of the Run panel: one run - the command as a header line, what the program wrote (stdout, stderr
 * in the error colour, terminal colours through the theme's tokens: src/utils/runAnsi.js), how it ended, and
 * while it runs a line that is written to its stdin (and "End input", a terminal's Ctrl+D, for a program that
 * reads to the end).
 *
 * The output is text nodes in styled spans, never HTML. It comes as blocks (src/utils/runPanel.js): a block that
 * did not change is not rendered again, so a long output costs what its newest block costs. The view follows
 * the output while it is at its end and stays where the reader scrolled otherwise.
 *
 * Accessibility: the output is role="log" with aria-live="off" - a program's output can be thousands of lines,
 * and a screen reader that announced each would be unusable; it is a focusable, labelled region to read at
 * will. What IS announced, politely, is the run's start and its end (the panel's status line), which is what
 * someone who started a program is waiting for.
 *
 * @param {object} run  a run of the store ({ key, title, command, cwd, interpreter, running, output, ... })
 */
export default function OutputView({ run }) {
  const scroller = useRef(null);
  const stick = useRef(true);
  const [input, setInput] = useState('');
  const { blocks, dropped } = run.output;
  const last = blocks[blocks.length - 1];

  // follow the output while the view is at its end
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [last, run.running, run.id]);
  useEffect(() => { stick.current = true; }, [run.id]);
  const onScroll = () => {
    const el = scroller.current;
    if (el) stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
  };

  const submit = async (e) => {
    e.preventDefault();
    const text = input;
    setInput('');
    stick.current = true;
    await sendRunInput(run.key, text);
  };
  const ended = endLabel(run);
  const failed = !run.running && (!!run.error || (run.exitCode != null && run.exitCode !== 0) || (!!run.signal && !run.stopRequested));

  return (
    <div className="flex flex-col flex-1 min-h-0" data-testid="run-output-view" data-run-key={run.key} data-run-id={run.id} data-run-state={run.running ? 'running' : 'ended'}>
      <div
        ref={scroller}
        onScroll={onScroll}
        role="log"
        aria-live="off"
        aria-label={`Output of ${run.title}`}
        tabIndex={0}
        data-testid="run-output"
        className="os-terminal border-0! flex-1 min-h-0 overflow-auto px-3 py-2 font-mono text-xs leading-5 whitespace-pre-wrap break-words select-text focus:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-os-blue/40"
      >
        {run.command && (
          <div className="os-terminal-muted" data-testid="run-command" title={run.cwd ? `in ${run.cwd}` : undefined}>
            <span aria-hidden="true">$ </span>{run.command}
          </div>
        )}
        {dropped > 0 && (
          <div className="os-terminal-muted" data-testid="run-dropped">{`[the first ${dropped.toLocaleString('en-US')} characters of the output are not kept: only the newest are]`}</div>
        )}
        {blocks.map((block) => <OutputBlock key={block.id} block={block} />)}
        {ended && (
          <div className={failed ? 'os-terminal-error' : 'os-terminal-muted'} data-testid="run-end" data-exit-code={run.exitCode ?? ''}>
            {/* (a line of its own even when the output did not end with a line end) */}
            {last && last.segs.length && !last.segs[last.segs.length - 1].text.endsWith('\n') ? '\n' : ''}{`[${ended}]`}
          </div>
        )}
      </div>
      {run.running && (
        <form onSubmit={submit} className="flex items-center gap-2 px-2 py-1.5 border-t border-os-border bg-os-card shrink-0" data-testid="run-input-form">
          <TextInput
            mono
            size="sm"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Input for the program (Enter sends the line)"
            aria-label={`Input for ${run.title}`}
            title="Enter sends the line to the program's input"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            data-testid="run-input"
          />
          <Button size="sm" type="submit" data-testid="run-input-send">Send</Button>
          <Button size="sm" onClick={() => endRunInput(run.key)} title="End the program's input (what Ctrl+D does in a terminal)" data-testid="run-input-end">End input</Button>
        </form>
      )}
    </div>
  );
}

/** One block of the output: rendered again only when it is another block (the newest one, while it grows). */
const OutputBlock = memo(function OutputBlock({ block }) {
  return block.segs.map((seg, i) => (seg.cls ? <span key={i} className={seg.cls}>{seg.text}</span> : seg.text));
});
