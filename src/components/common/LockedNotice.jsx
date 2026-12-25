import NoticeBanner from './NoticeBanner';

/**
 * The notice of a locked document, shared by every editor of the Documents page (the Markdown editor, the code
 * editor of a text file, the Sheet editor): the read-only strip (NoticeBanner) above the editor's toolbar, whose
 * editing buttons stay in place, disabled, while it shows.
 *
 * `what`: the word for what is locked ("document", "sheet"). `testId`: the strip's data-testid.
 */
export default function LockedNotice({ what = 'document', testId = 'document-locked' }) {
  return <NoticeBanner tone="readonly" testId={testId} title="Locked:">this {what} is read-only. Unlock it from its menu to edit.</NoticeBanner>;
}
