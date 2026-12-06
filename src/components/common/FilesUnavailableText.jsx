import { ExternalLink } from '../ui';

/**
 * An answer of src/utils/filesAvailability.js (why Files or the runner is not here, and what to do) as rich text:
 * the same sentence as its plain `text`, with the command in the code font and a link to
 * the section of the self-hosting guide. Goes inside a Note or a paragraph - it has no box of its own.
 *
 * @param {{ text: string, command: string, doc: string|null }} reason
 * @param {string} [section] the name of the guide's section `reason.doc` points at
 */
export default function FilesUnavailableText({ reason, section = 'Files and running code' }) {
  if (!reason || !reason.text) return null;
  const quoted = reason.command ? `"${reason.command}"` : '';
  const at = quoted ? reason.text.indexOf(quoted) : -1;
  return (
    <>
      {at < 0 ? reason.text : <>{reason.text.slice(0, at)}<code className="font-mono">{reason.command}</code>{reason.text.slice(at + quoted.length)}</>}
      {reason.doc && <> See <ExternalLink href={reason.doc}>{section}</ExternalLink> in the self-hosting guide.</>}
    </>
  );
}
