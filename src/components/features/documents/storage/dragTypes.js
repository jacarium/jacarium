/**
 * What a row dragged in the Documents sidebar carries, so each section knows a drag of its own from the other
 * library's: a note is not dropped on a folder and a file is not dropped on a category (the libraries are
 * separate - nothing moves between them by a drag).
 */
export const FILES_DRAG_TYPE = 'application/x-jacarium-file';
export const NOTES_DRAG_TYPE = 'application/x-jacarium-note';
